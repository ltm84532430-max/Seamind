/**
 * Shared WebGL2 Instanced 2D Graph & Vector Engine
 *
 * Accelerates large-scale 2D graph canvases (VaultGraphCanvas, PrereqGalaxyCanvas)
 * by offloading procedural dot-grids, concentric orbits, straight & quadratic Bézier
 * edges (solid + analytic dashed), arrowheads, and SDF nodes/rings/glows to the GPU
 * in 1–4 instanced draw calls while preserving transparent Canvas2D crisp typography
 * on top and automatic Canvas2D fallback when WebGL2 is unavailable.
 */

export type RgbaColor = readonly [number, number, number, number];

export interface GraphViewport2D {
  width: number;
  height: number;
  dpr: number;
  offsetX: number;
  offsetY: number;
  zoom: number;
}

export interface GraphBackgroundOptions {
  showGrid: boolean;
  gridStepPx: number;
  gridColor: RgbaColor;
  showOrbits: boolean;
  orbitCenterX: number;
  orbitCenterY: number;
  orbitRadii: readonly [number, number, number];
  orbitAlphas: readonly [number, number, number];
  orbitColor: RgbaColor;
}

export type GpuNodeShape = 'circle' | 'diamond' | 'ring' | 'glow' | 'hexagon';

export interface GraphRenderStats {
  backend: 'webgl2' | 'canvas2d';
  drawCalls: number;
  nodeInstances: number;
  straightEdgeInstances: number;
  curvedEdgeInstances: number;
  arrowInstances: number;
}

const SHAPE_CODE: Record<GpuNodeShape, number> = {
  circle: 0,
  diamond: 1,
  ring: 2,
  glow: 3,
  hexagon: 4,
};

// ---------------------------------------------------------------------------
// 1. Fast cached CSS color -> linear-ready RGBA [0..1] parser (DOM-free!)
// ---------------------------------------------------------------------------

const COLOR_CACHE = new Map<
  string,
  readonly [number, number, number, number]
>();
const COLOR_CACHE_LIMIT = 512;
const FALLBACK_RGBA: RgbaColor = [0.48, 0.52, 0.56, 1];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function hslToRgb(
  hDeg: number,
  s: number,
  l: number,
): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  if (s <= 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [hue2rgb(h + 1 / 3), hue2rgb(h), hue2rgb(h - 1 / 3)];
}

export function parseCssColorToRgba(
  css: string | undefined | null,
  alphaOverride?: number,
): RgbaColor {
  const key = (css ?? '').trim().toLowerCase();
  if (!key) {
    return alphaOverride === undefined
      ? FALLBACK_RGBA
      : [
          FALLBACK_RGBA[0],
          FALLBACK_RGBA[1],
          FALLBACK_RGBA[2],
          clamp01(alphaOverride),
        ];
  }

  let parsed = COLOR_CACHE.get(key);
  if (!parsed) {
    parsed = parseCssColorUncached(key);
    if (COLOR_CACHE.size >= COLOR_CACHE_LIMIT) {
      COLOR_CACHE.clear();
    }
    COLOR_CACHE.set(key, parsed);
  }

  if (alphaOverride === undefined) return parsed;
  return [parsed[0], parsed[1], parsed[2], clamp01(parsed[3] * alphaOverride)];
}

function parseCssColorUncached(key: string): RgbaColor {
  if (key === 'transparent') return [0, 0, 0, 0];
  if (key === 'white') return [1, 1, 1, 1];
  if (key === 'black') return [0, 0, 0, 1];

  if (key.startsWith('#')) {
    const hex = key.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0]! + hex[0]!, 16);
      const g = parseInt(hex[1]! + hex[1]!, 16);
      const b = parseInt(hex[2]! + hex[2]!, 16);
      const a = hex.length === 4 ? parseInt(hex[3]! + hex[3]!, 16) : 255;
      if (!Number.isNaN(r + g + b + a)) {
        return [r / 255, g / 255, b / 255, a / 255];
      }
    } else if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) : 255;
      if (!Number.isNaN(r + g + b + a)) {
        return [r / 255, g / 255, b / 255, a / 255];
      }
    }
    return FALLBACK_RGBA;
  }

  const rgbMatch = key.match(
    /^rgba?\(\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/,
  );
  if (rgbMatch) {
    const parseChannel = (raw: string) =>
      raw.endsWith('%')
        ? clamp01(parseFloat(raw) / 100)
        : clamp01(parseFloat(raw) / 255);
    const r = parseChannel(rgbMatch[1]!);
    const g = parseChannel(rgbMatch[2]!);
    const b = parseChannel(rgbMatch[3]!);
    const aRaw = rgbMatch[4];
    const a =
      aRaw === undefined
        ? 1
        : aRaw.endsWith('%')
          ? clamp01(parseFloat(aRaw) / 100)
          : clamp01(parseFloat(aRaw));
    return [r, g, b, a];
  }

  const hslMatch = key.match(
    /^hsla?\(\s*(-?[0-9.]+)(?:deg)?\s*[,\s]\s*([0-9.]+)%\s*[,\s]\s*([0-9.]+)%(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/,
  );
  if (hslMatch) {
    const h = parseFloat(hslMatch[1]!);
    const s = clamp01(parseFloat(hslMatch[2]!) / 100);
    const l = clamp01(parseFloat(hslMatch[3]!) / 100);
    const aRaw = hslMatch[4];
    const a =
      aRaw === undefined
        ? 1
        : aRaw.endsWith('%')
          ? clamp01(parseFloat(aRaw) / 100)
          : clamp01(parseFloat(aRaw));
    const [r, g, b] = hslToRgb(h, s, l);
    return [r, g, b, a];
  }

  return FALLBACK_RGBA;
}

// ---------------------------------------------------------------------------
// 2. O(1) Spatial Hash 2D for instant node hit-testing & frustum culling
// ---------------------------------------------------------------------------

interface SpatialEntry<T> {
  x: number;
  y: number;
  radius: number;
  item: T;
  stamp: number;
}

export class SpatialHash2D<T> {
  private readonly cellSize: number;
  private readonly invCellSize: number;
  private readonly buckets = new Map<string, SpatialEntry<T>[]>();
  private queryStamp = 0;

  constructor(cellSize = 56) {
    this.cellSize = Math.max(8, cellSize);
    this.invCellSize = 1 / this.cellSize;
  }

  clear(): void {
    this.buckets.clear();
  }

  insert(x: number, y: number, radius: number, item: T): void {
    const r = Math.max(0, radius);
    const minCx = Math.floor((x - r) * this.invCellSize);
    const maxCx = Math.floor((x + r) * this.invCellSize);
    const minCy = Math.floor((y - r) * this.invCellSize);
    const maxCy = Math.floor((y + r) * this.invCellSize);
    const entry: SpatialEntry<T> = { x, y, radius: r, item, stamp: 0 };

    for (let cx = minCx; cx <= maxCx; cx += 1) {
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        const key = `${cx},${cy}`;
        const bucket = this.buckets.get(key);
        if (bucket) {
          bucket.push(entry);
        } else {
          this.buckets.set(key, [entry]);
        }
      }
    }
  }

  queryPoint(
    x: number,
    y: number,
    extraPad: number,
    pickRadius?: (item: T, baseRadius: number) => number,
  ): T | undefined {
    const pad = Math.max(0, extraPad);
    const minCx = Math.floor((x - pad) * this.invCellSize);
    const maxCx = Math.floor((x + pad) * this.invCellSize);
    const minCy = Math.floor((y - pad) * this.invCellSize);
    const maxCy = Math.floor((y + pad) * this.invCellSize);
    const stamp = ++this.queryStamp;

    let closestItem: T | undefined;
    let closestDistSq = Infinity;

    for (let cx = minCx; cx <= maxCx; cx += 1) {
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        const bucket = this.buckets.get(`${cx},${cy}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const entry = bucket[i]!;
          if (entry.stamp === stamp) continue;
          entry.stamp = stamp;
          const dx = entry.x - x;
          const dy = entry.y - y;
          const distSq = dx * dx + dy * dy;
          const effectiveRadius = pickRadius
            ? pickRadius(entry.item, entry.radius)
            : entry.radius + pad;
          if (
            distSq < closestDistSq &&
            distSq <= effectiveRadius * effectiveRadius
          ) {
            closestDistSq = distSq;
            closestItem = entry.item;
          }
        }
      }
    }
    return closestItem;
  }

  queryPointAll(x: number, y: number, extraPad: number): T[] {
    const pad = Math.max(0, extraPad);
    const minCx = Math.floor((x - pad) * this.invCellSize);
    const maxCx = Math.floor((x + pad) * this.invCellSize);
    const minCy = Math.floor((y - pad) * this.invCellSize);
    const maxCy = Math.floor((y + pad) * this.invCellSize);
    const stamp = ++this.queryStamp;
    const out: T[] = [];

    for (let cx = minCx; cx <= maxCx; cx += 1) {
      for (let cy = minCy; cy <= maxCy; cy += 1) {
        const bucket = this.buckets.get(`${cx},${cy}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 1) {
          const entry = bucket[i]!;
          if (entry.stamp === stamp) continue;
          entry.stamp = stamp;
          const dx = entry.x - x;
          const dy = entry.y - y;
          const r = entry.radius + pad;
          if (dx * dx + dy * dy <= r * r) {
            out.push(entry.item);
          }
        }
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// 3. Growable zero-GC Float32 instance buffer packers
// ---------------------------------------------------------------------------

/** Floats per node instance: [x, y, radius, shape, fr, fg, fb, fa, sr, sg, sb, sa, strokeW, dashCount] */
export const NODE_INSTANCE_STRIDE = 14;
/** Floats per edge instance: [x0, y0, x1, y1, cx, cy, halfW, dashPeriod, r, g, b, a] */
export const EDGE_INSTANCE_STRIDE = 12;
/** Floats per arrow instance: [tipX, tipY, ux, uy, len, halfW, r, g, b, a] */
export const ARROW_INSTANCE_STRIDE = 10;

class GrowableFloat32Buffer {
  data: Float32Array;
  count = 0;
  readonly stride: number;

  constructor(stride: number, initialInstances = 256) {
    this.stride = stride;
    this.data = new Float32Array(Math.max(16, initialInstances) * stride);
  }

  reset(): void {
    this.count = 0;
  }

  ensureCapacity(extraInstances: number): number {
    const neededFloats = (this.count + extraInstances) * this.stride;
    if (neededFloats > this.data.length) {
      let nextLen = this.data.length;
      while (nextLen < neededFloats) nextLen *= 2;
      const grown = new Float32Array(nextLen);
      grown.set(this.data);
      this.data = grown;
    }
    const offset = this.count * this.stride;
    this.count += extraInstances;
    return offset;
  }

  usedView(): Float32Array {
    return this.data.subarray(0, this.count * this.stride);
  }
}

export class GraphInstanceBatch {
  readonly nodes = new GrowableFloat32Buffer(NODE_INSTANCE_STRIDE, 512);
  readonly straightEdges = new GrowableFloat32Buffer(EDGE_INSTANCE_STRIDE, 512);
  readonly curvedEdges = new GrowableFloat32Buffer(EDGE_INSTANCE_STRIDE, 256);
  readonly arrows = new GrowableFloat32Buffer(ARROW_INSTANCE_STRIDE, 512);

  reset(): void {
    this.nodes.reset();
    this.straightEdges.reset();
    this.curvedEdges.reset();
    this.arrows.reset();
  }

  pushNode(
    x: number,
    y: number,
    radius: number,
    shape: GpuNodeShape,
    fill: RgbaColor,
    stroke: RgbaColor = [0, 0, 0, 0],
    strokeWidthWorld = 0,
    dashCount = 0,
  ): void {
    const o = this.nodes.ensureCapacity(1);
    const d = this.nodes.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = radius;
    d[o + 3] = SHAPE_CODE[shape];
    d[o + 4] = fill[0];
    d[o + 5] = fill[1];
    d[o + 6] = fill[2];
    d[o + 7] = fill[3];
    d[o + 8] = stroke[0];
    d[o + 9] = stroke[1];
    d[o + 10] = stroke[2];
    d[o + 11] = stroke[3];
    d[o + 12] = strokeWidthWorld;
    d[o + 13] = dashCount;
  }

  pushStraightEdge(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    widthWorld: number,
    color: RgbaColor,
    dashPeriodWorld = 0,
  ): void {
    const o = this.straightEdges.ensureCapacity(1);
    const d = this.straightEdges.data;
    d[o] = x0;
    d[o + 1] = y0;
    d[o + 2] = x1;
    d[o + 3] = y1;
    d[o + 4] = (x0 + x1) * 0.5;
    d[o + 5] = (y0 + y1) * 0.5;
    d[o + 6] = widthWorld * 0.5;
    d[o + 7] = dashPeriodWorld;
    d[o + 8] = color[0];
    d[o + 9] = color[1];
    d[o + 10] = color[2];
    d[o + 11] = color[3];
  }

  pushCurvedEdge(
    x0: number,
    y0: number,
    cx: number,
    cy: number,
    x1: number,
    y1: number,
    widthWorld: number,
    color: RgbaColor,
    dashPeriodWorld = 0,
  ): void {
    const o = this.curvedEdges.ensureCapacity(1);
    const d = this.curvedEdges.data;
    d[o] = x0;
    d[o + 1] = y0;
    d[o + 2] = x1;
    d[o + 3] = y1;
    d[o + 4] = cx;
    d[o + 5] = cy;
    d[o + 6] = widthWorld * 0.5;
    d[o + 7] = dashPeriodWorld;
    d[o + 8] = color[0];
    d[o + 9] = color[1];
    d[o + 10] = color[2];
    d[o + 11] = color[3];
  }

  pushArrow(
    tipX: number,
    tipY: number,
    ux: number,
    uy: number,
    lengthWorld: number,
    halfWidthWorld: number,
    color: RgbaColor,
  ): void {
    const o = this.arrows.ensureCapacity(1);
    const d = this.arrows.data;
    d[o] = tipX;
    d[o + 1] = tipY;
    d[o + 2] = ux;
    d[o + 3] = uy;
    d[o + 4] = lengthWorld;
    d[o + 5] = halfWidthWorld;
    d[o + 6] = color[0];
    d[o + 7] = color[1];
    d[o + 8] = color[2];
    d[o + 9] = color[3];
  }
}

// ---------------------------------------------------------------------------
// 4. GLSL ES 3.00 Shaders (Procedural Grid/Orbits, Instanced Edges, Arrows, SDF Nodes)
// ---------------------------------------------------------------------------

const BG_VS = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const BG_FS = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform vec2 uOffset;
uniform float uZoom;
uniform float uShowGrid;
uniform float uGridStepPx;
uniform vec4 uGridColor;
uniform float uShowOrbits;
uniform vec2 uOrbitCenter;
uniform vec3 uOrbitRadii;
uniform vec3 uOrbitAlphas;
uniform vec4 uOrbitColor;
in vec2 vUv;
out vec4 fragColor;

void main() {
  vec2 screen = vec2(vUv.x * uResolution.x, (1.0 - vUv.y) * uResolution.y);
  vec2 origin = uResolution * 0.5 + uOffset;
  vec4 outCol = vec4(0.0);

  // 1. Crisp 1.25px screen-aligned dot grid
  if (uShowGrid > 0.5 && uGridStepPx >= 4.0) {
    vec2 cell = mod(screen - origin, uGridStepPx);
    vec2 distToDot = min(cell, uGridStepPx - cell);
    float d = max(distToDot.x, distToDot.y);
    float dotMask = 1.0 - smoothstep(0.45, 1.05, d);
    float a = dotMask * uGridColor.a;
    outCol = vec4(uGridColor.rgb, a);
  }

  // 2. Three dashed concentric orbit rings in world coordinates
  if (uShowOrbits > 0.5) {
    vec2 world = (screen - origin) / max(uZoom, 1e-4);
    vec2 rel = world - uOrbitCenter;
    float rWorld = length(rel);
    float pxWorld = 1.0 / max(uZoom, 1e-4);
    float angle = atan(rel.y, rel.x);
    float orbitAlpha = 0.0;

    for (int i = 0; i < 3; i++) {
      float radius = uOrbitRadii[i];
      float ringDistPx = abs(rWorld - radius) * uZoom;
      float ringMask = 1.0 - smoothstep(0.25, 1.1, ringDistPx);
      if (ringMask > 0.001) {
        // 3px dash + 6px gap => 9px screen-space dash period along circumference
        float arcPx = (angle + 3.14159265) * radius * uZoom;
        float period = 9.0;
        float phase = mod(arcPx, period);
        float dashMask =
          smoothstep(0.0, 0.7, phase) *
          (1.0 - smoothstep(2.8, 3.5, phase));
        orbitAlpha = max(orbitAlpha, ringMask * dashMask * uOrbitAlphas[i]);
      }
    }
    if (orbitAlpha > 0.001) {
      float a = orbitAlpha * uOrbitColor.a;
      vec3 rgb = mix(outCol.rgb, uOrbitColor.rgb, a / max(a + outCol.a * (1.0 - a), 1e-5));
      outCol = vec4(rgb, a + outCol.a * (1.0 - a));
    }
  }

  if (outCol.a <= 0.001) discard;
  fragColor = outCol;
}
`;

const EDGE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aStrip;     // (t in [0,1], side in {-1,+1})
layout(location = 1) in vec4 aP0P1;      // x0, y0, x1, y1
layout(location = 2) in vec4 aCtrlMeta;  // cx, cy, halfWidthWorld, dashPeriodWorld
layout(location = 3) in vec4 aColor;

uniform vec2 uResolution;
uniform vec2 uOffset;
uniform float uZoom;

out vec4 vColor;
out float vAcross;
out float vHalfWidth;
out float vArcLen;
out float vDashPeriod;
out float vAaWorld;

void main() {
  vec2 p0 = aP0P1.xy;
  vec2 p1 = aP0P1.zw;
  vec2 ctrl = aCtrlMeta.xy;
  float halfW = aCtrlMeta.z;
  float dashPeriod = aCtrlMeta.w;

  float t = aStrip.x;
  float inv = 1.0 - t;
  vec2 pos = inv * inv * p0 + 2.0 * inv * t * ctrl + t * t * p1;
  vec2 tangent = 2.0 * inv * (ctrl - p0) + 2.0 * t * (p1 - ctrl);
  float tanLen = length(tangent);
  vec2 dir = tanLen > 1e-5 ? (tangent / tanLen) : normalize(p1 - p0 + vec2(1e-5, 0.0));
  vec2 normal = vec2(-dir.y, dir.x);

  float aaWorld = 1.15 / max(uZoom, 1e-4);
  float expand = halfW + aaWorld;
  vec2 worldPos = pos + normal * (aStrip.y * expand);

  vec2 screen = worldPos * uZoom + uResolution * 0.5 + uOffset;
  vec2 ndc = vec2(
    (screen.x / uResolution.x) * 2.0 - 1.0,
    1.0 - (screen.y / uResolution.y) * 2.0
  );

  float chordLen = length(p1 - p0);
  float polyLen = length(ctrl - p0) + length(p1 - ctrl);
  float approxLen = 0.5 * (chordLen + polyLen);

  vColor = aColor;
  vAcross = aStrip.y * expand;
  vHalfWidth = halfW;
  vArcLen = approxLen * t;
  vDashPeriod = dashPeriod;
  vAaWorld = aaWorld;
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

const EDGE_FS = `#version 300 es
precision highp float;
in vec4 vColor;
in float vAcross;
in float vHalfWidth;
in float vArcLen;
in float vDashPeriod;
in float vAaWorld;
out vec4 fragColor;

void main() {
  float dist = abs(vAcross);
  float edgeMask = 1.0 - smoothstep(max(0.0, vHalfWidth - vAaWorld * 0.45), vHalfWidth + vAaWorld * 0.55, dist);
  if (edgeMask <= 0.002) discard;

  float dashMask = 1.0;
  if (vDashPeriod > 0.0001) {
    float phase = mod(vArcLen, vDashPeriod);
    float dashOn = vDashPeriod * 0.57;
    float edgeSoft = min(vAaWorld * 0.65, dashOn * 0.25);
    dashMask =
      smoothstep(0.0, edgeSoft, phase) *
      (1.0 - smoothstep(dashOn - edgeSoft, dashOn + edgeSoft, phase));
  }

  float a = vColor.a * edgeMask * dashMask;
  if (a <= 0.002) discard;
  fragColor = vec4(vColor.rgb, a);
}
`;

const ARROW_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aLocal;    // triangle template: (0,0), (-1, 1), (-1, -1)
layout(location = 1) in vec3 aBary;
layout(location = 2) in vec4 aTipDir;   // tipX, tipY, ux, uy
layout(location = 3) in vec2 aSize;     // lengthWorld, halfWidthWorld
layout(location = 4) in vec4 aColor;

uniform vec2 uResolution;
uniform vec2 uOffset;
uniform float uZoom;

out vec4 vColor;
out vec3 vBary;

void main() {
  vec2 tip = aTipDir.xy;
  vec2 dir = aTipDir.zw;
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 worldPos = tip + dir * (aLocal.x * aSize.x) + perp * (aLocal.y * aSize.y);

  vec2 screen = worldPos * uZoom + uResolution * 0.5 + uOffset;
  vec2 ndc = vec2(
    (screen.x / uResolution.x) * 2.0 - 1.0,
    1.0 - (screen.y / uResolution.y) * 2.0
  );
  vColor = aColor;
  vBary = aBary;
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

const ARROW_FS = `#version 300 es
precision highp float;
in vec4 vColor;
in vec3 vBary;
out vec4 fragColor;

void main() {
  vec3 fw = max(fwidth(vBary), vec3(1e-5));
  vec3 edge = smoothstep(vec3(0.0), fw * 1.15, vBary);
  float mask = min(edge.x, min(edge.y, edge.z));
  float a = vColor.a * mask;
  if (a <= 0.002) discard;
  fragColor = vec4(vColor.rgb, a);
}
`;

const NODE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aQuad;          // [-1, 1]^2
layout(location = 1) in vec4 aCenterRadius;  // x, y, radius, shape
layout(location = 2) in vec4 aFillRgba;
layout(location = 3) in vec4 aStrokeRgba;
layout(location = 4) in vec2 aStrokeMeta;    // strokeWidthWorld, dashCount

uniform vec2 uResolution;
uniform vec2 uOffset;
uniform float uZoom;

out vec2 vLocal;
out float vRadius;
out float vShape;
out vec4 vFill;
out vec4 vStroke;
out float vStrokeW;
out float vDashCount;
out float vAaWorld;

void main() {
  float radius = aCenterRadius.z;
  float strokeW = aStrokeMeta.x;
  float aaWorld = 1.15 / max(uZoom, 1e-4);
  float extent = radius + strokeW * 0.5 + aaWorld * 2.0;

  vec2 local = aQuad * extent;
  vec2 worldPos = aCenterRadius.xy + local;
  vec2 screen = worldPos * uZoom + uResolution * 0.5 + uOffset;
  vec2 ndc = vec2(
    (screen.x / uResolution.x) * 2.0 - 1.0,
    1.0 - (screen.y / uResolution.y) * 2.0
  );

  vLocal = local;
  vRadius = radius;
  vShape = aCenterRadius.w;
  vFill = aFillRgba;
  vStroke = aStrokeRgba;
  vStrokeW = strokeW;
  vDashCount = aStrokeMeta.y;
  vAaWorld = aaWorld;
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

const NODE_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
in float vRadius;
in float vShape;
in vec4 vFill;
in vec4 vStroke;
in float vStrokeW;
in float vDashCount;
in float vAaWorld;
out vec4 fragColor;

float sdHexagon(vec2 p, float r) {
  const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
  p = abs(p);
  p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
  p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
  return length(p) * sign(p.y);
}

void main() {
  float aa = vAaWorld;

  // Shape 3: soft radial aura glow
  if (vShape > 2.5 && vShape < 3.5) {
    float t = clamp(1.0 - length(vLocal) / max(vRadius, 1e-4), 0.0, 1.0);
    float a = t * t * vFill.a;
    if (a <= 0.002) discard;
    fragColor = vec4(vFill.rgb, a);
    return;
  }

  // Shape 2: hollow ring (solid or crisp angular dashed)
  if (vShape > 1.5 && vShape < 2.5) {
    float dRing = abs(length(vLocal) - vRadius) - vStrokeW * 0.5;
    float ringMask = 1.0 - smoothstep(-aa * 0.45, aa * 0.55, dRing);
    if (ringMask <= 0.002) discard;

    float dashMask = 1.0;
    if (vDashCount > 0.5) {
      float angle = atan(vLocal.y, vLocal.x);
      float circ = max(6.2831853 * vRadius, 1e-4);
      float period = circ / vDashCount;
      float arcPos = ((angle + 3.14159265) / 6.2831853) * circ;
      float phase = mod(arcPos, period);
      float dashOn = period * 0.55;
      float edgeSoft = min(aa * 0.65, dashOn * 0.25);
      dashMask =
        smoothstep(0.0, edgeSoft, phase) *
        (1.0 - smoothstep(dashOn - edgeSoft, dashOn + edgeSoft, phase));
    }

    float a = vStroke.a * ringMask * dashMask;
    if (a <= 0.002) discard;
    fragColor = vec4(vStroke.rgb, a);
    return;
  }

  // Filled shapes: 0 = circle, 1 = diamond, 4 = hexagon
  float sd;
  if (vShape < 0.5) {
    sd = length(vLocal) - vRadius;
  } else if (vShape < 1.5) {
    sd = (abs(vLocal.x) + abs(vLocal.y) - vRadius) * 0.70710678;
  } else {
    sd = sdHexagon(vLocal, vRadius * 0.88);
  }

  float fillMask = 1.0 - smoothstep(-aa * 0.45, aa * 0.55, sd);
  vec4 outCol = vec4(vFill.rgb, vFill.a * fillMask);

  if (vStrokeW > 0.0001 && vStroke.a > 0.002) {
    float dStroke = abs(sd) - vStrokeW * 0.5;
    float strokeMask = 1.0 - smoothstep(-aa * 0.45, aa * 0.55, dStroke);
    float sa = vStroke.a * strokeMask;
    if (sa > 0.002) {
      float outA = sa + outCol.a * (1.0 - sa);
      vec3 outRgb = (vStroke.rgb * sa + outCol.rgb * outCol.a * (1.0 - sa)) / max(outA, 1e-5);
      outCol = vec4(outRgb, outA);
    }
  }

  if (outCol.a <= 0.002) discard;
  fragColor = outCol;
}
`;

// ---------------------------------------------------------------------------
// 5. WebGL2 Program Compiler & Renderer Class
// ---------------------------------------------------------------------------

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function linkProgram(
  gl: WebGL2RenderingContext,
  vsSource: string,
  fsSource: string,
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function createEdgeStripGeometry(segments: number): Float32Array {
  const verts = new Float32Array((segments + 1) * 2 * 2);
  let idx = 0;
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    verts[idx++] = t;
    verts[idx++] = -1;
    verts[idx++] = t;
    verts[idx++] = 1;
  }
  return verts;
}

export class WebGL2GraphRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private contextLost = false;
  private disposed = false;

  private readonly bgProgram: WebGLProgram;
  private readonly edgeProgram: WebGLProgram;
  private readonly arrowProgram: WebGLProgram;
  private readonly nodeProgram: WebGLProgram;

  private readonly bgVao: WebGLVertexArrayObject;
  private readonly straightEdgeVao: WebGLVertexArrayObject;
  private readonly curvedEdgeVao: WebGLVertexArrayObject;
  private readonly arrowVao: WebGLVertexArrayObject;
  private readonly nodeVao: WebGLVertexArrayObject;

  private readonly straightStripVbo: WebGLBuffer;
  private readonly curvedStripVbo: WebGLBuffer;
  private readonly arrowTemplateVbo: WebGLBuffer;
  private readonly nodeQuadVbo: WebGLBuffer;

  private readonly straightEdgeInstVbo: WebGLBuffer;
  private readonly curvedEdgeInstVbo: WebGLBuffer;
  private readonly arrowInstVbo: WebGLBuffer;
  private readonly nodeInstVbo: WebGLBuffer;

  private readonly curvedStripVertexCount = (16 + 1) * 2;
  private readonly straightStripVertexCount = 4;

  // Cached uniform locations
  private readonly uBg: Record<string, WebGLUniformLocation | null>;
  private readonly uEdge: Record<string, WebGLUniformLocation | null>;
  private readonly uArrow: Record<string, WebGLUniformLocation | null>;
  private readonly uNode: Record<string, WebGLUniformLocation | null>;

  lastStats: GraphRenderStats = {
    backend: 'webgl2',
    drawCalls: 0,
    nodeInstances: 0,
    straightEdgeInstances: 0,
    curvedEdgeInstances: 0,
    arrowInstances: 0,
  };

  private readonly onContextLost = (event: Event) => {
    event.preventDefault();
    this.contextLost = true;
  };
  private readonly onContextRestored = () => {
    this.contextLost = false;
  };

  private constructor(
    canvas: HTMLCanvasElement,
    gl: WebGL2RenderingContext,
    programs: {
      bg: WebGLProgram;
      edge: WebGLProgram;
      arrow: WebGLProgram;
      node: WebGLProgram;
    },
  ) {
    this.canvas = canvas;
    this.gl = gl;
    this.bgProgram = programs.bg;
    this.edgeProgram = programs.edge;
    this.arrowProgram = programs.arrow;
    this.nodeProgram = programs.node;

    this.uBg = {
      uResolution: gl.getUniformLocation(this.bgProgram, 'uResolution'),
      uOffset: gl.getUniformLocation(this.bgProgram, 'uOffset'),
      uZoom: gl.getUniformLocation(this.bgProgram, 'uZoom'),
      uShowGrid: gl.getUniformLocation(this.bgProgram, 'uShowGrid'),
      uGridStepPx: gl.getUniformLocation(this.bgProgram, 'uGridStepPx'),
      uGridColor: gl.getUniformLocation(this.bgProgram, 'uGridColor'),
      uShowOrbits: gl.getUniformLocation(this.bgProgram, 'uShowOrbits'),
      uOrbitCenter: gl.getUniformLocation(this.bgProgram, 'uOrbitCenter'),
      uOrbitRadii: gl.getUniformLocation(this.bgProgram, 'uOrbitRadii'),
      uOrbitAlphas: gl.getUniformLocation(this.bgProgram, 'uOrbitAlphas'),
      uOrbitColor: gl.getUniformLocation(this.bgProgram, 'uOrbitColor'),
    };
    this.uEdge = {
      uResolution: gl.getUniformLocation(this.edgeProgram, 'uResolution'),
      uOffset: gl.getUniformLocation(this.edgeProgram, 'uOffset'),
      uZoom: gl.getUniformLocation(this.edgeProgram, 'uZoom'),
    };
    this.uArrow = {
      uResolution: gl.getUniformLocation(this.arrowProgram, 'uResolution'),
      uOffset: gl.getUniformLocation(this.arrowProgram, 'uOffset'),
      uZoom: gl.getUniformLocation(this.arrowProgram, 'uZoom'),
    };
    this.uNode = {
      uResolution: gl.getUniformLocation(this.nodeProgram, 'uResolution'),
      uOffset: gl.getUniformLocation(this.nodeProgram, 'uOffset'),
      uZoom: gl.getUniformLocation(this.nodeProgram, 'uZoom'),
    };

    // 1. Background VAO (vertex-id fullscreen triangle)
    this.bgVao = gl.createVertexArray()!;

    // 2. Straight & Curved Edge VAOs
    this.straightStripVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.straightStripVbo);
    gl.bufferData(gl.ARRAY_BUFFER, createEdgeStripGeometry(1), gl.STATIC_DRAW);
    this.straightEdgeInstVbo = gl.createBuffer()!;
    this.straightEdgeVao = this.setupEdgeVao(
      this.straightStripVbo,
      this.straightEdgeInstVbo,
    );

    this.curvedStripVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.curvedStripVbo);
    gl.bufferData(gl.ARRAY_BUFFER, createEdgeStripGeometry(16), gl.STATIC_DRAW);
    this.curvedEdgeInstVbo = gl.createBuffer()!;
    this.curvedEdgeVao = this.setupEdgeVao(
      this.curvedStripVbo,
      this.curvedEdgeInstVbo,
    );

    // 3. Arrow VAO (local xy + barycentric rgb interleaved: 5 floats/vert)
    this.arrowTemplateVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.arrowTemplateVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, -1, 1, 0, 1, 0, -1, -1, 0, 0, 1]),
      gl.STATIC_DRAW,
    );
    this.arrowInstVbo = gl.createBuffer()!;
    this.arrowVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.arrowVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.arrowTemplateVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.arrowInstVbo);
    const arrowByteStride = ARROW_INSTANCE_STRIDE * 4;
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, arrowByteStride, 0);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, arrowByteStride, 16);
    gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, arrowByteStride, 24);
    gl.vertexAttribDivisor(4, 1);

    // 4. Node SDF VAO
    this.nodeQuadVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.nodeQuadVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    this.nodeInstVbo = gl.createBuffer()!;
    this.nodeVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.nodeVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.nodeQuadVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.nodeInstVbo);
    const nodeByteStride = NODE_INSTANCE_STRIDE * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, nodeByteStride, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, nodeByteStride, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, nodeByteStride, 32);
    gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 2, gl.FLOAT, false, nodeByteStride, 48);
    gl.vertexAttribDivisor(4, 1);

    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(
      gl.SRC_ALPHA,
      gl.ONE_MINUS_SRC_ALPHA,
      gl.ONE,
      gl.ONE_MINUS_SRC_ALPHA,
    );

    canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    canvas.addEventListener(
      'webglcontextrestored',
      this.onContextRestored,
      false,
    );
  }

  private setupEdgeVao(
    stripVbo: WebGLBuffer,
    instVbo: WebGLBuffer,
  ): WebGLVertexArrayObject {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, stripVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
    const byteStride = EDGE_INSTANCE_STRIDE * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, byteStride, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, byteStride, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, byteStride, 32);
    gl.vertexAttribDivisor(3, 1);
    return vao;
  }

  static tryCreate(canvas: HTMLCanvasElement): WebGL2GraphRenderer | null {
    try {
      const gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: true,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        powerPreference: 'high-performance',
      });
      if (!gl) return null;
      const bg = linkProgram(gl, BG_VS, BG_FS);
      const edge = linkProgram(gl, EDGE_VS, EDGE_FS);
      const arrow = linkProgram(gl, ARROW_VS, ARROW_FS);
      const node = linkProgram(gl, NODE_VS, NODE_FS);
      if (!bg || !edge || !arrow || !node) {
        if (bg) gl.deleteProgram(bg);
        if (edge) gl.deleteProgram(edge);
        if (arrow) gl.deleteProgram(arrow);
        if (node) gl.deleteProgram(node);
        return null;
      }
      return new WebGL2GraphRenderer(canvas, gl, { bg, edge, arrow, node });
    } catch {
      return null;
    }
  }

  isAvailable(): boolean {
    return !this.disposed && !this.contextLost && !this.gl.isContextLost();
  }

  render(
    viewport: GraphViewport2D,
    batch: GraphInstanceBatch,
    background?: GraphBackgroundOptions,
  ): boolean {
    if (!this.isAvailable()) return false;
    const gl = this.gl;
    const pw = Math.max(1, Math.round(viewport.width * viewport.dpr));
    const ph = Math.max(1, Math.round(viewport.height * viewport.dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }

    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    let drawCalls = 0;

    // 1. Procedural Background (dot grid + dashed concentric orbits)
    if (background && (background.showGrid || background.showOrbits)) {
      gl.useProgram(this.bgProgram);
      gl.bindVertexArray(this.bgVao);
      gl.uniform2f(this.uBg.uResolution, viewport.width, viewport.height);
      gl.uniform2f(this.uBg.uOffset, viewport.offsetX, viewport.offsetY);
      gl.uniform1f(this.uBg.uZoom, viewport.zoom);
      gl.uniform1f(this.uBg.uShowGrid, background.showGrid ? 1 : 0);
      gl.uniform1f(this.uBg.uGridStepPx, background.gridStepPx);
      gl.uniform4f(
        this.uBg.uGridColor,
        background.gridColor[0],
        background.gridColor[1],
        background.gridColor[2],
        background.gridColor[3],
      );
      gl.uniform1f(this.uBg.uShowOrbits, background.showOrbits ? 1 : 0);
      gl.uniform2f(
        this.uBg.uOrbitCenter,
        background.orbitCenterX,
        background.orbitCenterY,
      );
      gl.uniform3f(
        this.uBg.uOrbitRadii,
        background.orbitRadii[0],
        background.orbitRadii[1],
        background.orbitRadii[2],
      );
      gl.uniform3f(
        this.uBg.uOrbitAlphas,
        background.orbitAlphas[0],
        background.orbitAlphas[1],
        background.orbitAlphas[2],
      );
      gl.uniform4f(
        this.uBg.uOrbitColor,
        background.orbitColor[0],
        background.orbitColor[1],
        background.orbitColor[2],
        background.orbitColor[3],
      );
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      drawCalls += 1;
    }

    // 2. Instanced Straight Edges
    if (batch.straightEdges.count > 0) {
      gl.useProgram(this.edgeProgram);
      gl.uniform2f(this.uEdge.uResolution, viewport.width, viewport.height);
      gl.uniform2f(this.uEdge.uOffset, viewport.offsetX, viewport.offsetY);
      gl.uniform1f(this.uEdge.uZoom, viewport.zoom);
      gl.bindVertexArray(this.straightEdgeVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.straightEdgeInstVbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        batch.straightEdges.usedView(),
        gl.DYNAMIC_DRAW,
      );
      gl.drawArraysInstanced(
        gl.TRIANGLE_STRIP,
        0,
        this.straightStripVertexCount,
        batch.straightEdges.count,
      );
      drawCalls += 1;
    }

    // 3. Instanced Quadratic Bézier Edges
    if (batch.curvedEdges.count > 0) {
      gl.useProgram(this.edgeProgram);
      gl.uniform2f(this.uEdge.uResolution, viewport.width, viewport.height);
      gl.uniform2f(this.uEdge.uOffset, viewport.offsetX, viewport.offsetY);
      gl.uniform1f(this.uEdge.uZoom, viewport.zoom);
      gl.bindVertexArray(this.curvedEdgeVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.curvedEdgeInstVbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        batch.curvedEdges.usedView(),
        gl.DYNAMIC_DRAW,
      );
      gl.drawArraysInstanced(
        gl.TRIANGLE_STRIP,
        0,
        this.curvedStripVertexCount,
        batch.curvedEdges.count,
      );
      drawCalls += 1;
    }

    // 4. Instanced Arrowheads
    if (batch.arrows.count > 0) {
      gl.useProgram(this.arrowProgram);
      gl.uniform2f(this.uArrow.uResolution, viewport.width, viewport.height);
      gl.uniform2f(this.uArrow.uOffset, viewport.offsetX, viewport.offsetY);
      gl.uniform1f(this.uArrow.uZoom, viewport.zoom);
      gl.bindVertexArray(this.arrowVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.arrowInstVbo);
      gl.bufferData(gl.ARRAY_BUFFER, batch.arrows.usedView(), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, batch.arrows.count);
      drawCalls += 1;
    }

    // 5. Instanced SDF Nodes / Rings / Glows
    if (batch.nodes.count > 0) {
      gl.useProgram(this.nodeProgram);
      gl.uniform2f(this.uNode.uResolution, viewport.width, viewport.height);
      gl.uniform2f(this.uNode.uOffset, viewport.offsetX, viewport.offsetY);
      gl.uniform1f(this.uNode.uZoom, viewport.zoom);
      gl.bindVertexArray(this.nodeVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.nodeInstVbo);
      gl.bufferData(gl.ARRAY_BUFFER, batch.nodes.usedView(), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, batch.nodes.count);
      drawCalls += 1;
    }

    gl.bindVertexArray(null);

    this.lastStats = {
      backend: 'webgl2',
      drawCalls,
      nodeInstances: batch.nodes.count,
      straightEdgeInstances: batch.straightEdges.count,
      curvedEdgeInstances: batch.curvedEdges.count,
      arrowInstances: batch.arrows.count,
    };
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener(
      'webglcontextrestored',
      this.onContextRestored,
    );
    const gl = this.gl;
    if (!gl.isContextLost()) {
      gl.deleteVertexArray(this.bgVao);
      gl.deleteVertexArray(this.straightEdgeVao);
      gl.deleteVertexArray(this.curvedEdgeVao);
      gl.deleteVertexArray(this.arrowVao);
      gl.deleteVertexArray(this.nodeVao);
      gl.deleteBuffer(this.straightStripVbo);
      gl.deleteBuffer(this.curvedStripVbo);
      gl.deleteBuffer(this.arrowTemplateVbo);
      gl.deleteBuffer(this.nodeQuadVbo);
      gl.deleteBuffer(this.straightEdgeInstVbo);
      gl.deleteBuffer(this.curvedEdgeInstVbo);
      gl.deleteBuffer(this.arrowInstVbo);
      gl.deleteBuffer(this.nodeInstVbo);
      gl.deleteProgram(this.bgProgram);
      gl.deleteProgram(this.edgeProgram);
      gl.deleteProgram(this.arrowProgram);
      gl.deleteProgram(this.nodeProgram);
    }
  }
}
