/**
 * Full-bleed Seamind ("Sea + Mind") dynamic ASCII world engine.
 *
 * Composes 5 cohesive atmospheric layers in a single unified monospace grid:
 * 1. Sunset sky with multi-ring glowing sun disc, drifting ASCII clouds & gliding seabirds
 * 2. Horizon Seamind open-book silhouette bathed in warm sunset edge light
 * 3. Articulated leaping ASCII whale (curved spine spline, sculpted torso, pectoral flipper,
 *    dorsal fin, dual-lobed crescent tail flukes & breaching water-spray droplets)
 * 4. 3-layer parallax rolling ocean waves with glittering sunset reflection path
 * 5. Interactive cursor glow & click water ripples
 *
 * Pure math module (zero DOM dependencies) for deterministic unit testing and 60fps rendering.
 */

import {
  ASCII_GLYPH_RAMP,
  hashCell2D,
  PART_BOOK_STROKE,
  PART_BRANCH,
  PART_FOCAL_ORB,
  PART_FOCAL_STEM,
  PART_NODE,
  PART_NONE,
  PART_PAPER,
  PART_PARTICLE,
  pickAsciiGlyph,
  sampleSeamindBookPoint,
} from './seamind-ascii-book-model';

export type AsciiScenePreset = 'sunset-whale' | 'book-horizon' | 'minimal';

export const ASCII_SCENE_STORAGE_KEY = 'seamind.agent.asciiScenePreset';

export const ASCII_SCENE_OPTIONS: ReadonlyArray<{
  readonly id: AsciiScenePreset;
  readonly label: string;
  readonly hint: string;
}> = [
  { id: 'sunset-whale', label: '落日跃鲸', hint: '全屏落日 · 跃鲸 · 书海' },
  { id: 'book-horizon', label: '书海星光', hint: '翻开书本 · 落日海面' },
  { id: 'minimal', label: '静谧纯底', hint: '关闭动态 ASCII 背景' },
];

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface AsciiWorldPalette {
  readonly isDark: boolean;
  readonly ink: RgbColor;
  readonly accent: RgbColor;
  readonly sunCore: RgbColor;
  readonly sunCoral: RgbColor;
  readonly duskRose: RgbColor;
  readonly duskViolet: RgbColor;
  readonly whaleBody: RgbColor;
  readonly whaleBelly: RgbColor;
  readonly oceanDeep: RgbColor;
  readonly oceanFoam: RgbColor;
}

export const DEFAULT_LIGHT_WORLD_PALETTE: AsciiWorldPalette = {
  isDark: false,
  ink: { r: 30, g: 45, b: 58 },
  accent: { r: 18, g: 122, b: 118 },
  sunCore: { r: 232, g: 152, b: 54 },
  sunCoral: { r: 222, g: 94, b: 64 },
  duskRose: { r: 196, g: 92, b: 126 },
  duskViolet: { r: 102, g: 108, b: 162 },
  whaleBody: { r: 32, g: 64, b: 84 },
  whaleBelly: { r: 58, g: 116, b: 128 },
  oceanDeep: { r: 46, g: 84, b: 104 },
  oceanFoam: { r: 42, g: 126, b: 126 },
};

export const DEFAULT_DARK_WORLD_PALETTE: AsciiWorldPalette = {
  isDark: true,
  ink: { r: 234, g: 232, b: 225 },
  accent: { r: 86, g: 214, b: 196 },
  sunCore: { r: 255, g: 188, b: 102 },
  sunCoral: { r: 244, g: 114, b: 84 },
  duskRose: { r: 216, g: 106, b: 156 },
  duskViolet: { r: 132, g: 122, b: 232 },
  whaleBody: { r: 92, g: 192, b: 212 },
  whaleBelly: { r: 148, g: 224, b: 214 },
  oceanDeep: { r: 66, g: 136, b: 164 },
  oceanFoam: { r: 118, g: 220, b: 204 },
};

export const SCENE_LAYER_NONE = 0;
export const SCENE_LAYER_SKY_GLOW = 1;
export const SCENE_LAYER_SUN = 2;
export const SCENE_LAYER_CLOUD = 3;
export const SCENE_LAYER_BIRD = 4;
export const SCENE_LAYER_BOOK = 5;
export const SCENE_LAYER_OCEAN = 6;
export const SCENE_LAYER_WHALE = 7;
export const SCENE_LAYER_SPRAY = 8;

export type SceneLayerId =
  | typeof SCENE_LAYER_NONE
  | typeof SCENE_LAYER_SKY_GLOW
  | typeof SCENE_LAYER_SUN
  | typeof SCENE_LAYER_CLOUD
  | typeof SCENE_LAYER_BIRD
  | typeof SCENE_LAYER_BOOK
  | typeof SCENE_LAYER_OCEAN
  | typeof SCENE_LAYER_WHALE
  | typeof SCENE_LAYER_SPRAY;

export interface SceneCellSample {
  readonly layer: SceneLayerId;
  readonly glyph: string;
  readonly intensity: number;
  readonly color: RgbColor;
  readonly alpha: number;
  readonly tileAlpha: number;
}

export interface WhaleSpineNode {
  readonly x: number;
  readonly y: number;
  readonly tx: number;
  readonly ty: number;
  readonly nx: number;
  readonly ny: number;
  readonly r: number;
  readonly s: number;
}

export interface WhalePose {
  readonly spine: readonly WhaleSpineNode[];
  readonly pecBase: { readonly x: number; readonly y: number };
  readonly pecMid: { readonly x: number; readonly y: number };
  readonly pecTip: { readonly x: number; readonly y: number };
  readonly dorsalBase: { readonly x: number; readonly y: number };
  readonly dorsalTip: { readonly x: number; readonly y: number };
  readonly flukeCenter: { readonly x: number; readonly y: number };
  readonly flukeLeftMid: { readonly x: number; readonly y: number };
  readonly flukeLeftTip: { readonly x: number; readonly y: number };
  readonly flukeRightMid: { readonly x: number; readonly y: number };
  readonly flukeRightTip: { readonly x: number; readonly y: number };
  readonly eye: { readonly x: number; readonly y: number };
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly breachIntensity: number;
}

export interface PrebakedBookOverlay {
  readonly cols: number;
  readonly rows: number;
  readonly intensity: Float32Array;
  readonly partId: Uint8Array;
  readonly flowParam: Float32Array;
  readonly bookX: Float32Array;
}

export interface SceneFrameContext {
  readonly time: number;
  readonly aspect: number;
  readonly preset: AsciiScenePreset;
  readonly palette: AsciiWorldPalette;
  readonly horizonY: number;
  readonly sunX: number;
  readonly sunY: number;
  readonly sunR: number;
  readonly bookCenterX: number;
  readonly bookCenterY: number;
  readonly bookScale: number;
  readonly whale: WhalePose | null;
  readonly prebakedBook?: PrebakedBookOverlay | null;
}

export function mixRgb(a: RgbColor, b: RgbColor, t: number): RgbColor {
  const k = Math.max(0, Math.min(1, t));
  return {
    r: Math.round(a.r + (b.r - a.r) * k),
    g: Math.round(a.g + (b.g - a.g) * k),
    b: Math.round(a.b + (b.b - a.b) * k),
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1e-6));
  return t * t * (3 - 2 * t);
}

function distToSegmentSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { distSq: number; t: number } {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  const t =
    lenSq > 1e-9 ? clamp01(((px - ax) * vx + (py - ay) * vy) / lenSq) : 0;
  const dx = px - (ax + vx * t);
  const dy = py - (ay + vy * t);
  return { distSq: dx * dx + dy * dy, t };
}

/**
 * Iconic whale cross-sectional radius profile in isotropic height units (`y = 0..1`).
 * s = 0: rounded snout/rostrum -> s = 0.28: broad muscular torso -> s = 1: slender peduncle.
 */
function whaleTorsoRadius(s: number, scale: number): number {
  if (s <= 0 || s >= 1) return 0;
  if (s < 0.14) {
    // Sleek rounded humpback / blue-whale snout tapering smoothly into head dome
    return scale * 0.062 * Math.pow(s / 0.14, 0.58);
  }
  if (s < 0.38) {
    const u = (s - 0.14) / 0.24;
    return scale * (0.062 + 0.01 * Math.sin(u * Math.PI));
  }
  if (s < 0.82) {
    const u = (s - 0.38) / 0.44;
    return scale * (0.062 * (1 - u * 0.72) + 0.004 * Math.sin(u * Math.PI));
  }
  const u = (s - 0.82) / 0.18;
  return scale * (0.0175 * (1 - u * 0.4));
}

function evalCubic(
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  p3: { x: number; y: number },
  t: number,
): { x: number; y: number } {
  const u = 1 - t;
  const u2 = u * u;
  const t2 = t * t;
  return {
    x: u2 * u * p0.x + 3 * u2 * t * p1.x + 3 * u * t2 * p2.x + t2 * t * p3.x,
    y: u2 * u * p0.y + 3 * u2 * t * p1.y + 3 * u * t2 * p2.y + t2 * t * p3.y,
  };
}

/**
 * Computes the articulated breaching whale pose in isotropic coordinates
 * (`x ∈ [0, aspect]`, `y ∈ [0, 1]`).
 *
 * The whale performs a slow, hypnotic breach & ocean-surge arc sweeping behind
 * the centered frosted glass composer — never leaving the viewport empty.
 */
export function buildWhalePose(time: number, aspect: number): WhalePose {
  const safeAspect = Math.max(0.8, aspect);
  const scale = Math.min(1.12, Math.max(0.78, safeAspect / 1.55));
  const spineSteps = 20;

  // Smooth rhythmic breach cycle: gracefully leaps & undulates behind the centered glass composer
  const breachOsc = Math.sin(time * 0.45);
  const tailBeat = Math.sin(time * 1.45);
  const driftX = Math.sin(time * 0.25) * 0.055 * safeAspect;
  const cx = safeAspect * 0.5 + driftX;
  const cy = 0.56 - breachOsc * 0.038;
  const span = Math.min(safeAspect * 0.74, 1.02 * scale);

  // Graceful breaching S/C cubic Bezier: head surging forward-right, back arching cleanly, tail lifting from sea
  const p0 = {
    x: cx + span * 0.36,
    y: cy - 0.115 * scale - breachOsc * 0.032,
  };
  const p1 = {
    x: cx + span * 0.14,
    y: cy - 0.245 * scale - breachOsc * 0.025,
  };
  const p2 = {
    x: cx - span * 0.18,
    y: cy - 0.125 * scale + breachOsc * 0.015,
  };
  const p3 = {
    x: cx - span * 0.38,
    y: cy + 0.135 * scale + tailBeat * 0.024 * scale,
  };

  const rawPoints: Array<{ x: number; y: number; s: number }> = [];
  for (let i = 0; i <= spineSteps; i += 1) {
    const s = i / spineSteps;
    const pt = evalCubic(p0, p1, p2, p3, s);
    // Subtle living sinusoidal swimming wave traveling from snout -> tail
    const swimWave =
      Math.sin(time * 1.55 - s * 4.2) * (0.008 + s * s * 0.024) * scale;
    rawPoints.push({ x: pt.x, y: pt.y + swimWave, s });
  }

  const spine: WhaleSpineNode[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const expandBounds = (x: number, y: number, pad: number) => {
    if (x - pad < minX) minX = x - pad;
    if (x + pad > maxX) maxX = x + pad;
    if (y - pad < minY) minY = y - pad;
    if (y + pad > maxY) maxY = y + pad;
  };

  for (let i = 0; i <= spineSteps; i += 1) {
    const prev = rawPoints[Math.max(0, i - 1)];
    const next = rawPoints[Math.min(spineSteps, i + 1)];
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    // Dorsal normal points upward in screen space (negative Y)
    let nx = ty;
    let ny = -tx;
    if (ny > 0) {
      nx = -nx;
      ny = -ny;
    }
    const r = whaleTorsoRadius(rawPoints[i].s, scale);
    spine.push({
      x: rawPoints[i].x,
      y: rawPoints[i].y,
      tx,
      ty,
      nx,
      ny,
      r,
      s: rawPoints[i].s,
    });
    expandBounds(rawPoints[i].x, rawPoints[i].y, r + 0.05);
  }

  // Sweeping humpback pectoral flipper attached at ventral chest (s ≈ 0.30)
  const pecNode = spine[Math.round(spineSteps * 0.3)];
  const pecSwing = Math.sin(time * 1.15 + 0.4) * 0.02 * scale;
  const pecBase = {
    x: pecNode.x - pecNode.nx * pecNode.r * 0.58,
    y: pecNode.y - pecNode.ny * pecNode.r * 0.58,
  };
  const pecMid = {
    x: pecBase.x + pecNode.tx * 0.058 * scale - pecNode.nx * 0.095 * scale,
    y:
      pecBase.y +
      pecNode.ty * 0.058 * scale -
      pecNode.ny * (0.095 * scale + pecSwing),
  };
  const pecTip = {
    x: pecMid.x + pecNode.tx * 0.088 * scale - pecNode.nx * 0.048 * scale,
    y:
      pecMid.y +
      pecNode.ty * 0.088 * scale -
      pecNode.ny * (0.045 * scale + pecSwing * 1.25),
  };
  expandBounds(pecTip.x, pecTip.y, 0.04);
  expandBounds(pecMid.x, pecMid.y, 0.04);

  // Curved dorsal fin ridge on upper back (s ≈ 0.62)
  const dorNode = spine[Math.round(spineSteps * 0.62)];
  const dorsalBase = {
    x: dorNode.x + dorNode.nx * dorNode.r * 0.72,
    y: dorNode.y + dorNode.ny * dorNode.r * 0.72,
  };
  const dorsalTip = {
    x: dorsalBase.x + dorNode.tx * 0.04 * scale + dorNode.nx * 0.042 * scale,
    y: dorsalBase.y + dorNode.ty * 0.04 * scale + dorNode.ny * 0.042 * scale,
  };
  expandBounds(dorsalTip.x, dorsalTip.y, 0.03);

  // Broad iconic crescent dual-lobed tail flukes lifting cleanly above the sea spray
  const tail = spine[spineSteps];
  const flukeCenter = { x: tail.x, y: tail.y };
  const flukeFlare = (0.098 + tailBeat * 0.014) * scale;
  const flukeSweep = 0.056 * scale;
  // Blend tail normal slightly toward horizontal so both crescent lobes fan gracefully above the horizon
  let fx = tail.nx * 0.78 - 0.36;
  let fy = tail.ny * 0.72 - 0.24;
  const fLen = Math.hypot(fx, fy) || 1;
  fx /= fLen;
  fy /= fLen;
  const flukeLeftMid = {
    x: tail.x + tail.tx * flukeSweep * 0.36 + fx * flukeFlare * 0.56,
    y: tail.y + tail.ty * flukeSweep * 0.36 + fy * flukeFlare * 0.56,
  };
  const flukeLeftTip = {
    x: tail.x + tail.tx * flukeSweep * 0.96 + fx * flukeFlare * 1.02,
    y: tail.y + tail.ty * flukeSweep * 0.96 + fy * flukeFlare * 1.02,
  };
  const flukeRightMid = {
    x: tail.x + tail.tx * flukeSweep * 0.34 - fx * flukeFlare * 0.54,
    y: tail.y + tail.ty * flukeSweep * 0.34 - fy * flukeFlare * 0.44,
  };
  const flukeRightTip = {
    x: tail.x + tail.tx * flukeSweep * 0.92 - fx * flukeFlare * 0.96,
    y: tail.y + tail.ty * flukeSweep * 0.92 - fy * flukeFlare * 0.68,
  };
  expandBounds(flukeLeftTip.x, flukeLeftTip.y, 0.045);
  expandBounds(flukeRightTip.x, flukeRightTip.y, 0.045);

  const eyeNode = spine[Math.round(spineSteps * 0.14)];
  const eye = {
    x: eyeNode.x + eyeNode.nx * eyeNode.r * 0.1,
    y: eyeNode.y + eyeNode.ny * eyeNode.r * 0.1,
  };

  return {
    spine,
    pecBase,
    pecMid,
    pecTip,
    dorsalBase,
    dorsalTip,
    flukeCenter,
    flukeLeftMid,
    flukeLeftTip,
    flukeRightMid,
    flukeRightTip,
    eye,
    minX,
    maxX,
    minY,
    maxY,
    breachIntensity: 0.5 + 0.5 * breachOsc,
  };
}

/**
 * Builds shared per-frame scene constants (sun position, horizon, open book anchor, whale pose).
 */
export function buildSceneFrameContext(
  time: number,
  aspect: number,
  preset: AsciiScenePreset,
  palette: AsciiWorldPalette,
): SceneFrameContext {
  const safeAspect = Math.max(0.8, aspect);
  const horizonY = 0.675;
  const sunX =
    preset === 'book-horizon' ? safeAspect * 0.72 : safeAspect * 0.78;
  const sunY = 0.255;
  const sunR = Math.min(0.125, safeAspect * 0.088);

  const bookCenterX =
    preset === 'book-horizon' ? safeAspect * 0.5 : safeAspect * 0.21;
  const bookCenterY = preset === 'book-horizon' ? 0.25 : 0.2;
  const bookScale =
    preset === 'book-horizon'
      ? Math.min(0.43, safeAspect * 0.29)
      : Math.min(0.3, safeAspect * 0.205);

  return {
    time,
    aspect: safeAspect,
    preset,
    palette,
    horizonY,
    sunX,
    sunY,
    sunR,
    bookCenterX,
    bookCenterY,
    bookScale,
    whale: preset === 'sunset-whale' ? buildWhalePose(time, safeAspect) : null,
  };
}

/**
 * Pre-bakes the static horizon Seamind open-book SDF onto the viewport `(cols, rows)`
 * grid once per resize so per-frame rendering avoids re-evaluating 140+ segments per cell.
 */
export function buildPrebakedBookOverlay(
  cols: number,
  rows: number,
  aspect: number,
  preset: AsciiScenePreset,
): PrebakedBookOverlay {
  const safeCols = Math.max(8, Math.floor(cols));
  const safeRows = Math.max(6, Math.floor(rows));
  const safeAspect = Math.max(0.8, aspect);
  const count = safeCols * safeRows;
  const intensity = new Float32Array(count);
  const partId = new Uint8Array(count);
  const flowParam = new Float32Array(count);
  const bookX = new Float32Array(count);

  const bookCenterX =
    preset === 'book-horizon' ? safeAspect * 0.5 : safeAspect * 0.21;
  const bookCenterY = preset === 'book-horizon' ? 0.25 : 0.2;
  const bookScale =
    preset === 'book-horizon'
      ? Math.min(0.43, safeAspect * 0.29)
      : Math.min(0.3, safeAspect * 0.205);
  const compactStroke = preset !== 'book-horizon';

  for (let r = 0; r < safeRows; r += 1) {
    const ay = (r + 0.5) / safeRows;
    const by = 518 + ((ay - bookCenterY) / bookScale) * 1040;
    if (by < 80 || by > 950) continue;
    for (let c = 0; c < safeCols; c += 1) {
      const ax = ((c + 0.5) / safeCols) * safeAspect;
      const bx = 512 + ((ax - bookCenterX) / bookScale) * 1040;
      if (bx < -20 || bx > 1044) continue;
      const sample = sampleSeamindBookPoint(bx, by, compactStroke);
      if (
        sample.partId !== PART_NONE &&
        sample.partId !== PART_PARTICLE &&
        sample.intensity > 0.08
      ) {
        const idx = r * safeCols + c;
        intensity[idx] = sample.intensity;
        partId[idx] = sample.partId;
        flowParam[idx] = sample.flowParam;
        bookX[idx] = bx;
      }
    }
  }

  return {
    cols: safeCols,
    rows: safeRows,
    intensity,
    partId,
    flowParam,
    bookX,
  };
}

/**
 * Computes the undulating ocean horizon height at isotropic coordinate `ax`.
 */
export function evaluateHorizonWaveY(ax: number, time: number, baseY: number) {
  return (
    baseY +
    Math.sin(ax * 5.2 - time * 0.95) * 0.0085 +
    Math.sin(ax * 9.8 + time * 0.65) * 0.0042
  );
}

/**
 * Evaluates the leaping whale SDF & volumetric shading at isotropic point `(ax, ay)`.
 */
function sampleWhaleAt(
  ax: number,
  ay: number,
  whale: WhalePose,
  time: number,
  seed: number,
  palette: AsciiWorldPalette,
  horizonY: number,
): SceneCellSample | null {
  if (
    ax < whale.minX ||
    ax > whale.maxX ||
    ay < whale.minY ||
    ay > whale.maxY
  ) {
    return null;
  }

  let bestNormDist = Infinity;
  let bestS = 0;
  let bestSide = 0;
  let isFin = false;

  // 1. Sculpted body along spine segments
  const spine = whale.spine;
  for (let i = 0; i < spine.length - 1; i += 1) {
    const a = spine[i];
    const b = spine[i + 1];
    const { distSq, t } = distToSegmentSq(ax, ay, a.x, a.y, b.x, b.y);
    const r = a.r + (b.r - a.r) * t;
    if (r <= 1e-4) continue;
    const dist = Math.sqrt(distSq);
    const normD = dist / r;
    if (normD < bestNormDist) {
      bestNormDist = normD;
      bestS = a.s + (b.s - a.s) * t;
      const sx = a.x + (b.x - a.x) * t;
      const sy = a.y + (b.y - a.y) * t;
      const nx = a.nx + (b.nx - a.nx) * t;
      const ny = a.ny + (b.ny - a.ny) * t;
      bestSide = ((ax - sx) * nx + (ay - sy) * ny) / r;
    }
  }

  // 2. Pectoral flipper (2-segment swept wing)
  const pecSeg1 = distToSegmentSq(
    ax,
    ay,
    whale.pecBase.x,
    whale.pecBase.y,
    whale.pecMid.x,
    whale.pecMid.y,
  );
  const pecR1 = 0.026 * (1 - pecSeg1.t * 0.28);
  const pecD1 = Math.sqrt(pecSeg1.distSq) / pecR1;
  if (pecD1 < bestNormDist) {
    bestNormDist = pecD1;
    bestS = 0.34;
    bestSide = -0.35;
    isFin = true;
  }

  const pecSeg2 = distToSegmentSq(
    ax,
    ay,
    whale.pecMid.x,
    whale.pecMid.y,
    whale.pecTip.x,
    whale.pecTip.y,
  );
  const pecR2 = 0.019 * (1 - pecSeg2.t * 0.72);
  const pecD2 = Math.sqrt(pecSeg2.distSq) / Math.max(0.005, pecR2);
  if (pecD2 < bestNormDist) {
    bestNormDist = pecD2;
    bestS = 0.36;
    bestSide = -0.5;
    isFin = true;
  }

  // 3. Dorsal fin bump
  const dorSeg = distToSegmentSq(
    ax,
    ay,
    whale.dorsalBase.x,
    whale.dorsalBase.y,
    whale.dorsalTip.x,
    whale.dorsalTip.y,
  );
  const dorR = 0.018 * (1 - dorSeg.t * 0.72);
  const dorD = Math.sqrt(dorSeg.distSq) / Math.max(0.004, dorR);
  if (dorD < bestNormDist) {
    bestNormDist = dorD;
    bestS = 0.64;
    bestSide = 0.9;
    isFin = true;
  }

  // 4. Dual-lobed crescent tail flukes
  const flukeChains: ReadonlyArray<
    readonly [
      { readonly x: number; readonly y: number },
      { readonly x: number; readonly y: number },
      number,
      number,
    ]
  > = [
    [whale.flukeCenter, whale.flukeLeftMid, 0.026, 0.021],
    [whale.flukeLeftMid, whale.flukeLeftTip, 0.021, 0.005],
    [whale.flukeCenter, whale.flukeRightMid, 0.026, 0.021],
    [whale.flukeRightMid, whale.flukeRightTip, 0.021, 0.005],
  ];
  for (const [p0, p1, r0, r1] of flukeChains) {
    const seg = distToSegmentSq(ax, ay, p0.x, p0.y, p1.x, p1.y);
    const rr = r0 + (r1 - r0) * seg.t;
    const nd = Math.sqrt(seg.distSq) / Math.max(0.004, rr);
    if (nd < bestNormDist) {
      bestNormDist = nd;
      bestS = 0.96;
      bestSide = 0.35;
      isFin = true;
    }
  }

  if (bestNormDist > 1.24) return null;

  // Soft outer mist halo right along silhouette boundary
  const edgeMask = 1 - smoothstep(0.84, 1.24, bestNormDist);
  if (edgeMask <= 0.04) return null;

  // Slightly soften parts submerged deep below horizon wave line
  const submerge = smoothstep(horizonY + 0.02, horizonY + 0.16, ay);
  const shimmer = Math.sin(time * 2.1 + bestS * 9.5 + seed * 6.28) * 0.09;

  // Volumetric 3D whale contour density (darker crisp dorsal ridge, airy ventral belly)
  const dorsalRim = clamp01((bestSide - 0.25) / 0.75);
  const bellyFactor = clamp01((-bestSide - 0.15) / 0.85);
  const coreVolume = Math.sqrt(
    Math.max(0, 1 - bestNormDist * bestNormDist * 0.72),
  );
  let density =
    (0.36 +
      0.56 * coreVolume +
      dorsalRim * 0.16 -
      bellyFactor * 0.18 +
      shimmer) *
    edgeMask *
    (1 - submerge * 0.38);

  // Subtle glowing eye point
  const eyeDist = Math.hypot(ax - whale.eye.x, ay - whale.eye.y);
  const isEye = eyeDist < 0.011;

  // Color blending: deep oceanic whale body + glowing sunset coral-gold dorsal rim + bioluminescent flecks
  let color = mixRgb(palette.whaleBody, palette.whaleBelly, bellyFactor * 0.65);
  if (dorsalRim > 0.15) {
    const sunsetRimColor = mixRgb(
      palette.sunCoral,
      palette.sunCore,
      0.35 + 0.35 * (1 - bestS),
    );
    color = mixRgb(
      color,
      sunsetRimColor,
      dorsalRim * (palette.isDark ? 0.82 : 0.68),
    );
  } else if (seed > 0.86 && density > 0.5) {
    // Signature Image-3 subtle iridescent halftone micro-flecks
    color = mixRgb(
      color,
      seed > 0.93 ? palette.duskRose : palette.accent,
      0.42,
    );
  }
  if (isEye) {
    color = palette.sunCore;
    density = 0.95;
  }

  // Subtle belly baleen stripe modulation on lower throat
  if (!isFin && bestS < 0.42 && bellyFactor > 0.35) {
    const pleat = Math.sin(ay * 190 + bestS * 24) * 0.5 + 0.5;
    density *= 0.78 + 0.26 * pleat;
  }

  const clamped = clamp01(density);
  const glyph = isEye ? 'o' : pickAsciiGlyph(clamped, shimmer * 0.45);
  if (glyph === ' ') return null;

  const tileBase = palette.isDark ? 0.21 : 0.155;
  const tileAlpha =
    clamped > 0.34 ? tileBase * clamped * (1 - submerge * 0.5) : 0;
  const alpha = clamp01((0.46 + clamped * 0.52) * (1 - submerge * 0.34));

  return {
    layer: SCENE_LAYER_WHALE,
    glyph,
    intensity: clamped,
    color,
    alpha,
    tileAlpha,
  };
}

/**
 * Evaluates water spray droplets erupting where the breaching whale meets the ocean surface.
 */
function sampleBreachSprayAt(
  ax: number,
  ay: number,
  whale: WhalePose,
  time: number,
  seed: number,
  horizonY: number,
  palette: AsciiWorldPalette,
): SceneCellSample | null {
  const tailX = whale.flukeCenter.x;
  const chestX = whale.spine[Math.round(whale.spine.length * 0.22)].x;
  const dTail = Math.hypot((ax - tailX) * 0.95, (ay - (horizonY - 0.04)) * 1.1);
  const dChest = Math.hypot(
    (ax - chestX) * 0.85,
    (ay - (horizonY - 0.01)) * 1.25,
  );
  const near = Math.min(dTail, dChest);
  if (near > 0.17 || ay > horizonY + 0.06) return null;

  const falloff = 1 - near / 0.17;
  const risePhase = (time * (0.9 + seed * 0.8) + seed * 6.28) % 1;
  const sparkle =
    Math.sin(ax * 48 - time * 2.4 + seed * 19.3) *
    Math.cos(ay * 52 + time * 3.1 + seed * 11.7);
  if (seed < 0.78 || sparkle < 0.32 - falloff * 0.26) return null;

  const intensity = clamp01(falloff * (0.45 + 0.55 * (1 - risePhase)));
  const glyph =
    intensity > 0.62
      ? '*'
      : intensity > 0.42
        ? 'o'
        : intensity > 0.24
          ? ':'
          : '.';
  const color = mixRgb(
    palette.oceanFoam,
    palette.sunCore,
    seed > 0.9 ? 0.65 : 0.22,
  );

  return {
    layer: SCENE_LAYER_SPRAY,
    glyph,
    intensity,
    color,
    alpha: clamp01(0.28 + intensity * 0.58),
    tileAlpha: 0,
  };
}

/**
 * Evaluates the sunset sky, glowing sun disc, drifting ASCII clouds, gliding seabirds,
 * horizon Seamind open book, and rolling parallax sunset ocean for a single cell.
 */
export function sampleAsciiWorldCell(
  ax: number,
  ay: number,
  col: number,
  row: number,
  ctx: SceneFrameContext,
  interactiveBoost = 0,
): SceneCellSample {
  const { time, palette, horizonY, sunX, sunY, sunR, whale, preset } = ctx;
  const seed = hashCell2D(col, row);

  // 1. Foreground Leaping ASCII Whale (highest priority so it surges boldly across sky & sea)
  if (whale) {
    const whaleSample = sampleWhaleAt(
      ax,
      ay,
      whale,
      time,
      seed,
      palette,
      horizonY,
    );
    if (whaleSample) {
      if (interactiveBoost > 0.06) {
        return {
          ...whaleSample,
          color: mixRgb(
            whaleSample.color,
            palette.sunCore,
            interactiveBoost * 0.65,
          ),
          alpha: clamp01(whaleSample.alpha + interactiveBoost * 0.25),
        };
      }
      return whaleSample;
    }

    const spray = sampleBreachSprayAt(
      ax,
      ay,
      whale,
      time,
      seed,
      horizonY,
      palette,
    );
    if (spray) return spray;
  }

  // 2. Horizon Seamind Open Book (O(1) lookup from prebaked cache when available)
  const prebaked = ctx.prebakedBook;
  let bookPart: number = PART_NONE;
  let bookBase = 0;
  let bookFlow = 0;
  let bx = 512;

  if (prebaked && col < prebaked.cols && row < prebaked.rows) {
    const bIdx = row * prebaked.cols + col;
    bookPart = prebaked.partId[bIdx];
    if (bookPart !== PART_NONE) {
      bookBase = prebaked.intensity[bIdx];
      bookFlow = prebaked.flowParam[bIdx];
      bx = prebaked.bookX[bIdx];
    }
  } else {
    bx = 512 + ((ax - ctx.bookCenterX) / ctx.bookScale) * 1040;
    const by = 518 + ((ay - ctx.bookCenterY) / ctx.bookScale) * 1040;
    if (bx >= -20 && bx <= 1044 && by >= 80 && by <= 950) {
      const book = sampleSeamindBookPoint(bx, by, preset !== 'book-horizon');
      if (
        book.partId !== PART_NONE &&
        book.partId !== PART_PARTICLE &&
        book.intensity > 0.08
      ) {
        bookPart = book.partId;
        bookBase = book.intensity;
        bookFlow = book.flowParam;
      }
    }
  }

  if (bookPart !== PART_NONE) {
    const bookWave = Math.sin(time * 1.45 + bx * 0.008 + seed * 5.2) * 0.065;
    const intensity = clamp01(bookBase + bookWave + interactiveBoost * 0.7);
    let color = palette.ink;
    let alpha = 0.52;
    let tileAlpha = 0;

    if (bookPart === PART_FOCAL_ORB || bookPart === PART_FOCAL_STEM) {
      color = mixRgb(palette.sunCoral, palette.sunCore, 0.32);
      alpha = clamp01(0.62 + intensity * 0.34);
      tileAlpha =
        intensity > 0.4 ? (palette.isDark ? 0.16 : 0.12) * intensity : 0;
    } else if (bookPart === PART_BRANCH || bookPart === PART_NODE) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 2.0 - bookFlow * 4.2);
      color = mixRgb(palette.accent, palette.sunCoral, pulse * 0.45);
      alpha = clamp01(0.45 + intensity * 0.42);
      tileAlpha =
        intensity > 0.5 ? (palette.isDark ? 0.12 : 0.09) * intensity : 0;
    } else if (bookPart === PART_BOOK_STROKE) {
      // Warm sunset edge light kissing the right/top rim of the open book
      const sunSide = clamp01((bx - 360) / 520);
      color = mixRgb(
        palette.ink,
        palette.sunCoral,
        sunSide * (palette.isDark ? 0.46 : 0.34),
      );
      alpha = clamp01(
        (preset === 'book-horizon' ? 0.54 : 0.38) + intensity * 0.42,
      );
      tileAlpha =
        intensity > 0.55 ? (palette.isDark ? 0.12 : 0.085) * intensity : 0;
    } else if (bookPart === PART_PAPER) {
      color = mixRgb(palette.ink, palette.sunCore, 0.22);
      alpha = clamp01(0.18 + intensity * 0.42);
    }

    const glyph = pickAsciiGlyph(intensity, bookWave * 0.4);
    if (glyph !== ' ') {
      return {
        layer: SCENE_LAYER_BOOK,
        glyph,
        intensity,
        color,
        alpha,
        tileAlpha,
      };
    }
  }

  // 3. Rolling 3-Layer Parallax Ocean Waves & Glittering Sunset Reflection Path
  const surfaceY = evaluateHorizonWaveY(ax, time, horizonY);
  if (ay >= surfaceY) {
    const depth = clamp01((ay - surfaceY) / Math.max(0.08, 1 - surfaceY));
    // Perspective wave frequency compresses near horizon, expands in foreground
    const persp = 1 / (0.24 + depth * 1.15);
    const wave1 = Math.sin(
      ax * 8.5 * (0.65 + depth * 0.45) - time * 1.15 + depth * 12,
    );
    const wave2 = Math.sin(ax * 15.2 + time * 0.78 - depth * 18);
    const wave3 = Math.sin(
      (ay - surfaceY) * 58 * persp * 0.45 - time * 1.9 + ax * 4.2,
    );
    const crest = wave1 * 0.42 + wave2 * 0.24 + wave3 * 0.34;

    // Horizon crisp dividing shimmer line right at the waterline
    const atHorizonLine = ay - surfaceY < 0.015;

    // Sunset reflection path shimmering straight down below sunX
    const sunColHalfWidth = 0.068 + depth * 0.34;
    const sunDx = Math.abs(ax - sunX) / sunColHalfWidth;
    const sunPath = Math.exp(-sunDx * sunDx * 1.85);
    const glitter =
      sunPath *
      clamp01(0.5 + 0.5 * Math.sin(ax * 38 + time * 3.1 + seed * 14.5)) *
      (0.55 + 0.45 * clamp01(crest + 0.5));

    const combined =
      (atHorizonLine ? 0.52 : 0) +
      clamp01((crest + 0.32) * (0.42 + depth * 0.42)) +
      glitter * 0.62 +
      interactiveBoost * 0.75;

    if (combined > 0.14 || (seed > 0.92 && depth > 0.08)) {
      const waveGlyPool = atHorizonLine
        ? ['-', '=', '~', ':']
        : glitter > 0.38
          ? ['*', '%', 'o', '=', '~', ':']
          : depth > 0.55
            ? ['.', ':', '-', '~', '=', 'o', 'S', '%']
            : ['.', ':', '-', '~', '='];
      const gIdx = Math.min(
        waveGlyPool.length - 1,
        Math.max(0, Math.floor(clamp01(combined) * waveGlyPool.length)),
      );
      const glyph = waveGlyPool[gIdx];

      // Ocean color transitions from dusk rose-indigo at horizon to coastal teal-deep, lit by molten gold sun path
      const baseOcean = mixRgb(
        mixRgb(palette.duskViolet, palette.oceanDeep, 0.55),
        palette.oceanFoam,
        depth * 0.35 + clamp01(crest) * 0.28,
      );
      const sunReflectColor = mixRgb(
        palette.sunCoral,
        palette.sunCore,
        clamp01(0.3 + sunPath * 0.7 - depth * 0.25),
      );
      let color = mixRgb(
        baseOcean,
        sunReflectColor,
        clamp01(glitter * 1.35 + (atHorizonLine ? sunPath * 0.7 : 0)),
      );
      if (interactiveBoost > 0.08) {
        color = mixRgb(color, palette.accent, interactiveBoost * 0.8);
      }

      const alpha = clamp01(
        (palette.isDark ? 0.24 : 0.2) +
          combined * (palette.isDark ? 0.56 : 0.46),
      );
      const tileAlpha =
        combined > 0.68 && (glitter > 0.36 || depth > 0.5)
          ? (palette.isDark ? 0.11 : 0.075) * combined
          : 0;

      return {
        layer: SCENE_LAYER_OCEAN,
        glyph,
        intensity: clamp01(combined),
        color,
        alpha,
        tileAlpha,
      };
    }

    return {
      layer: SCENE_LAYER_NONE,
      glyph: ' ',
      intensity: 0,
      color: palette.oceanDeep,
      alpha: 0,
      tileAlpha: 0,
    };
  }

  // 4. Setting Sun Disc & Radiant Sunset Corona
  const sunDist = Math.hypot(ax - sunX, ay - sunY);
  if (sunDist <= sunR * 2.65) {
    const rNorm = sunDist / sunR;
    if (rNorm <= 1.06) {
      // Concentric sunlit disc with subtle atmospheric scanlines & living thermal shimmer
      const band = Math.sin(ay * 115 - time * 1.2) * 0.08;
      const core = clamp01(1.06 - rNorm * 0.62 + band);
      const discMask = 1 - smoothstep(0.86, 1.06, rNorm);
      const intensity = clamp01(core * discMask);
      const color = mixRgb(
        palette.sunCore,
        palette.sunCoral,
        clamp01(rNorm * 0.85 + Math.max(0, (ay - sunY) / sunR) * 0.35),
      );
      const glyph = pickAsciiGlyph(
        intensity,
        Math.sin(time * 2 + seed * 10) * 0.04,
      );
      if (glyph !== ' ') {
        return {
          layer: SCENE_LAYER_SUN,
          glyph,
          intensity,
          color,
          alpha: clamp01((palette.isDark ? 0.55 : 0.48) + intensity * 0.46),
          tileAlpha:
            intensity > 0.44 ? (palette.isDark ? 0.17 : 0.12) * intensity : 0,
        };
      }
    } else {
      // Soft radiating sunset corona specks around the sun
      const halo = Math.exp(-Math.pow((rNorm - 1.0) / 0.72, 2));
      const rayAngle = Math.atan2(ay - sunY, ax - sunX);
      const rayPulse =
        0.5 + 0.5 * Math.sin(rayAngle * 7 + time * 0.6 + seed * 4.0);
      const spark = halo * (0.48 + 0.52 * rayPulse);
      if (spark > 0.24 && (seed > 0.48 || spark > 0.44)) {
        const color = mixRgb(
          palette.sunCoral,
          palette.duskRose,
          clamp01((rNorm - 1.0) / 1.4),
        );
        const glyph = spark > 0.52 ? ':' : spark > 0.36 ? '.' : '·';
        return {
          layer: SCENE_LAYER_SKY_GLOW,
          glyph,
          intensity: spark,
          color,
          alpha: clamp01(spark * (palette.isDark ? 0.58 : 0.46)),
          tileAlpha: 0,
        };
      }
    }
  }

  // 5. Gliding High-Sky Seabirds (3 calm silhouetted ASCII birds drifting slowly across twilight)
  if (ay > 0.08 && ay < 0.36) {
    const birds = [
      {
        bx: ((ctx.aspect * 0.56 + time * 0.016) % (ctx.aspect + 0.2)) - 0.1,
        by: 0.155,
        phase: 0,
      },
      {
        bx: ((ctx.aspect * 0.62 + time * 0.013) % (ctx.aspect + 0.2)) - 0.1,
        by: 0.19,
        phase: 1.9,
      },
      {
        bx: ((ctx.aspect * 0.47 + time * 0.015) % (ctx.aspect + 0.2)) - 0.1,
        by: 0.125,
        phase: 3.4,
      },
    ];
    for (const b of birds) {
      const dx = ax - b.bx;
      const dy = ay - b.by;
      if (Math.abs(dx) < 0.026 && Math.abs(dy) < 0.014) {
        const wingFlap = Math.sin(time * 2.6 + b.phase);
        const wingCurve = Math.abs(dx) * (0.36 + wingFlap * 0.22);
        if (Math.abs(dy - (wingCurve - 0.004)) < 0.0075) {
          const glyph = Math.abs(dx) < 0.007 ? 'v' : wingFlap > 0 ? '^' : '~';
          return {
            layer: SCENE_LAYER_BIRD,
            glyph,
            intensity: 0.68,
            color: mixRgb(palette.ink, palette.duskViolet, 0.35),
            alpha: palette.isDark ? 0.72 : 0.58,
            tileAlpha: 0,
          };
        }
      }
    }
  }

  // 6. Slow-Drifting Sunset ASCII Clouds & Horizon Twilight Mist
  if (ay > 0.06 && ay < horizonY - 0.02) {
    const cloudDriftX = ax - time * 0.012;
    const band1 =
      Math.sin(cloudDriftX * 4.1 + 0.8) *
      Math.cos(cloudDriftX * 1.9 - ay * 9.5);
    const band2 = Math.sin(cloudDriftX * 7.2 - ay * 16.0 + 1.4);
    const altBand =
      Math.exp(-Math.pow((ay - 0.17) / 0.09, 2)) * 0.72 +
      Math.exp(-Math.pow((ay - 0.54) / 0.085, 2)) * 0.85;
    const cloudDensity = (band1 * 0.6 + band2 * 0.4) * altBand;

    if (cloudDensity > 0.34 && seed > 0.42) {
      const normC = clamp01((cloudDensity - 0.34) / 0.55);
      const nearSunset = clamp01(1 - Math.abs(ax - sunX) / (ctx.aspect * 0.75));
      const color = mixRgb(
        mixRgb(palette.duskViolet, palette.duskRose, nearSunset * 0.75),
        palette.sunCoral,
        nearSunset * clamp01(ay / horizonY),
      );
      const glyph =
        normC > 0.64 ? '~' : normC > 0.38 ? '-' : normC > 0.2 ? ':' : '.';
      return {
        layer: SCENE_LAYER_CLOUD,
        glyph,
        intensity: normC * 0.5,
        color,
        alpha: clamp01((0.12 + normC * 0.24) * (palette.isDark ? 1.15 : 0.92)),
        tileAlpha: 0,
      };
    }

    // Sparse ambient twilight stardust / interactive cursor wake in open sky
    if (interactiveBoost > 0.12 && seed > 0.56) {
      return {
        layer: SCENE_LAYER_SKY_GLOW,
        glyph: interactiveBoost > 0.26 ? ':' : '.',
        intensity: interactiveBoost,
        color: mixRgb(palette.accent, palette.sunCore, 0.5),
        alpha: clamp01(interactiveBoost * 0.72),
        tileAlpha: 0,
      };
    }
    if (ay < 0.34 && seed > 0.986) {
      const tw = 0.5 + 0.5 * Math.sin(time * 1.8 + seed * 47.2);
      if (tw > 0.55) {
        return {
          layer: SCENE_LAYER_SKY_GLOW,
          glyph: tw > 0.85 ? '*' : '.',
          intensity: tw * 0.45,
          color: mixRgb(palette.sunCore, palette.duskViolet, 0.45),
          alpha: clamp01((tw - 0.5) * (palette.isDark ? 0.9 : 0.45)),
          tileAlpha: 0,
        };
      }
    }
  }

  return {
    layer: SCENE_LAYER_NONE,
    glyph: ' ',
    intensity: 0,
    color: palette.ink,
    alpha: 0,
    tileAlpha: 0,
  };
}

export function readStoredAsciiScenePreset(): AsciiScenePreset {
  try {
    const raw = window.localStorage.getItem(ASCII_SCENE_STORAGE_KEY);
    if (raw === 'sunset-whale' || raw === 'book-horizon' || raw === 'minimal') {
      return raw;
    }
  } catch {
    // ignore storage access errors
  }
  return 'sunset-whale';
}

export function writeStoredAsciiScenePreset(preset: AsciiScenePreset): void {
  try {
    window.localStorage.setItem(ASCII_SCENE_STORAGE_KEY, preset);
  } catch {
    // ignore storage access errors
  }
}

export { ASCII_GLYPH_RAMP };
