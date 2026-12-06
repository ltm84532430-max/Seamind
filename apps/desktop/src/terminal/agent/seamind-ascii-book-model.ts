/**
 * Parametric geometry & volumetric density field modeled on Seamind's iconic
 * open-book + rising coral focal orb + neural mindmap emblem.
 *
 * Designed specifically for high-resolution ASCII & halftone micro-tile rendering:
 * - Wide unmistakable open-book silhouette with arched top pages, crisp outer
 *   hardcover frame, and layered fanned page-edge thickness along the bottom/sides
 * - Clean negative space inside the open pages accented with delicate curved
 *   perspective text lines and central spine gutter shading
 * - Signature floating coral focal orb + slender stem + graceful outer neural
 *   branches & knowledge nodes that never obscure the open book geometry
 */

export const ASCII_GLYPH_RAMP = [
  ' ',
  '.',
  ':',
  '-',
  'o',
  't',
  'S',
  'X',
  '%',
  '8',
  '#',
  '@',
] as const;

export const PART_NONE = 0;
export const PART_PAPER = 1;
export const PART_BOOK_STROKE = 2;
export const PART_BRANCH = 3;
export const PART_NODE = 4;
export const PART_FOCAL_STEM = 5;
export const PART_FOCAL_ORB = 6;
export const PART_PARTICLE = 7;

export type BookPartId =
  | typeof PART_NONE
  | typeof PART_PAPER
  | typeof PART_BOOK_STROKE
  | typeof PART_BRANCH
  | typeof PART_NODE
  | typeof PART_FOCAL_STEM
  | typeof PART_FOCAL_ORB
  | typeof PART_PARTICLE;

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface BookFieldGrid {
  readonly cols: number;
  readonly rows: number;
  /** Base intensity in [0, 1] for each cell (length = cols * rows). */
  readonly baseIntensity: Float32Array;
  /** Primary semantic part ID for each cell. */
  readonly partId: Uint8Array;
  /** Normalized progress along neural branches, page stack depth, or radial distance. */
  readonly flowParam: Float32Array;
  /** Canonical icon X coordinate (0..1024) for each cell. */
  readonly iconX: Float32Array;
  /** Canonical icon Y coordinate (0..1024) for each cell. */
  readonly iconY: Float32Array;
  /** Deterministic pseudo-random seed per cell in [0, 1). */
  readonly cellSeed: Float32Array;
}

function sampleCubicBezier(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  steps: number,
): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    const x =
      u * u * u * p0.x +
      3 * u * u * t * p1.x +
      3 * u * t * t * p2.x +
      t * t * t * p3.x;
    const y =
      u * u * u * p0.y +
      3 * u * u * t * p1.y +
      3 * u * t * t * p2.y +
      t * t * t * p3.y;
    pts.push({ x, y });
  }
  return pts;
}

function mirrorPointsX(pts: readonly Point2D[], cx = 512): Point2D[] {
  return pts.map((p) => ({ x: 2 * cx - p.x, y: p.y }));
}

// ─── Canonical Open-Book Architecture (0..1024 Space) ───

/** Sweeping top edge of the left open page (gentle crown rising off spine). */
const LEFT_TOP_ARCH = sampleCubicBezier(
  { x: 164, y: 374 },
  { x: 304, y: 330 },
  { x: 438, y: 378 },
  { x: 512, y: 486 },
  16,
);
const RIGHT_TOP_ARCH = mirrorPointsX(LEFT_TOP_ARCH).reverse();

/** Sweeping bottom edge of the left top-most open page. */
const LEFT_BOTTOM_PAGE = sampleCubicBezier(
  { x: 164, y: 724 },
  { x: 314, y: 696 },
  { x: 440, y: 748 },
  { x: 512, y: 828 },
  14,
);
const RIGHT_BOTTOM_PAGE = mirrorPointsX(LEFT_BOTTOM_PAGE).reverse();

/** Mid-stack fanned page ridge (universally signals multi-page open book thickness). */
const LEFT_MID_STACK = [
  { x: 132, y: 404 },
  { x: 132, y: 758 },
  ...sampleCubicBezier(
    { x: 132, y: 758 },
    { x: 298, y: 740 },
    { x: 432, y: 788 },
    { x: 512, y: 862 },
    12,
  ).slice(1),
];
const RIGHT_MID_STACK = mirrorPointsX(LEFT_MID_STACK).reverse();

/** Outer hardcover boards + recessed spine binding cradle at bottom center. */
const OUTER_HARDCOVER_CHAIN: readonly Point2D[] = [
  { x: 164, y: 410 },
  { x: 96, y: 418 },
  { x: 96, y: 792 },
  { x: 472, y: 882 },
  { x: 512, y: 902 },
  { x: 552, y: 882 },
  { x: 928, y: 792 },
  { x: 928, y: 418 },
  { x: 860, y: 410 },
];

/** Primary bold structural outlines of the open book (top pages + outer cover + spine). */
const PRIMARY_BOOK_CHAINS: ReadonlyArray<readonly Point2D[]> = [
  OUTER_HARDCOVER_CHAIN,
  [
    { x: 164, y: 724 },
    { x: 164, y: 374 },
    ...LEFT_TOP_ARCH.slice(1),
    ...RIGHT_TOP_ARCH.slice(1),
    { x: 860, y: 724 },
  ],
  [...LEFT_BOTTOM_PAGE, ...RIGHT_BOTTOM_PAGE.slice(1)],
  [
    { x: 512, y: 486 },
    { x: 512, y: 902 },
  ],
];

/** Secondary layered page-edge contours (slightly finer than primary outlines). */
const SECONDARY_PAGE_STACK_CHAINS: ReadonlyArray<readonly Point2D[]> = [
  LEFT_MID_STACK,
  RIGHT_MID_STACK,
];

/** Delicate curved perspective text lines printed on left & right open pages. */
function buildPagePrintedLines(): Point2D[][] {
  const lines: Point2D[][] = [];
  const rowBasesY = [466, 524, 582, 640, 694];
  const leftEndX = [456, 464, 458, 462, 386];
  const rightStartX = [568, 560, 566, 562, 638];

  for (let row = 0; row < rowBasesY.length; row += 1) {
    const baseY = rowBasesY[row];
    const lPts: Point2D[] = [];
    const rPts: Point2D[] = [];
    const steps = 6;
    const xMinL = 208;
    const xMaxL = leftEndX[row];
    const xMaxR = 816;
    const xMinR = rightStartX[row];

    for (let s = 0; s <= steps; s += 1) {
      const f = s / steps;
      // Gentle open-book page arch: slight lift near middle, soft dip into spine gutter
      const lx = xMinL + (xMaxL - xMinL) * f;
      const uL = (lx - 164) / (512 - 164);
      const liftL = -16 * Math.sin(uL * Math.PI * 0.82) + 34 * uL * uL;
      lPts.push({ x: lx, y: baseY + liftL });

      const rx = xMaxR - (xMaxR - xMinR) * f;
      const uR = (860 - rx) / (860 - 512);
      const liftR = -16 * Math.sin(uR * Math.PI * 0.82) + 34 * uR * uR;
      rPts.push({ x: rx, y: baseY + liftR });
    }
    lines.push(lPts, rPts);
  }
  return lines;
}

const PAGE_PRINTED_LINES: ReadonlyArray<readonly Point2D[]> =
  buildPagePrintedLines();

// ─── Seamind Coral Focal Orb, Stem & Radiating Mindmap Constellation ───

export const FOCAL_ORB = { x: 512, y: 174, r: 54 } as const;

const FOCAL_STEM = {
  a: { x: 512, y: 428 },
  b: { x: 512, y: 230 },
  halfWidth: 9.5,
} as const;

/**
 * Slender knowledge branches radiating outward from above the spine and from
 * the open book wings — kept crisp and cleanly separated from the open pages.
 */
const NEURAL_BRANCHES: ReadonlyArray<readonly Point2D[]> = [
  sampleCubicBezier(
    { x: 500, y: 368 },
    { x: 432, y: 298 },
    { x: 356, y: 254 },
    { x: 266, y: 236 },
    10,
  ),
  sampleCubicBezier(
    { x: 524, y: 368 },
    { x: 592, y: 298 },
    { x: 668, y: 254 },
    { x: 758, y: 236 },
    10,
  ),
  [
    { x: 374, y: 270 },
    { x: 366, y: 184 },
  ],
  [
    { x: 650, y: 270 },
    { x: 658, y: 184 },
  ],
  [
    { x: 96, y: 572 },
    { x: 24, y: 530 },
  ],
  [
    { x: 928, y: 572 },
    { x: 1000, y: 530 },
  ],
];

const KNOWLEDGE_NODES: ReadonlyArray<{
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly flow: number;
}> = [
  { x: 266, y: 236, r: 26, flow: 0.92 },
  { x: 758, y: 236, r: 26, flow: 0.92 },
  { x: 366, y: 184, r: 20, flow: 0.72 },
  { x: 658, y: 184, r: 20, flow: 0.72 },
  { x: 24, y: 530, r: 23, flow: 1.0 },
  { x: 1000, y: 530, r: 23, flow: 1.0 },
];

// ─── Geometry Primitives ───

function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { dist: number; t: number } {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  const t =
    lenSq > 0
      ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq))
      : 0;
  const dx = px - (ax + vx * t);
  const dy = py - (ay + vy * t);
  return { dist: Math.hypot(dx, dy), t };
}

function distToPolyline(
  px: number,
  py: number,
  pts: readonly Point2D[],
): { dist: number; u: number } {
  let minDist = Infinity;
  let totalLen = 0;
  let bestAt = 0;

  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    const { dist, t } = distToSegment(px, py, a.x, a.y, b.x, b.y);
    if (dist < minDist) {
      minDist = dist;
      bestAt = totalLen + segLen * t;
    }
    totalLen += segLen;
  }

  return { dist: minDist, u: totalLen > 0 ? bestAt / totalLen : 0 };
}

function smoothfalloff(
  distance: number,
  coreRadius: number,
  feather: number,
): number {
  if (distance <= coreRadius) return 1;
  if (distance >= coreRadius + feather) return 0;
  const t = (distance - coreRadius) / feather;
  return 1 - t * t * (3 - 2 * t);
}

export function hashCell2D(col: number, row: number): number {
  let h = (col * 374761393 + row * 668265263) ^ 0x5bf03635;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Evaluates Seamind's canonical open-book emblem at a single point `(ix, iy)` in `0..1024`.
 */
export function sampleSeamindBookPoint(
  ix: number,
  iy: number,
  compactMode = false,
): { intensity: number; partId: BookPartId; flowParam: number } {
  const strokeHalf = compactMode ? 22 : 9.5;
  const strokeFeather = compactMode ? 18 : 7.5;
  const stackHalf = compactMode ? 14 : 6.2;
  const stackFeather = compactMode ? 12 : 5.8;

  // 1. Floating Coral Focal Orb (top center above spine)
  const orbRadius = compactMode ? FOCAL_ORB.r + 12 : FOCAL_ORB.r;
  const orbDist = Math.hypot(ix - FOCAL_ORB.x, iy - FOCAL_ORB.y);
  if (orbDist <= orbRadius + 24) {
    const radial = Math.min(1, orbDist / orbRadius);
    if (orbDist <= orbRadius + 5) {
      const rimShade = 0.72 + 0.28 * (1 - radial * radial * 0.5);
      const edge = smoothfalloff(orbDist, orbRadius - 3, 10);
      return {
        intensity: rimShade * edge,
        partId: PART_FOCAL_ORB,
        flowParam: radial,
      };
    }
    const halo = smoothfalloff(orbDist, orbRadius + 2, 22) * 0.28;
    if (halo > 0.05) {
      return {
        intensity: halo,
        partId: PART_FOCAL_ORB,
        flowParam: 1,
      };
    }
  }

  // 2. Slender Rising Coral Stem (clean air gap above spine crease)
  const stem = distToSegment(
    ix,
    iy,
    FOCAL_STEM.a.x,
    FOCAL_STEM.a.y,
    FOCAL_STEM.b.x,
    FOCAL_STEM.b.y,
  );
  const stemWeight = smoothfalloff(
    stem.dist,
    compactMode ? 16 : FOCAL_STEM.halfWidth,
    compactMode ? 12 : 7,
  );
  if (stemWeight > 0.26) {
    return {
      intensity: 0.62 + 0.34 * stemWeight,
      partId: PART_FOCAL_STEM,
      flowParam: stem.t,
    };
  }

  // 3. Primary Open-Book Contours (Outer Hardcover, Arched Top Pages, Bottom Edge, Spine)
  let bestPrimaryDist = Infinity;
  for (const chain of PRIMARY_BOOK_CHAINS) {
    const d = distToPolyline(ix, iy, chain).dist;
    if (d < bestPrimaryDist) bestPrimaryDist = d;
  }
  const primaryWeight = smoothfalloff(
    bestPrimaryDist,
    strokeHalf,
    strokeFeather,
  );
  if (primaryWeight > 0.2) {
    return {
      intensity: 0.42 + 0.56 * primaryWeight,
      partId: PART_BOOK_STROKE,
      flowParam: Math.min(1, Math.abs(ix - 512) / 420),
    };
  }

  // 4. Secondary Fanned Page-Stack Contour (creates unmistakable layered page thickness)
  if (!compactMode) {
    let bestStackDist = Infinity;
    for (const chain of SECONDARY_PAGE_STACK_CHAINS) {
      const d = distToPolyline(ix, iy, chain).dist;
      if (d < bestStackDist) bestStackDist = d;
    }
    const stackWeight = smoothfalloff(bestStackDist, stackHalf, stackFeather);
    if (stackWeight > 0.22) {
      return {
        intensity: 0.3 + 0.42 * stackWeight,
        partId: PART_BOOK_STROKE,
        flowParam: Math.min(1, Math.abs(ix - 512) / 420),
      };
    }
  }

  // 5. Crisp Knowledge Nodes (distinct constellation circles outside the open pages)
  for (const node of KNOWLEDGE_NODES) {
    const nr = compactMode ? node.r + 8 : node.r;
    const nd = Math.hypot(ix - node.x, iy - node.y);
    if (nd <= nr + 10) {
      const w = smoothfalloff(nd, nr - 2, 10);
      if (w > 0.2) {
        return {
          intensity: 0.5 + 0.46 * w,
          partId: PART_NODE,
          flowParam: node.flow,
        };
      }
    }
  }

  // 6. Slender Mindmap Neural Branches
  let bestBranchDist = Infinity;
  let bestBranchU = 0;
  for (const branch of NEURAL_BRANCHES) {
    const res = distToPolyline(ix, iy, branch);
    if (res.dist < bestBranchDist) {
      bestBranchDist = res.dist;
      bestBranchU = res.u;
    }
  }
  const branchWeight = smoothfalloff(
    bestBranchDist,
    compactMode ? 12 : 6.2,
    compactMode ? 10 : 6.2,
  );
  if (branchWeight > 0.26) {
    return {
      intensity: 0.4 + 0.48 * branchWeight,
      partId: PART_BRANCH,
      flowParam: bestBranchU,
    };
  }

  // 7. Delicate Curved Perspective Text Lines & Spine Crease Micro-Shadow (Hollow Open Pages)
  if (!compactMode) {
    let bestLineDist = Infinity;
    for (const line of PAGE_PRINTED_LINES) {
      const d = distToPolyline(ix, iy, line).dist;
      if (d < bestLineDist) bestLineDist = d;
    }
    const lineWeight = smoothfalloff(bestLineDist, 7.2, 3.8);
    if (lineWeight > 0.3) {
      return {
        intensity: 0.14 + 0.18 * lineWeight,
        partId: PART_PAPER,
        flowParam: Math.min(1, Math.abs(ix - 512) / 360),
      };
    }

    // Subtle 3D gutter crease shadow right beside the central vertical spine
    if (iy >= 505 && iy <= 812) {
      const spineDx = Math.abs(ix - 512);
      if (spineDx > 14 && spineDx < 46) {
        const gutter = smoothfalloff(spineDx, 16, 30) * 0.22;
        if (gutter > 0.06) {
          return {
            intensity: gutter,
            partId: PART_PAPER,
            flowParam: 0.08,
          };
        }
      }
    }
  }

  // 8. Subtle Atmospheric Field Bleed for Sparse Drifting Sparkles
  const bookCenterDist = Math.hypot((ix - 512) * 0.82, (iy - 525) * 1.02);
  if (bookCenterDist < 510) {
    const softEdge = Math.max(0, 1 - bookCenterDist / 510);
    return {
      intensity: softEdge * 0.08,
      partId: PART_PARTICLE,
      flowParam: softEdge,
    };
  }

  return { intensity: 0, partId: PART_NONE, flowParam: 0 };
}

/**
 * Pre-bakes the canonical Seamind open-book field onto a `(cols, rows)` ASCII grid
 * with true aspect preservation, ready for fast 60fps per-frame animation.
 */
export function buildSeamindBookField(
  cols: number,
  rows: number,
  cellAspect: number,
  options?: { compactMode?: boolean; scale?: number; offsetY?: number },
): BookFieldGrid {
  const safeCols = Math.max(8, Math.floor(cols));
  const safeRows = Math.max(6, Math.floor(rows));
  const count = safeCols * safeRows;
  const baseIntensity = new Float32Array(count);
  const partId = new Uint8Array(count);
  const flowParam = new Float32Array(count);
  const iconX = new Float32Array(count);
  const iconY = new Float32Array(count);
  const cellSeed = new Float32Array(count);

  const compactMode = options?.compactMode ?? false;
  const scale = options?.scale ?? 0.94;
  const offsetY = options?.offsetY ?? 0;

  // True aspect-preserving projection covering full width (18..1006) and height (112..910)
  const physW = safeCols * cellAspect;
  const physH = safeRows;
  const pxPerWorldUnit = Math.min(physW / 1040, physH / 840) * scale;
  const halfW = physW * 0.5;
  const halfH = physH * 0.5;

  for (let r = 0; r < safeRows; r += 1) {
    for (let c = 0; c < safeCols; c += 1) {
      const idx = r * safeCols + c;
      const px = (c + 0.5) * cellAspect - halfW;
      const py = r + 0.5 - halfH - offsetY * physH;
      const ix = 512 + px / pxPerWorldUnit;
      const iy = 518 + py / pxPerWorldUnit;

      iconX[idx] = ix;
      iconY[idx] = iy;
      cellSeed[idx] = hashCell2D(c, r);

      const sample = sampleSeamindBookPoint(ix, iy, compactMode);
      baseIntensity[idx] = sample.intensity;
      partId[idx] = sample.partId;
      flowParam[idx] = sample.flowParam;
    }
  }

  return {
    cols: safeCols,
    rows: safeRows,
    baseIntensity,
    partId,
    flowParam,
    iconX,
    iconY,
    cellSeed,
  };
}

/**
 * Maps a normalized density value in [0, 1] + subtle cell jitter to an ASCII glyph.
 */
export function pickAsciiGlyph(intensity: number, shimmer = 0): string {
  if (intensity <= 0.045) return ' ';
  const clamped = Math.max(0, Math.min(0.999, intensity + shimmer));
  const index = Math.min(
    ASCII_GLYPH_RAMP.length - 1,
    Math.max(1, Math.floor(clamped * ASCII_GLYPH_RAMP.length)),
  );
  return ASCII_GLYPH_RAMP[index];
}
