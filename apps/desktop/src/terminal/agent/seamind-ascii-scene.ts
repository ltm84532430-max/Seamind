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
  pickAsciiGlyph,
} from './seamind-ascii-book-model';

export type AsciiScenePreset =
  | 'dither-rio-3d'
  | 'los-angeles-3d'
  | 'dither-etching'
  | 'sunset-whale'
  | 'book-horizon'
  | 'minimal';

export const ASCII_SCENE_STORAGE_KEY = 'seamind.agent.asciiScenePreset.v3';

export const ASCII_WORLD_LOOP_SECONDS = 12;
const LOOP_FREQUENCY = (2 * Math.PI) / ASCII_WORLD_LOOP_SECONDS;

function sceneFrequency(frequency: number, loop: boolean): number {
  return loop
    ? Math.max(1, Math.round(frequency / LOOP_FREQUENCY)) * LOOP_FREQUENCY
    : frequency;
}

export const ASCII_SCENE_OPTIONS: ReadonlyArray<{
  readonly id: AsciiScenePreset;
  readonly label: string;
  readonly hint: string;
}> = [
  {
    id: 'dither-rio-3d',
    label: '里约 3D',
    hint: '可缩放 3D 里约山海 · 大气晨昏光影与高精度 LOD 建模',
  },
  {
    id: 'los-angeles-3d',
    label: '洛杉矶 3D',
    hint: '雾港夜景 · 悬索桥、城市灯火与雨后街道',
  },
  {
    id: 'dither-etching',
    label: '点阵版画',
    hint: '高颗粒 1-bit 山海版画 · 满铺抖动',
  },
  { id: 'sunset-whale', label: '落日跃鲸', hint: '全屏落日 · 跃鲸 · 书海' },
  { id: 'book-horizon', label: '书海星光', hint: '翻开书本 · 落日海面' },
  { id: 'minimal', label: '静谧纯底', hint: '关闭动态背景' },
];

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface AsciiWorldPalette {
  readonly isDark: boolean;
  readonly background: RgbColor;
  readonly ink: RgbColor;
  readonly accent: RgbColor;
  readonly beamGlow: RgbColor;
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
  background: { r: 247, g: 248, b: 250 },
  ink: { r: 30, g: 45, b: 58 },
  accent: { r: 18, g: 122, b: 118 },
  beamGlow: { r: 18, g: 122, b: 118 },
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
  background: { r: 26, g: 25, b: 26 },
  ink: { r: 234, g: 232, b: 225 },
  accent: { r: 86, g: 214, b: 196 },
  beamGlow: { r: 86, g: 214, b: 196 },
  sunCore: { r: 255, g: 203, b: 133 },
  sunCoral: { r: 213, g: 105, b: 71 },
  duskRose: { r: 159, g: 86, b: 108 },
  duskViolet: { r: 98, g: 107, b: 160 },
  whaleBody: { r: 75, g: 148, b: 170 },
  whaleBelly: { r: 169, g: 199, b: 190 },
  oceanDeep: { r: 44, g: 99, b: 126 },
  oceanFoam: { r: 112, g: 188, b: 172 },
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
export const SCENE_LAYER_ISLAND = 9;
export const SCENE_LAYER_LIGHTHOUSE = 10;
export const SCENE_LAYER_BOAT = 11;
export const SCENE_LAYER_BEAM = 12;

export type SceneLayerId =
  | typeof SCENE_LAYER_NONE
  | typeof SCENE_LAYER_SKY_GLOW
  | typeof SCENE_LAYER_SUN
  | typeof SCENE_LAYER_CLOUD
  | typeof SCENE_LAYER_BIRD
  | typeof SCENE_LAYER_BOOK
  | typeof SCENE_LAYER_OCEAN
  | typeof SCENE_LAYER_WHALE
  | typeof SCENE_LAYER_SPRAY
  | typeof SCENE_LAYER_ISLAND
  | typeof SCENE_LAYER_LIGHTHOUSE
  | typeof SCENE_LAYER_BOAT
  | typeof SCENE_LAYER_BEAM;

export interface SceneCellSample {
  readonly layer: SceneLayerId;
  readonly glyph: string;
  readonly intensity: number;
  readonly color: RgbColor;
  readonly alpha: number;
  readonly tileAlpha: number;
  /** Lighthouse beam illumination strength in [0, 1] for glowing theme-synced characters */
  readonly glow?: number;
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
  readonly scale: number;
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

export interface LighthousePose {
  readonly islandX: number;
  readonly islandBaseY: number;
  readonly islandHalfW: number;
  readonly islandPeakH: number;
  readonly towerX: number;
  readonly towerBottomY: number;
  readonly towerTopY: number;
  readonly towerHalfWBottom: number;
  readonly towerHalfWTop: number;
  readonly lanternX: number;
  readonly lanternY: number;
  readonly lanternR: number;
  readonly scale: number;
  readonly beamAngle: number;
  readonly beamHalfAngleBase: number;
  readonly beamSpread: number;
  readonly beamRange: number;
  readonly pulse: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface FishermanBoatPose {
  readonly x: number;
  readonly waterY: number;
  readonly scale: number;
  readonly rockCos: number;
  readonly rockSin: number;
  readonly rodFlex: number;
  readonly bobberX: number;
  readonly bobberY: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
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
  readonly lighthouse: LighthousePose;
  readonly boat: FishermanBoatPose;
  readonly cols?: number;
  readonly rows?: number;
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
    const u = s / 0.14;
    return scale * 0.071 * Math.sqrt(u * (2 - u));
  }
  if (s < 0.38) {
    const u = (s - 0.14) / 0.24;
    return scale * (0.071 + 0.012 * Math.sin(u * Math.PI));
  }
  if (s < 0.82) {
    const u = (s - 0.38) / 0.44;
    return scale * (0.071 * (1 - u * 0.72) + 0.006 * Math.sin(u * Math.PI));
  }
  const u = (s - 0.82) / 0.18;
  return scale * (0.01988 * (1 - u * 0.43));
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
export function buildWhalePose(
  time: number,
  aspect: number,
  loop = false,
): WhalePose {
  const safeAspect = Math.max(0.28, aspect);
  const isPortrait = safeAspect < 0.95;
  // Scale 1:1 with true viewport width in narrow split panes so the whale never stretches or clips
  const scale = isPortrait
    ? Math.min(0.86, Math.max(0.36, safeAspect * 1.08))
    : Math.min(1.12, Math.max(0.76, safeAspect / 1.55));
  const spineSteps = 20;

  // Smooth rhythmic breach cycle: gracefully leaps & undulates behind the centered glass composer
  const breachOsc = Math.sin(time * sceneFrequency(0.45, loop));
  const tailBeat = Math.sin(time * sceneFrequency(1.45, loop));
  const driftX =
    Math.sin(time * sceneFrequency(0.25, loop)) *
    (isPortrait ? 0.025 : 0.048) *
    safeAspect;
  const cx = safeAspect * (isPortrait ? 0.5 : 0.49) + driftX;
  const cy = (isPortrait ? 0.495 : 0.43) - breachOsc * 0.026 * scale;
  const span = isPortrait
    ? Math.min(safeAspect * 0.84, 0.94 * scale)
    : Math.min(safeAspect * 0.66, 0.96 * scale);

  // Graceful breaching S/C cubic Bezier: head surging forward-right, back arching cleanly, tail lifting from sea
  const p0 = {
    x: cx + span * 0.36,
    y: cy - 0.164 * scale - breachOsc * 0.028 * scale,
  };
  const p1 = {
    x: cx + span * 0.14,
    y: cy - 0.195 * scale - breachOsc * 0.022 * scale,
  };
  const p2 = {
    x: cx - span * 0.18,
    y: cy - 0.125 * scale + breachOsc * 0.014 * scale,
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
      Math.sin(time * sceneFrequency(1.55, loop) - s * 4.2) *
      (0.008 + s * s * 0.024) *
      scale;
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
  const pecSwing =
    Math.sin(time * sceneFrequency(1.15, loop) + 0.4) * 0.02 * scale;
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
  const flukeFlare = (0.115 + tailBeat * 0.015) * scale;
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
    scale,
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

function resolveSceneAnchors(aspect: number, preset: AsciiScenePreset) {
  const safeAspect = Math.max(0.28, aspect);
  const isPortrait = safeAspect < 0.95;
  const horizonY = isPortrait ? 0.635 : 0.615;

  const sunX = isPortrait
    ? safeAspect * 0.74
    : preset === 'book-horizon'
      ? safeAspect * 0.72
      : safeAspect * 0.83;
  const sunY = isPortrait ? 0.14 : 0.22;
  const sunR = isPortrait
    ? Math.min(0.095, safeAspect * 0.155)
    : Math.min(0.108, safeAspect * 0.088);

  const bookCenterX =
    preset === 'book-horizon'
      ? safeAspect * 0.5
      : isPortrait
        ? safeAspect * 0.31
        : safeAspect * 0.21;
  const bookCenterY =
    preset === 'book-horizon'
      ? isPortrait
        ? 0.22
        : 0.23
      : isPortrait
        ? 0.195
        : 0.185;
  const bookScale =
    preset === 'book-horizon'
      ? isPortrait
        ? Math.min(0.36, safeAspect * 0.78)
        : Math.min(0.43, safeAspect * 0.29)
      : isPortrait
        ? Math.min(0.25, safeAspect * 0.52)
        : Math.min(0.3, safeAspect * 0.205);

  return {
    safeAspect,
    horizonY,
    sunX,
    sunY,
    sunR,
    bookCenterX,
    bookCenterY,
    bookScale,
  };
}

/**
 * Builds the coastal lake islet + tapered lighthouse tower + sweeping theme-synced
 * Fresnel beacon geometry in isotropic coordinates.
 */
export function buildLighthousePose(
  time: number,
  aspect: number,
  horizonY: number,
  loop = false,
): LighthousePose {
  const safeAspect = Math.max(0.28, aspect);
  const isPortrait = safeAspect < 0.95;
  const scale = isPortrait
    ? Math.min(0.84, Math.max(0.48, safeAspect * 1.15))
    : Math.min(1.06, Math.max(0.82, safeAspect / 1.65));

  const islandX = isPortrait ? safeAspect * 0.2 : safeAspect * 0.125;
  const islandBaseY = horizonY + 0.028 * scale;
  const islandHalfW = 0.112 * scale;
  const islandPeakH = 0.044 * scale;

  const towerX = islandX - 0.004 * scale;
  const towerBottomY = islandBaseY - 0.022 * scale;
  const towerHeight = 0.132 * scale;
  const towerTopY = towerBottomY - towerHeight;
  const towerHalfWBottom = 0.017 * scale;
  const towerHalfWTop = 0.0095 * scale;

  const lanternX = towerX;
  const lanternY = towerTopY - 0.009 * scale;
  const lanternR = 0.012 * scale;

  // Delicate, focused Fresnel optical beam: gently sweeps horizon, whale & lake without washing the ceiling
  const beamAngle = 0.04 + Math.sin(time * sceneFrequency(0.48, loop)) * 0.24;
  const beamHalfAngleBase = 0.022;
  const beamSpread = 0.052;
  const beamRange = isPortrait
    ? Math.max(0.42, safeAspect * 0.86)
    : Math.max(0.58, safeAspect * 0.45);
  const pulse = 0.9 + 0.1 * Math.sin(time * sceneFrequency(2.2, loop));

  return {
    islandX,
    islandBaseY,
    islandHalfW,
    islandPeakH,
    towerX,
    towerBottomY,
    towerTopY,
    towerHalfWBottom,
    towerHalfWTop,
    lanternX,
    lanternY,
    lanternR,
    scale,
    beamAngle,
    beamHalfAngleBase,
    beamSpread,
    beamRange,
    pulse,
    minX: islandX - islandHalfW - 0.03 * scale,
    maxX: islandX + islandHalfW + 0.03 * scale,
    minY: lanternY - 0.042 * scale,
    maxY: islandBaseY + 0.034 * scale,
  };
}

/**
 * Builds the gently bobbing lake skiff with seated bamboo-hat fisherman,
 * arching fishing rod, vertical line & rippling water bobber.
 */
export function buildFishermanBoatPose(
  time: number,
  aspect: number,
  horizonY: number,
  loop = false,
): FishermanBoatPose {
  const safeAspect = Math.max(0.28, aspect);
  const isPortrait = safeAspect < 0.95;
  const scale = isPortrait
    ? Math.min(0.115, Math.max(0.074, safeAspect * 0.185))
    : Math.min(0.155, Math.max(0.12, safeAspect * 0.088));

  const driftX =
    Math.sin(time * sceneFrequency(0.32, loop)) * 0.01 * (isPortrait ? 0.5 : 1);
  const x = (isPortrait ? safeAspect * 0.64 : safeAspect * 0.805) + driftX;
  const waterY =
    (isPortrait ? horizonY + 0.11 : horizonY + 0.095) +
    Math.sin(time * sceneFrequency(1.45, loop) + 0.7) * 0.004;
  const rockAngle = Math.sin(time * sceneFrequency(1.25, loop) + 0.4) * 0.045;
  const rockCos = Math.cos(rockAngle);
  const rockSin = Math.sin(rockAngle);
  const rodFlex = Math.sin(time * sceneFrequency(2.15, loop)) * 0.018;

  // Bobber sits calmly on the lake to the left of the bow below the arched rod tip
  const bobberX = x - 0.68 * scale;
  const bobberY =
    waterY +
    0.145 * scale +
    Math.sin(time * sceneFrequency(2.8, loop)) * 0.0025;

  return {
    x,
    waterY,
    scale,
    rockCos,
    rockSin,
    rodFlex,
    bobberX,
    bobberY,
    minX: x - 0.86 * scale,
    maxX: x + 0.68 * scale,
    minY: waterY - 0.58 * scale,
    maxY: waterY + 0.28 * scale,
  };
}

/**
 * Builds shared per-frame scene constants (sun, horizon, open book, whale,
 * lighthouse island + beam, and fisherman boat).
 */
export function buildSceneFrameContext(
  time: number,
  aspect: number,
  preset: AsciiScenePreset,
  palette: AsciiWorldPalette,
  loop = false,
): SceneFrameContext {
  const {
    safeAspect,
    horizonY,
    sunX,
    sunY,
    sunR,
    bookCenterX,
    bookCenterY,
    bookScale,
  } = resolveSceneAnchors(aspect, preset);
  if (loop)
    time =
      ((time % ASCII_WORLD_LOOP_SECONDS) + ASCII_WORLD_LOOP_SECONDS) %
      ASCII_WORLD_LOOP_SECONDS;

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
    whale:
      preset === 'sunset-whale' ? buildWhalePose(time, safeAspect, loop) : null,
    lighthouse: buildLighthousePose(time, safeAspect, horizonY, loop),
    boat: buildFishermanBoatPose(time, safeAspect, horizonY, loop),
  };
}

/**
 * Pre-bakes lightweight grid dimensions & book-cell bounds once per resize.
 * Fine-art Open Book rendering now samples an exact O(1) high-resolution ASCII
 * engraving sprite (`sampleOpenBookAt`) so resize & per-frame costs stay instant.
 */
export function buildPrebakedBookOverlay(
  cols: number,
  rows: number,
  aspect: number,
  preset: AsciiScenePreset,
): PrebakedBookOverlay {
  const safeCols = Math.max(8, Math.floor(cols));
  const safeRows = Math.max(6, Math.floor(rows));
  const { safeAspect, bookCenterX, bookCenterY, horizonY } =
    resolveSceneAnchors(aspect, preset);
  const count = safeCols * safeRows;
  const intensity = new Float32Array(count);
  const partId = new Uint8Array(count);
  const flowParam = new Float32Array(count);
  const bookX = new Float32Array(count);

  const sprite =
    safeCols >= 96 && safeRows >= 40
      ? OPEN_BOOK_LARGE_GLYPHS
      : OPEN_BOOK_COMPACT_GLYPHS;
  const spriteH = sprite.length;
  const spriteW = sprite[0].length;
  const halfW = Math.floor(spriteW / 2);
  const halfH = Math.floor(spriteH / 2);
  const rawCenterCol = Math.round((bookCenterX / safeAspect) * safeCols);
  const rawCenterRow = Math.round(bookCenterY * safeRows);
  const maxCenterRow = Math.max(
    halfH,
    Math.floor(horizonY * safeRows) - halfH - 2,
  );
  const centerCol = Math.max(
    halfW + 1,
    Math.min(safeCols - halfW - 2, rawCenterCol),
  );
  const centerRow = Math.max(halfH, Math.min(maxCenterRow, rawCenterRow));

  for (let sr = 0; sr < spriteH; sr += 1) {
    const r = centerRow - halfH + sr;
    if (r < 0 || r >= safeRows) continue;
    const rowGlyphs = sprite[sr];
    for (let sc = 0; sc < spriteW; sc += 1) {
      if (rowGlyphs[sc] === ' ') continue;
      const c = centerCol - halfW + sc;
      if (c < 0 || c >= safeCols) continue;
      const idx = r * safeCols + c;
      intensity[idx] = 0.85;
      partId[idx] = 1;
      flowParam[idx] = sc / Math.max(1, spriteW - 1);
      bookX[idx] = (sc / Math.max(1, spriteW - 1)) * 1024;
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

  // 2. Pectoral flipper (2-segment swept wing, scaled 1:1 with whale size)
  const wScale = whale.scale;
  const pecSeg1 = distToSegmentSq(
    ax,
    ay,
    whale.pecBase.x,
    whale.pecBase.y,
    whale.pecMid.x,
    whale.pecMid.y,
  );
  const pecR1 = 0.026 * wScale * (1 - pecSeg1.t * 0.28);
  const pecD1 = Math.sqrt(pecSeg1.distSq) / Math.max(0.004, pecR1);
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
  const pecR2 = 0.019 * wScale * (1 - pecSeg2.t * 0.72);
  const pecD2 = Math.sqrt(pecSeg2.distSq) / Math.max(0.0035, pecR2);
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
  const dorR = 0.018 * wScale * (1 - dorSeg.t * 0.72);
  const dorD = Math.sqrt(dorSeg.distSq) / Math.max(0.003, dorR);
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
    [whale.flukeCenter, whale.flukeLeftMid, 0.026 * wScale, 0.021 * wScale],
    [whale.flukeLeftMid, whale.flukeLeftTip, 0.021 * wScale, 0.005 * wScale],
    [whale.flukeCenter, whale.flukeRightMid, 0.026 * wScale, 0.021 * wScale],
    [whale.flukeRightMid, whale.flukeRightTip, 0.021 * wScale, 0.005 * wScale],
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

  // Subtle glowing eye point (scaled proportionally with whale size)
  const eyeDist = Math.hypot(ax - whale.eye.x, ay - whale.eye.y);
  const isEye = eyeDist < 0.011 * wScale;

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
  const sprayR = 0.17 * whale.scale;
  const near = Math.min(dTail, dChest);
  if (near > sprayR || ay > horizonY + 0.06 * whale.scale) return null;

  const falloff = 1 - near / Math.max(0.04, sprayR);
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

function wrapAnglePi(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Evaluates the sweeping lighthouse Fresnel beam illumination strength in [0, 1]
 * at isotropic coordinate `(ax, ay)`. Includes primary sweeping cone, dimmer
 * opposite Fresnel lobe, and radial lantern halo.
 */
export function evaluateLighthouseBeamAt(
  ax: number,
  ay: number,
  lh: LighthousePose,
): number {
  const dx = ax - lh.lanternX;
  const dy = ay - lh.lanternY;
  const dist = Math.hypot(dx, dy);

  const haloR = 0.056 * lh.scale;
  const halo = Math.exp(-Math.pow(dist / Math.max(0.01, haloR), 2)) * 0.88;
  if (dist < 0.006 * lh.scale) {
    return clamp01(halo * lh.pulse);
  }
  if (dist > lh.beamRange * 1.32) {
    return clamp01(halo * lh.pulse);
  }

  const angle = Math.atan2(dy, dx);
  const halfAngle = lh.beamHalfAngleBase + dist * lh.beamSpread;
  const distFade =
    Math.exp(-Math.pow(dist / Math.max(0.18, lh.beamRange), 1.65)) *
    smoothstep(0.005 * lh.scale, 0.022 * lh.scale, dist);

  const primaryDiff = Math.abs(wrapAnglePi(angle - lh.beamAngle));
  const primaryCone =
    Math.exp(-Math.pow(primaryDiff / halfAngle, 2) * 3.1) * distFade;

  const counterDiff = Math.abs(wrapAnglePi(angle - (lh.beamAngle + Math.PI)));
  const counterHalf = halfAngle * 0.75;
  const counterFade =
    Math.exp(-Math.pow(dist / Math.max(0.1, lh.beamRange * 0.3), 1.7)) *
    smoothstep(0.005 * lh.scale, 0.02 * lh.scale, dist);
  const counterCone =
    Math.exp(-Math.pow(counterDiff / counterHalf, 2) * 3.4) *
    counterFade *
    0.22;

  return clamp01((primaryCone + counterCone + halo) * lh.pulse);
}

/**
 * Illuminates any ASCII cell caught inside the refined lighthouse beam so its
 * character glows cleanly in alignment with the active theme accent (`palette.beamGlow`).
 */
function applyBeamIllumination(
  sample: SceneCellSample,
  beam: number,
  palette: AsciiWorldPalette,
): SceneCellSample {
  if (beam <= 0.05) return sample;

  const isLineArtLayer =
    sample.layer === SCENE_LAYER_LIGHTHOUSE ||
    sample.layer === SCENE_LAYER_BOAT ||
    sample.layer === SCENE_LAYER_BOOK ||
    sample.layer === SCENE_LAYER_ISLAND;

  const white: RgbColor = { r: 255, g: 255, b: 255 };
  const beamTint = mixRgb(
    palette.beamGlow,
    white,
    clamp01(beam * (palette.isDark ? 0.45 : 0.2)),
  );
  const blend = clamp01(
    beam * (sample.layer === SCENE_LAYER_LIGHTHOUSE ? 0.45 : 0.88),
  );
  let glyph = sample.glyph;
  if (!isLineArtLayer && beam > 0.5) {
    if (glyph === '·' || glyph === '.') glyph = ':';
    else if (glyph === ':' && beam > 0.72) glyph = '*';
  }

  return {
    ...sample,
    glyph,
    intensity: clamp01(sample.intensity + beam * 0.28),
    color: mixRgb(sample.color, beamTint, blend),
    alpha: clamp01(sample.alpha + beam * (palette.isDark ? 0.42 : 0.3)),
    tileAlpha: isLineArtLayer
      ? sample.tileAlpha
      : Math.max(
          sample.tileAlpha,
          beam > 0.32 ? beam * (palette.isDark ? 0.12 : 0.07) : 0,
        ),
    glow: clamp01(Math.max(sample.glow ?? 0, beam)),
  };
}

/**
 * Fine-art 45x21 literary open book engraving (`书海之书`): arched double-walled
 * fanned pages, delicate verse typography lines, arched hardcover binding, silk
 * bookmark tassel & ascending starlight constellation above the open spine.
 * Part codes: S=starlight sparks, P=parchment page arch, T=verse text lines, C=hardcover, M=spine/bookmark
 */
const OPEN_BOOK_LARGE_GLYPHS: readonly string[] = [
  '                      .                      ',
  '                 ·   .+.   ·                 ',
  '              .     . * .     .              ',
  '                ·   \\ | /   ·                ',
  '          .          :|:          .          ',
  '        _..---.._    :|:    _..---.._        ',
  "     .-'         '-. \\|/ .-'         '-.     ",
  "   .'   ~ --- ~     '-v-'     ~ --- ~   '.   ",
  '  /|  . --- - --- .   |   . --- - --- .  |\\  ',
  ' / |    ~ -- ---      |      --- -- ~    | \\ ',
  ' | | · ----  ---  .   |   .  ---  ---- · | | ',
  ' | |    -- ~ ----     |     ---- ~ --    | | ',
  ' | |  . --- -- ~      |      ~ -- --- .  | | ',
  ' | |    -----  --  ·  |  ·  --  -----    | | ',
  ' | |    ~ ---  --     |     --  --- ~    | | ',
  ' | |  _..---.._       |       _..---.._  | | ',
  " | \\-'         '-._   |   _.-'         '-/ | ",
  " |  `-._________.-'`-.v.-'`-._________.-'  | ",
  '  \\___________________V___________________/  ',
  "   `=================| |================='   ",
  '                     \\|/                     ',
];

const OPEN_BOOK_LARGE_PARTS: readonly string[] = [
  '                      S                      ',
  '                 S   SSS   S                 ',
  '              S     S S S     S              ',
  '                S   S S S   S                ',
  '          S          SSS          S          ',
  '        PPPPPPPPP    SSS    PPPPPPPPP        ',
  '     PPP         PPP SSS PPP         PPP     ',
  '   PP   TTTTTTT     PPMPP     TTTTTTT   PP   ',
  '  CP  TTTTTTTTTTTTT   M   TTTTTTTTTTTTT  PC  ',
  ' C P    TTTTTTTT      M      TTTTTTTT    P C ',
  ' C P TTTTTTTTTTTTTT   M   TTTTTTTTTTTTTT P C ',
  ' C P    TTTTTTTTT     M     TTTTTTTTT    P C ',
  ' C P  TTTTTTTTTT      M      TTTTTTTTTT  P C ',
  ' C P    TTTTTTTTTTTT  M  TTTTTTTTTTTT    P C ',
  ' C P    TTTTTTTTT     M     TTTTTTTTT    P C ',
  ' C P  PPPPPPPPP       M       PPPPPPPPP  P C ',
  ' C PPP         PPPP   M   PPPP         PPP C ',
  ' C  PPPPPPPPPPPPPPPPPPMPPPPPPPPPPPPPPPPPP  C ',
  '  CCCCCCCCCCCCCCCCCCCCMCCCCCCCCCCCCCCCCCCCC  ',
  '   CCCCCCCCCCCCCCCCCCMMMCCCCCCCCCCCCCCCCCC   ',
  '                     MMM                     ',
];

/**
 * Compact 31x15 symmetric open book engraving for narrow portrait split panes.
 */
const OPEN_BOOK_COMPACT_GLYPHS: readonly string[] = [
  '               .               ',
  '           ·  .+.  ·           ',
  '             \\ * /             ',
  '              :|:              ',
  '     _..--._  \\|/  _.--.._     ',
  "   .' ~ --  '. v .'  -- ~ '.   ",
  '  /|  --- -   .|.   - ---  |\\  ',
  '  ||  -- ~ -   |   - ~ --  ||  ',
  '  ||  ----  .  |  .  ----  ||  ',
  '  ||  ~ -- -   |   - -- ~  ||  ',
  '  ||  _..--._  |  _.--.._  ||  ',
  "  |\\-'       '-v-'       '-/|  ",
  '  \\____________V____________/  ',
  "   `==========| |=========='   ",
  '              \\|/              ',
];

const OPEN_BOOK_COMPACT_PARTS: readonly string[] = [
  '               S               ',
  '           S  SSS  S           ',
  '             S S S             ',
  '              SSS              ',
  '     PPPPPPP  SSS  PPPPPPP     ',
  '   PP TTTTT PP M PP TTTTT PP   ',
  '  CP  TTTTT   MMM   TTTTT  PC  ',
  '  CP  TTTTTT   M   TTTTTT  PC  ',
  '  CP  TTTTTTT  M  TTTTTTT  PC  ',
  '  CP  TTTTTT   M   TTTTTT  PC  ',
  '  CP  PPPPPPP  M  PPPPPPP  PC  ',
  '  CPPP       PPMPP       PPPC  ',
  '  CCCCCCCCCCCCCMCCCCCCCCCCCCC  ',
  '   CCCCCCCCCCCMMMCCCCCCCCCCC   ',
  '              MMM              ',
];

/**
 * Evaluates the fine-art high-resolution Open Book engraving (`书海之书`) in O(1)
 * with pure line-art ink strokes (zero blocky rectangular background tiles).
 */
function sampleOpenBookAt(
  col: number,
  row: number,
  gridCols: number,
  gridRows: number,
  aspect: number,
  bookCenterX: number,
  bookCenterY: number,
  horizonY: number,
  preset: AsciiScenePreset,
  time: number,
  seed: number,
  interactiveBoost: number,
  palette: AsciiWorldPalette,
): SceneCellSample | null {
  const useLarge = gridCols >= 96 && gridRows >= 40;
  const glyphs = useLarge ? OPEN_BOOK_LARGE_GLYPHS : OPEN_BOOK_COMPACT_GLYPHS;
  const parts = useLarge ? OPEN_BOOK_LARGE_PARTS : OPEN_BOOK_COMPACT_PARTS;
  const spriteH = glyphs.length;
  const spriteW = glyphs[0].length;
  const halfW = Math.floor(spriteW / 2);
  const halfH = Math.floor(spriteH / 2);

  const rawCenterCol = Math.round((bookCenterX / aspect) * gridCols);
  const rawCenterRow = Math.round(bookCenterY * gridRows);
  const maxCenterRow = Math.max(
    halfH,
    Math.floor(horizonY * gridRows) - halfH - 2,
  );
  const centerCol = Math.max(
    halfW + 1,
    Math.min(gridCols - halfW - 2, rawCenterCol),
  );
  const centerRow = Math.max(halfH, Math.min(maxCenterRow, rawCenterRow));

  const sr = row - (centerRow - halfH);
  const sc = col - (centerCol - halfW);
  if (sr < 0 || sr >= spriteH || sc < 0 || sc >= spriteW) {
    return null;
  }

  const ch = glyphs[sr][sc];
  if (ch === ' ') return null;
  const part = parts[sr][sc];
  const u = sc / Math.max(1, spriteW - 1);
  const sunKiss = clamp01((u - 0.35) / 0.65);
  const isFocalPreset = preset === 'book-horizon';

  if (part === 'S') {
    const isCoreStar = ch === '*' || ch === '+';
    const twinkle =
      0.55 + 0.45 * Math.sin(time * (isCoreStar ? 2.6 : 1.9) + seed * 17.4);
    const starColor = isCoreStar
      ? mixRgb(palette.sunCore, palette.sunCoral, 0.25)
      : mixRgb(palette.beamGlow, palette.sunCore, 0.55);
    return {
      layer: SCENE_LAYER_BOOK,
      glyph: ch,
      intensity: clamp01((isCoreStar ? 0.96 : 0.72) * twinkle),
      color: mixRgb(starColor, palette.sunCore, interactiveBoost * 0.5),
      alpha: clamp01(
        (isCoreStar ? 0.92 : 0.58) * (0.68 + 0.32 * twinkle) +
          interactiveBoost * 0.28,
      ),
      tileAlpha: 0,
      glow: isCoreStar ? 0.42 * twinkle : 0,
    };
  }

  if (part === 'T') {
    // Gentle left-to-right reading-light wave sweeping across the printed verse lines
    const readWave =
      0.5 + 0.5 * Math.sin(time * 1.35 - u * 4.6 - sr * 0.45 + seed * 1.6);
    const inkColor = mixRgb(
      palette.ink,
      palette.sunCore,
      sunKiss * 0.28 + readWave * 0.24 + interactiveBoost * 0.45,
    );
    return {
      layer: SCENE_LAYER_BOOK,
      glyph: ch,
      intensity: 0.45 + readWave * 0.28,
      color: inkColor,
      alpha: clamp01(
        (isFocalPreset ? 0.46 : 0.36) +
          readWave * 0.22 +
          interactiveBoost * 0.32,
      ),
      tileAlpha: 0,
    };
  }

  if (part === 'M') {
    // Central binding spine & hanging silk bookmark ribbon
    const ribbonColor = mixRgb(
      palette.sunCoral,
      palette.accent,
      sr > spriteH - 4 ? 0.28 : 0.55,
    );
    return {
      layer: SCENE_LAYER_BOOK,
      glyph: ch,
      intensity: 0.84,
      color: mixRgb(ribbonColor, palette.sunCore, interactiveBoost * 0.45),
      alpha: clamp01((isFocalPreset ? 0.84 : 0.74) + interactiveBoost * 0.22),
      tileAlpha: 0,
    };
  }

  if (part === 'C') {
    // Hardcover binding & stacked page edges
    const coverBase = palette.isDark
      ? mixRgb(palette.ink, palette.duskRose, 0.36)
      : mixRgb(palette.ink, palette.oceanDeep, 0.32);
    const coverColor = mixRgb(
      coverBase,
      palette.sunCoral,
      sunKiss * (palette.isDark ? 0.44 : 0.32) + interactiveBoost * 0.35,
    );
    return {
      layer: SCENE_LAYER_BOOK,
      glyph: ch,
      intensity: 0.82,
      color: coverColor,
      alpha: clamp01((isFocalPreset ? 0.86 : 0.74) + interactiveBoost * 0.24),
      tileAlpha: 0,
    };
  }

  // Delicate arched parchment page curves (`P`)
  const pageColor = mixRgb(
    palette.ink,
    mixRgb(palette.sunCore, palette.sunCoral, 0.38),
    sunKiss * (palette.isDark ? 0.42 : 0.3) + interactiveBoost * 0.4,
  );
  return {
    layer: SCENE_LAYER_BOOK,
    glyph: ch,
    intensity: 0.88,
    color: pageColor,
    alpha: clamp01((isFocalPreset ? 0.9 : 0.8) + interactiveBoost * 0.2),
    tileAlpha: 0,
  };
}

/**
 * Etched 21x22 maritime lighthouse & sculpted organic rocky coastal outcrop.
 * Pure fine-art line-art strokes (zero blocky rectangular tiles) with cupola finial,
 * two-row blazing glass lantern room, iron gallery deck, striped cylindrical shaft,
 * stairwell watch windows, arched keeper's doorway, craggy headland & coastal surf.
 * Part codes: R=cupola, L=lantern glass/lens, B=gallery/plinth, W=whitewash stone,
 *             S=coastal stripe, *=watch window, D=arched doorway, I=rocky islet, F=surf foam
 */
const LIGHTHOUSE_SPRITE_GLYPHS: readonly string[] = [
  '          |          ',
  '         /^\\         ',
  '       _/===\\_       ',
  '      |  :*:  |      ',
  '      | *(@)* |      ',
  '     [=========]     ',
  '      \\_______/      ',
  '       |:::::|       ',
  '       |/////|       ',
  '      /|::*::|\\      ',
  '      |:::::::|      ',
  '      |///////|      ',
  '     /|:::::::|\\     ',
  '     |::: * :::|     ',
  '     |/////////|     ',
  '    /|::::_::::|\\    ',
  '    |::::| |::::|    ',
  '   _/====|_|====\\_   ',
  '  /..:::/^^^\\:::..\\  ',
  ' /::..//:::.::\\\\..:\\ ',
  '/..::/..:::::..\\::..\\',
  ' ~ - ~~ - - ~~ - ~ ~ ',
];

const LIGHTHOUSE_SPRITE_PARTS: readonly string[] = [
  '          R          ',
  '         RRR         ',
  '       RRRRRRR       ',
  '      LLLLLLLLL      ',
  '      LLLLLLLLL      ',
  '     BBBBBBBBBBB     ',
  '      BBBBBBBBB      ',
  '       WWWWWWW       ',
  '       WSSSSSW       ',
  '      WWWW*WWWW      ',
  '      WWWWWWWWW      ',
  '      WSSSSSSSW      ',
  '     WWWWWWWWWWW     ',
  '     WWWWW*WWWWW     ',
  '     WSSSSSSSSSW     ',
  '    WWWWWWBWWWWWW    ',
  '    WWWWWDWDWWWWW    ',
  '   BBBBBBDBDBBBBBB   ',
  '  IIIIIIIIIIIIIIIII  ',
  ' IIIIIIIIIIIIIIIIIII ',
  'IIIIIIIIIIIIIIIIIIIII',
  ' F F FF F F FF F F F ',
];

const LIGHTHOUSE_LANTERN_ROW = 4;
const LIGHTHOUSE_CENTER_COL = 10;

/**
 * Poetic 39x14 left-facing wooden sampan (`右岸孤舟蓑笠翁`) floating calmly on
 * the right-hand twilight lake: upturned bow & stern, hanging warm paper lantern,
 * seated bamboo-hat angler in layered straw rain-cape, graceful leftward-arching
 * bamboo fishing rod, animated vertical silk line & rippling water bobber.
 * The passenger is painted separately. R=bamboo rod, L=silk line,
 *             O=bobber, P=lantern crook, G=glowing stern lantern & shimmer, B=hull, W=wake
 */
const FISHERMAN_SPRITE_BASE: readonly string[] = [
  '                                       ',
  "  .-''-.                               ",
  " |      '.                             ",
  " |        '.                      .-.  ",
  " |          '.                    | '. ",
  " |            '.                  |(*) ",
  " |              '._               |    ",
  " |                 '              |    ",
  ' |      _.-----------\\________\\___|_.  ',
  " |      `\\=======================/''   ",
  ' |        \\_____________________/      ',
  "(o)        `~~~~~~~~~~~~~~~~~~~'    ·  ",
  '~ ~          ~   -   ~   -   ~      ~  ',
  '  ·            ·   ~   ·   ~           ',
];

const FISHERMAN_SPRITE_PARTS: readonly string[] = [
  '                                       ',
  '  RRRRRR                               ',
  ' L      RR                             ',
  ' L        RR                      PPP  ',
  ' L          RR                    PPPP ',
  ' L            RR                  PGGG ',
  ' L              RRR               P    ',
  ' L                 R              P    ',
  ' L      BBBBBBBBBBBBBBBBBBBBBBBBBBBBB  ',
  ' L      BBBBBBBBBBBBBBBBBBBBBBBBBBBB   ',
  ' L        BBBBBBBBBBBBBBBBBBBBBBB      ',
  'OOO        WWWWWWWWWWWWWWWWWWWWW    G  ',
  'W W          W   W   W   W   W      G  ',
  '  W            W   W   W   W           ',
];

const FISHERMAN_ANCHOR_COL = 21;
const FISHERMAN_ANCHOR_ROW = 9;

export const ASCII_WORLD_LINE_ART = {
  book: { glyphs: OPEN_BOOK_LARGE_GLYPHS, parts: OPEN_BOOK_LARGE_PARTS },
  compactBook: {
    glyphs: OPEN_BOOK_COMPACT_GLYPHS,
    parts: OPEN_BOOK_COMPACT_PARTS,
  },
  boat: {
    glyphs: FISHERMAN_SPRITE_BASE,
    parts: FISHERMAN_SPRITE_PARTS,
    anchorCol: FISHERMAN_ANCHOR_COL,
    anchorRow: FISHERMAN_ANCHOR_ROW,
  },
} as const;

/**
 * Evaluates the etched architectural lighthouse tower + organic rocky coastal islet.
 * Uses pure fine-art ASCII linework (zero chunky halftone tile boxes behind strokes).
 */
function sampleLighthouseIslandAt(
  ax: number,
  ay: number,
  col: number,
  row: number,
  gridCols: number,
  gridRows: number,
  aspect: number,
  lh: LighthousePose,
  time: number,
  seed: number,
  palette: AsciiWorldPalette,
): SceneCellSample | null {
  const white: RgbColor = { r: 255, g: 255, b: 255 };

  // 1. Etched Architectural Lighthouse & Sculpted Coastal Outcrop Sprite
  const lanternCol = Math.round((lh.lanternX / aspect) * gridCols);
  const lanternRow = Math.round(lh.lanternY * gridRows);
  const sr = row - (lanternRow - LIGHTHOUSE_LANTERN_ROW);
  const sc = col - (lanternCol - LIGHTHOUSE_CENTER_COL);

  if (
    sr >= 0 &&
    sr < LIGHTHOUSE_SPRITE_GLYPHS.length &&
    sc >= 0 &&
    sc < LIGHTHOUSE_SPRITE_GLYPHS[0].length
  ) {
    let ch = LIGHTHOUSE_SPRITE_GLYPHS[sr][sc];
    if (ch !== ' ') {
      const part = LIGHTHOUSE_SPRITE_PARTS[sr][sc];
      const sunSide = clamp01((sc - 5) / 11);

      if (part === 'L') {
        const isCore = ch === '@' || ch === '*';
        return {
          layer: SCENE_LAYER_LIGHTHOUSE,
          glyph: ch,
          intensity: 1,
          color: mixRgb(palette.beamGlow, white, isCore ? 0.78 : 0.38),
          alpha: isCore ? 1 : 0.92,
          tileAlpha: 0,
          glow: isCore ? 0.95 * lh.pulse : 0.55 * lh.pulse,
        };
      }
      if (part === '*') {
        return {
          layer: SCENE_LAYER_LIGHTHOUSE,
          glyph: '*',
          intensity: 0.94,
          color: mixRgb(palette.sunCore, palette.beamGlow, 0.35),
          alpha: 0.96,
          tileAlpha: 0,
          glow: 0.52,
        };
      }
      if (part === 'R' || part === 'B') {
        return {
          layer: SCENE_LAYER_LIGHTHOUSE,
          glyph: ch,
          intensity: 0.86,
          color: mixRgb(palette.ink, palette.beamGlow, 0.34 + sunSide * 0.16),
          alpha: 0.92,
          tileAlpha: 0,
        };
      }
      if (part === 'D') {
        return {
          layer: SCENE_LAYER_LIGHTHOUSE,
          glyph: ch,
          intensity: 0.72,
          color: mixRgb(palette.oceanDeep, palette.sunCoral, 0.25),
          alpha: 0.84,
          tileAlpha: 0,
        };
      }
      if (part === 'I') {
        const rockBase = palette.isDark
          ? mixRgb(palette.oceanDeep, palette.ink, 0.34)
          : mixRgb(palette.ink, palette.oceanDeep, 0.32);
        const color = mixRgb(
          rockBase,
          mixRgb(palette.sunCoral, palette.beamGlow, 0.38),
          sunSide * 0.45,
        );
        return {
          layer: SCENE_LAYER_ISLAND,
          glyph: ch,
          intensity: 0.78,
          color,
          alpha: palette.isDark ? 0.86 : 0.8,
          tileAlpha: 0,
        };
      }
      if (part === 'F') {
        const surfTick = Math.floor(time * 2.2);
        ch = (sc + surfTick) % 4 === 0 ? '-' : ch === '~' ? '~' : '·';
        return {
          layer: SCENE_LAYER_ISLAND,
          glyph: ch,
          intensity: 0.52,
          color: mixRgb(palette.oceanFoam, palette.beamGlow, 0.38),
          alpha: palette.isDark ? 0.62 : 0.5,
          tileAlpha: 0,
        };
      }

      // Cylindrical stone masonry: sunlit right rim, etched coastal stripe bands
      const isStripe = part === 'S';
      const neckGlow = sr <= 8 ? (9 - sr) / 5 : 0;
      let color = isStripe
        ? mixRgb(palette.sunCoral, palette.beamGlow, 0.42)
        : mixRgb(palette.ink, palette.sunCore, sunSide * 0.28);
      if (neckGlow > 0) {
        color = mixRgb(color, palette.beamGlow, clamp01(neckGlow) * 0.32);
      }
      return {
        layer: SCENE_LAYER_LIGHTHOUSE,
        glyph: ch,
        intensity: isStripe ? 0.72 : 0.86,
        color,
        alpha: (palette.isDark ? 0.9 : 0.84) * (isStripe ? 0.85 : 1),
        tileAlpha: 0,
        glow: neckGlow > 0.3 ? neckGlow * 0.28 : 0,
      };
    }
  }

  // 2. Soft Organic Coastal Shoulder Boulders & Subtle Water Reflection around Islet Base
  const s = lh.scale;
  const isletBottomRow =
    lanternRow - LIGHTHOUSE_LANTERN_ROW + LIGHTHOUSE_SPRITE_GLYPHS.length - 1;
  const isletBaseY = (isletBottomRow + 0.5) / gridRows;
  if (
    ax < lh.islandX - lh.islandHalfW * 1.35 ||
    ax > lh.islandX + lh.islandHalfW * 1.35 ||
    ay < isletBaseY - 0.045 * s ||
    ay > isletBaseY + 0.04 * s
  ) {
    return null;
  }

  const dxIsland = (ax - lh.islandX) / Math.max(0.01, lh.islandHalfW * 1.18);
  const absU = Math.abs(dxIsland);

  // Tapered rocky coastal wings sloping gently into the lake on both sides of the outcrop
  if (absU <= 1.0 && ay <= isletBaseY - 0.002) {
    const slope = Math.pow(Math.max(0, 1 - absU), 1.45);
    const wingTopY = isletBaseY - 0.032 * s * slope;
    if (ay >= wingTopY) {
      const sunFacing = clamp01((dxIsland + 0.5) * 0.55);
      const isTopEdge = ay - wingTopY < 1.1 / gridRows;
      const glyph = isTopEdge
        ? dxIsland < 0
          ? '/'
          : '\\'
        : seed > 0.55
          ? ':'
          : '.';
      const rockBase = palette.isDark
        ? mixRgb(palette.oceanDeep, palette.ink, 0.3)
        : mixRgb(palette.ink, palette.oceanDeep, 0.34);
      return {
        layer: SCENE_LAYER_ISLAND,
        glyph,
        intensity: 0.62,
        color: mixRgb(rockBase, palette.sunCoral, sunFacing * 0.35),
        alpha: palette.isDark ? 0.72 : 0.66,
        tileAlpha: 0,
      };
    }
  }

  // Shimmering dark water reflection & delicate coastal ripples right below the islet
  if (ay > isletBaseY && ay <= isletBaseY + 0.036 * s) {
    const refDepth = (ay - isletBaseY) / Math.max(0.006, 0.036 * s);
    const waveShift = Math.sin(time * 2.0 + ay * 170 + seed * 6) * 0.08;
    if (Math.abs(dxIsland + waveShift) < 0.96 - refDepth * 0.35) {
      const isFoam = refDepth < 0.32;
      return {
        layer: SCENE_LAYER_ISLAND,
        glyph: isFoam ? (seed > 0.5 ? '~' : '-') : seed > 0.55 ? ':' : '·',
        intensity: isFoam ? 0.5 : 0.28,
        color: isFoam
          ? mixRgb(palette.oceanFoam, palette.beamGlow, 0.34)
          : palette.oceanDeep,
        alpha: clamp01((isFoam ? 0.56 : 0.32) * (1 - refDepth * 0.65)),
        tileAlpha: 0,
      };
    }
  }

  return null;
}

/**
 * Evaluates the poetic left-facing wooden sampan + warm stern lantern + bamboo-hat
 * angler + arching fishing rod + swaying line + bobbing float on the right lake.
 * Pure ink-wash ASCII linework (zero chunky tile boxes behind characters).
 */
export function getBoatGridOrigin(
  boat: FishermanBoatPose,
  aspect: number,
  gridCols: number,
  gridRows: number,
) {
  const spriteW = FISHERMAN_SPRITE_BASE[0].length;
  const rawAnchorCol = Math.round((boat.x / aspect) * gridCols);
  const rightMargin = spriteW - FISHERMAN_ANCHOR_COL + 1;
  const anchorCol =
    gridCols >= spriteW + 4
      ? Math.max(
          FISHERMAN_ANCHOR_COL + 1,
          Math.min(gridCols - rightMargin, rawAnchorCol),
        )
      : rawAnchorCol;
  const anchorRow = Math.round(boat.waterY * gridRows);
  return {
    col: anchorCol - FISHERMAN_ANCHOR_COL,
    row: anchorRow - FISHERMAN_ANCHOR_ROW,
  };
}

function sampleFishermanBoatAt(
  col: number,
  row: number,
  gridCols: number,
  gridRows: number,
  aspect: number,
  boat: FishermanBoatPose,
  time: number,
  seed: number,
  palette: AsciiWorldPalette,
): SceneCellSample | null {
  const origin = getBoatGridOrigin(boat, aspect, gridCols, gridRows);
  const sr = row - origin.row;
  const sc = col - origin.col;
  const spriteH = FISHERMAN_SPRITE_BASE.length;
  const spriteW = FISHERMAN_SPRITE_BASE[0].length;
  if (sr < 0 || sr >= spriteH || sc < 0 || sc >= spriteW) {
    return null;
  }

  let ch = FISHERMAN_SPRITE_BASE[sr][sc];
  const part = FISHERMAN_SPRITE_PARTS[sr][sc];
  if (ch === ' ') return null;

  // Gentle living motion: swaying silk line, pulsing stern lantern, rippling bobber & wake
  const waveTick = Math.floor(time * 2.5);
  if (part === 'L') {
    ch = (sr + waveTick) % 3 === 0 ? ':' : '|';
  } else if (part === 'W') {
    if (sr >= 12 && sc <= 3) {
      const rPhase = (waveTick + sc) % 3;
      ch = rPhase === 0 ? '~' : rPhase === 1 ? '-' : '·';
    } else if (sr === 11 && ch === '~') {
      ch = (sc + waveTick) % 4 === 0 ? '-' : '~';
    }
  } else if (part === 'O') {
    if (ch === '(' || ch === ')') {
      ch = Math.sin(time * 2.8) > 0.2 ? ch : '·';
    }
  }

  const woodWarm = palette.isDark
    ? mixRgb(palette.sunCoral, palette.ink, 0.42)
    : mixRgb(palette.ink, palette.sunCoral, 0.34);
  const woodDeep = palette.isDark
    ? mixRgb(palette.oceanDeep, palette.sunCoral, 0.34)
    : mixRgb(palette.ink, palette.oceanDeep, 0.28);
  if (part === 'R') {
    return {
      layer: SCENE_LAYER_BOAT,
      glyph: ch,
      intensity: 0.84,
      color: mixRgb(palette.sunCore, palette.ink, 0.28),
      alpha: 0.92,
      tileAlpha: 0,
    };
  }
  if (part === 'L') {
    return {
      layer: SCENE_LAYER_BOAT,
      glyph: ch,
      intensity: 0.46,
      color: mixRgb(palette.ink, palette.beamGlow, 0.42),
      alpha: palette.isDark ? 0.54 : 0.46,
      tileAlpha: 0,
    };
  }
  if (part === 'P') {
    return {
      layer: SCENE_LAYER_BOAT,
      glyph: ch,
      intensity: 0.8,
      color: woodWarm,
      alpha: 0.9,
      tileAlpha: 0,
    };
  }
  if (part === 'G') {
    // Warm hanging paper lantern on the stern & golden shimmer on the lake beneath it
    const lanternPulse = 0.82 + 0.18 * Math.sin(time * 3.2);
    const isWaterGlow = sr >= 11;
    const isCore = ch === '*';
    return {
      layer: SCENE_LAYER_BOAT,
      glyph: ch,
      intensity: isWaterGlow ? 0.65 * lanternPulse : 0.98 * lanternPulse,
      color: isCore
        ? palette.sunCore
        : mixRgb(palette.sunCore, palette.sunCoral, isWaterGlow ? 0.45 : 0.3),
      alpha: isWaterGlow ? 0.72 * lanternPulse : 0.98,
      tileAlpha: 0,
      glow: isCore ? 0.55 * lanternPulse : isWaterGlow ? 0.2 : 0.3,
    };
  }
  if (part === 'O') {
    const isCore = ch === 'o';
    return {
      layer: SCENE_LAYER_BOAT,
      glyph: ch,
      intensity: isCore ? 0.94 : 0.56,
      color: isCore
        ? mixRgb(palette.sunCoral, palette.beamGlow, 0.36)
        : mixRgb(palette.oceanFoam, palette.beamGlow, 0.5),
      alpha: isCore ? 0.96 : 0.68,
      tileAlpha: 0,
      glow: isCore ? 0.4 : 0,
    };
  }
  if (part === 'B') {
    const isGunwale = sr === 8;
    const isMidPlank = sr === 9;
    return {
      layer: SCENE_LAYER_BOAT,
      glyph: ch,
      intensity: isGunwale ? 0.94 : isMidPlank ? 0.86 : 0.78,
      color: isGunwale
        ? woodWarm
        : isMidPlank
          ? mixRgb(woodWarm, woodDeep, 0.42)
          : woodDeep,
      alpha: 0.96,
      tileAlpha: 0,
    };
  }
  // Wake ripples & gentle hull reflection
  return {
    layer: SCENE_LAYER_BOAT,
    glyph: ch,
    intensity: sr === 11 ? 0.52 : 0.34,
    color:
      sr === 11 || sc <= 3
        ? mixRgb(palette.oceanFoam, palette.beamGlow, 0.32)
        : palette.oceanDeep,
    alpha: sr === 11 ? 0.62 : 0.42 * (0.75 + seed * 0.25),
    tileAlpha: 0,
  };
}

/**
 * Evaluates raw scene geometry before applying the sweeping lighthouse beam illumination.
 */
function sampleSceneGeometry(
  ax: number,
  ay: number,
  col: number,
  row: number,
  ctx: SceneFrameContext,
  interactiveBoost: number,
  beam: number,
): SceneCellSample {
  const {
    time,
    aspect,
    palette,
    horizonY,
    sunX,
    sunY,
    sunR,
    whale,
    lighthouse,
    boat,
    preset,
  } = ctx;
  const seed = hashCell2D(col, row);
  const gridCols = ctx.cols ?? ctx.prebakedBook?.cols ?? 160;
  const gridRows = ctx.rows ?? ctx.prebakedBook?.rows ?? 72;

  // 0a. Foreground Lake Skiff with Seated Bamboo-Hat Fisherman & Fishing Rod
  const boatSample = sampleFishermanBoatAt(
    col,
    row,
    gridCols,
    gridRows,
    aspect,
    boat,
    time,
    seed,
    palette,
  );
  if (boatSample) {
    return boatSample;
  }

  // 0b. Lake Island + Crisp Architectural Lighthouse Tower & Blazing Lantern
  const lighthouseSample = sampleLighthouseIslandAt(
    ax,
    ay,
    col,
    row,
    gridCols,
    gridRows,
    aspect,
    lighthouse,
    time,
    seed,
    palette,
  );
  if (lighthouseSample) {
    return lighthouseSample;
  }

  // 1. Leaping ASCII Whale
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

  // 2. Fine-Art Literary Open Book (`书海之书`) in O(1) with pure linework strokes
  const bookSample = sampleOpenBookAt(
    col,
    row,
    gridCols,
    gridRows,
    aspect,
    ctx.bookCenterX,
    ctx.bookCenterY,
    horizonY,
    preset,
    time,
    seed,
    interactiveBoost,
    palette,
  );
  if (bookSample) {
    return bookSample;
  }

  // 3. Rolling 3-Layer Parallax Ocean Waves & Glittering Sunset Reflection Path
  const waveFreqX = 1 / Math.max(0.45, Math.min(1, ctx.aspect));
  const surfaceY = evaluateHorizonWaveY(ax * waveFreqX, time, horizonY);
  if (ay >= surfaceY) {
    const depth = clamp01((ay - surfaceY) / Math.max(0.08, 1 - surfaceY));
    // Perspective wave frequency compresses near horizon, expands in foreground
    const persp = 1 / (0.24 + depth * 1.15);
    const wave1 = Math.sin(
      ax * waveFreqX * 8.5 * (0.65 + depth * 0.45) - time * 1.15 + depth * 12,
    );
    const wave2 = Math.sin(ax * waveFreqX * 15.2 + time * 0.78 - depth * 18);
    const wave3 = Math.sin(
      (ay - surfaceY) * 58 * persp * 0.45 - time * 1.9 + ax * waveFreqX * 4.2,
    );
    const crest = wave1 * 0.42 + wave2 * 0.24 + wave3 * 0.34;

    // Horizon crisp dividing shimmer line right at the waterline
    const atHorizonLine = ay - surfaceY < 0.015;

    // Sunset reflection path shimmering straight down below sunX (scaled to pane width)
    const sunColHalfWidth =
      (0.068 + depth * 0.34) * Math.min(1, ctx.aspect * 0.95);
    const sunDx = Math.abs(ax - sunX) / sunColHalfWidth;
    const sunPath = Math.exp(-sunDx * sunDx * 1.85);
    const glitter =
      sunPath *
      clamp01(0.5 + 0.5 * Math.sin(ax * 38 + time * 3.1 + seed * 14.5)) *
      (0.55 + 0.45 * clamp01(crest + 0.5));

    // Theme-aligned lighthouse beam reflection shimmer across the lake surface
    const beamShimmer =
      beam > 0.06
        ? beam *
          (0.6 + 0.4 * Math.sin(ax * 42 - time * 2.8 + seed * 11.4)) *
          (0.55 + 0.45 * clamp01(crest + 0.5))
        : 0;

    const combined =
      (atHorizonLine ? 0.52 : 0) +
      clamp01((crest + 0.32) * (0.42 + depth * 0.42)) +
      glitter * 0.62 +
      beamShimmer * 0.55 +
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

  // Delicate sparse luminous motes revealed inside the refined lighthouse pencil beam
  // (no heavy blocky tiles in open air — keeps sky crisp & lets real objects shine!)
  if (beam > 0.16) {
    const dustWave =
      0.5 + 0.5 * Math.sin(ax * 42 - time * 1.8 + ay * 34 + seed * 19.3);
    const keepCell =
      beam > 0.58
        ? seed > 0.52
        : beam > 0.34
          ? seed > 0.68 && dustWave > 0.42
          : seed > 0.8 && dustWave > 0.55;
    if (keepCell) {
      const white: RgbColor = { r: 255, g: 255, b: 255 };
      const glyph = beam > 0.68 ? ':' : beam > 0.38 ? '.' : '·';
      const color = mixRgb(
        palette.beamGlow,
        white,
        clamp01(beam * (palette.isDark ? 0.45 : 0.2)),
      );
      return {
        layer: SCENE_LAYER_BEAM,
        glyph,
        intensity: clamp01(beam * 0.72),
        color,
        alpha: clamp01(beam * (palette.isDark ? 0.68 : 0.48)),
        tileAlpha: 0,
        glow: beam * 0.78,
      };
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

/**
 * Evaluates the complete Seamind ASCII world (sky, sun, birds, clouds, open book,
 * breaching whale, island lighthouse + theme-aligned sweeping beam, bobbing fisherman
 * boat, and rolling sunset ocean) for a single monospace grid cell.
 */
export function sampleAsciiWorldCell(
  ax: number,
  ay: number,
  col: number,
  row: number,
  ctx: SceneFrameContext,
  interactiveBoost = 0,
): SceneCellSample {
  const beam = evaluateLighthouseBeamAt(ax, ay, ctx.lighthouse);
  const base = sampleSceneGeometry(
    ax,
    ay,
    col,
    row,
    ctx,
    interactiveBoost,
    beam,
  );
  if (
    base.layer === SCENE_LAYER_NONE ||
    base.layer === SCENE_LAYER_BEAM ||
    base.glyph === ' '
  ) {
    return base;
  }
  return applyBeamIllumination(base, beam, ctx.palette);
}

export function readStoredAsciiScenePreset(): AsciiScenePreset {
  try {
    const raw = window.localStorage.getItem(ASCII_SCENE_STORAGE_KEY);
    if (
      raw === 'dither-rio-3d' ||
      raw === 'los-angeles-3d' ||
      raw === 'dither-etching' ||
      raw === 'sunset-whale' ||
      raw === 'book-horizon' ||
      raw === 'minimal'
    ) {
      return raw;
    }
  } catch {
    // ignore storage access errors
  }
  return 'dither-rio-3d';
}

export function writeStoredAsciiScenePreset(preset: AsciiScenePreset): void {
  try {
    window.localStorage.setItem(ASCII_SCENE_STORAGE_KEY, preset);
  } catch {
    // ignore storage access errors
  }
}

export { ASCII_GLYPH_RAMP };
