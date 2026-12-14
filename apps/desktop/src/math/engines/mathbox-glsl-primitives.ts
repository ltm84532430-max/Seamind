import * as THREE from 'three';
import type {
  MathCoordSpace,
  MathStrokeStyle,
} from '../scene-graph/math-scene-types';

/**
 * Native Three.js 0.187 / WebGL2 MathBox-inspired GLSL Primitives:
 * 1. Continuous Coordinate Space Bending (Cartesian <-> Polar <-> Spherical <-> Stereographic)
 * 2. Screen-space extruded anti-aliased Hairline Ribbon (exact CSS-pixel width, dashed/dotted,
 *    MathBox LINE_PROXIMITY asymptote knockout, arc-length progressive reveal, history wake alpha)
 * 3. Screen-space Hairline Segments (for Marching Squares implicit curves & bent grids)
 * 4. Adaptive slim vector arrow (hairline shaft + MathBox cubic-attenuated arrowhead)
 * 5. Anti-aliased fwidth() Iso-Contour Surface Material with Coordinate Bending & X/Y/Z Clipping
 */

export function coordSpaceToMode(space: MathCoordSpace): number {
  switch (space) {
    case 'polar':
      return 1;
    case 'spherical':
      return 2;
    case 'stereographic':
      return 3;
    default:
      return 0;
  }
}

export function strokeStyleToMode(stroke: MathStrokeStyle): number {
  if (stroke === 'dashed') return 1;
  if (stroke === 'dotted') return 2;
  return 0;
}

export const GLSL_COORD_BEND_CHUNK = /* glsl */ `
uniform int uCoordMode;
uniform float uCoordBend;
uniform float uIs3dView;

// Input p is in pure mathematical coordinates (x, y, z)
// Output is in Three.js world space (X right, Y up in 2D or Z up via (x, z, -y) in 3D)
vec3 applyMathCoordBend(vec3 p, float usePolarDomain) {
  float bend = clamp(uCoordBend, 0.0, 1.0);
  vec3 m = p;

  if (uCoordMode == 1 && usePolarDomain > 0.5 && bend > 0.0001) {
    // MathBox polar.position.js-inspired continuous bend:
    // At bend=0: Cartesian strip (theta, r, z)
    // At bend=1: Polar circle (r * cos(theta), r * sin(theta), z)
    float theta = p.x;
    float r = p.y;
    vec2 cartPt = vec2(theta, r);
    vec2 polarPt = vec2(r * cos(theta), r * sin(theta));
    // Smooth angular arc interpolation for organic unroll/curl feel
    float ang = theta * bend;
    float radius = mix(1.0 / max(bend, 0.001), r, bend);
    vec2 intermediate = bend < 0.05
      ? mix(cartPt, polarPt, bend)
      : mix(
          vec2(sin(ang) * radius, (cos(ang) * radius - 1.0 / max(bend, 0.001)) + r * (1.0 - bend)),
          polarPt,
          smoothstep(0.05, 0.85, bend)
        );
    m.xy = mix(cartPt, intermediate, bend);
  } else if (uCoordMode == 2 && bend > 0.0001) {
    // Spherical continuous bend: maps (u, v, h) onto sphere of radius R + h
    float R = 2.4;
    float lon = p.x * 0.65;
    float lat = clamp(p.y * 0.48, -1.52, 1.52);
    float rad = R + p.z * 0.45;
    vec3 sph = vec3(
      rad * cos(lat) * cos(lon),
      rad * cos(lat) * sin(lon),
      rad * sin(lat)
    );
    m = mix(p, sph, bend);
  } else if (uCoordMode == 3 && bend > 0.0001) {
    // Inverse stereographic projection R^2 -> S^2 (radius 2.2)
    float R = 2.2;
    float r2 = dot(p.xy, p.xy) * 0.25;
    float denom = 1.0 + r2;
    vec3 stereo = vec3(
      R * (p.x) / denom,
      R * (p.y) / denom,
      R * (r2 - 1.0) / denom + p.z * 0.25
    );
    m = mix(p, stereo, bend);
  }

  if (uIs3dView > 0.5) {
    // Math (x, y, z) -> Three.js right-handed Y-up: (x, z, -y)
    return vec3(m.x, m.z, -m.y);
  }
  return m;
}
`;

export interface HairlineMaterialUniforms {
  uColor: { value: THREE.Color };
  uOpacity: { value: number };
  uLineWidth: { value: number };
  uResolution: { value: THREE.Vector2 };
  uStrokeMode: { value: number };
  uReveal: { value: number };
  uProximity: { value: number };
  uCoordMode: { value: number };
  uCoordBend: { value: number };
  uIs3dView: { value: number };
  uPolarDomain: { value: number };
  uClipEnabled: { value: number };
  uClipAxis: { value: number };
  uClipValue: { value: number };
}

export function createMathHairlineMaterial(options: {
  color: string | number;
  lineWidth?: number;
  opacity?: number;
  stroke?: MathStrokeStyle;
  reveal?: number;
  proximity?: number;
  coordSpace?: MathCoordSpace;
  coordBend?: number;
  is3dView?: boolean;
  polarDomain?: boolean;
  resolution?: THREE.Vector2;
}): THREE.ShaderMaterial {
  const uniforms: HairlineMaterialUniforms = {
    uColor: { value: new THREE.Color(options.color) },
    uOpacity: { value: options.opacity ?? 0.96 },
    uLineWidth: { value: options.lineWidth ?? 1.8 },
    uResolution: {
      value: options.resolution
        ? options.resolution.clone()
        : new THREE.Vector2(1024, 768),
    },
    uStrokeMode: { value: strokeStyleToMode(options.stroke ?? 'solid') },
    uReveal: { value: options.reveal ?? 1.0 },
    uProximity: { value: options.proximity ?? 14.0 },
    uCoordMode: {
      value: coordSpaceToMode(options.coordSpace ?? 'cartesian-2d'),
    },
    uCoordBend: { value: options.coordBend ?? 0.0 },
    uIs3dView: { value: options.is3dView ? 1.0 : 0.0 },
    uPolarDomain: { value: options.polarDomain ? 1.0 : 0.0 },
    uClipEnabled: { value: 0.0 },
    uClipAxis: { value: 2 },
    uClipValue: { value: 0.0 },
  };

  return new THREE.ShaderMaterial({
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: /* glsl */ `
      attribute vec3 aPrev;
      attribute vec3 aNext;
      attribute float aSide;
      attribute float aArcU;
      attribute float aArcDist;
      attribute float aAlpha;

      uniform float uLineWidth;
      uniform vec2 uResolution;
      uniform float uProximity;
      uniform float uPolarDomain;

      varying float vArcU;
      varying float vArcDist;
      varying float vAlpha;
      varying float vSide;
      varying float vProximityClip;
      varying vec3 vMathPos;

      ${GLSL_COORD_BEND_CHUNK}

      void main() {
        vMathPos = position;
        vArcU = aArcU;
        vArcDist = aArcDist;
        vAlpha = aAlpha;
        vSide = aSide;

        vec3 wPrev = applyMathCoordBend(aPrev, uPolarDomain);
        vec3 wCurr = applyMathCoordBend(position, uPolarDomain);
        vec3 wNext = applyMathCoordBend(aNext, uPolarDomain);

        // MathBox LINE_PROXIMITY asymptote knockout (precision hardened for deep GeoGebra zoom)
        float l1 = length(wCurr - wPrev);
        float l2 = length(wNext - wCurr);
        float maxL = max(l1, l2);
        float minL = max(1e-7, min(l1, l2));
        vProximityClip = (l1 > 1e-7 && l2 > 1e-7 && (maxL / minL) > uProximity) ? 1.0 : 0.0;

        vec4 cPrev = projectionMatrix * modelViewMatrix * vec4(wPrev, 1.0);
        vec4 cCurr = projectionMatrix * modelViewMatrix * vec4(wCurr, 1.0);
        vec4 cNext = projectionMatrix * modelViewMatrix * vec4(wNext, 1.0);

        // Clip-space near-plane guard: eliminates foreground wedge explosion at grazing 3D angles
        float nearEps = 1e-4;
        if (cCurr.w <= nearEps && cPrev.w <= nearEps && cNext.w <= nearEps) {
          gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
          return;
        }
        if (cCurr.w < nearEps) {
          vec4 anchor = cNext.w > cPrev.w ? cNext : cPrev;
          float tClip = clamp((anchor.w - nearEps) / max(1e-6, anchor.w - cCurr.w), 0.0, 1.0);
          cCurr = mix(anchor, cCurr, tClip);
        }
        if (cPrev.w < nearEps) {
          float tClip = clamp((cCurr.w - nearEps) / max(1e-6, cCurr.w - cPrev.w), 0.0, 1.0);
          cPrev = mix(cCurr, cPrev, tClip);
        }
        if (cNext.w < nearEps) {
          float tClip = clamp((cCurr.w - nearEps) / max(1e-6, cCurr.w - cNext.w), 0.0, 1.0);
          cNext = mix(cCurr, cNext, tClip);
        }

        vec2 aspect = vec2(uResolution.x / max(1.0, uResolution.y), 1.0);
        vec2 sPrev = (cPrev.xy / max(nearEps, cPrev.w)) * aspect;
        vec2 sCurr = (cCurr.xy / max(nearEps, cCurr.w)) * aspect;
        vec2 sNext = (cNext.xy / max(nearEps, cNext.w)) * aspect;

        vec2 dir1 = sCurr - sPrev;
        vec2 dir2 = sNext - sCurr;
        float d1Len = length(dir1);
        float d2Len = length(dir2);

        vec2 dir;
        if (d1Len < 1e-5 && d2Len < 1e-5) {
          dir = vec2(1.0, 0.0);
        } else if (d1Len < 1e-5) {
          dir = normalize(dir2);
        } else if (d2Len < 1e-5) {
          dir = normalize(dir1);
        } else {
          vec2 n1 = dir1 / d1Len;
          vec2 n2 = dir2 / d2Len;
          vec2 avg = n1 + n2;
          dir = length(avg) > 1e-4 ? normalize(avg) : n2;
        }

        vec2 normal = vec2(-dir.y, dir.x);
        // Feather +1.0px for crisp fragment edge AA
        float pixelHalf = (uLineWidth + 1.0) * 0.5;
        vec2 offsetNdc = vec2(normal.x / aspect.x, normal.y) * (2.0 * pixelHalf / max(1.0, uResolution.y));

        gl_Position = cCurr;
        gl_Position.xy += offsetNdc * aSide * cCurr.w;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uLineWidth;
      uniform int uStrokeMode;
      uniform float uReveal;
      uniform float uClipEnabled;
      uniform int uClipAxis;
      uniform float uClipValue;

      varying float vArcU;
      varying float vArcDist;
      varying float vAlpha;
      varying float vSide;
      varying float vProximityClip;
      varying vec3 vMathPos;

      void main() {
        if (vProximityClip > 0.5) discard;
        if (vArcU > uReveal) discard;

        if (uClipEnabled > 0.5) {
          float coord = uClipAxis == 0 ? vMathPos.x : (uClipAxis == 1 ? vMathPos.y : vMathPos.z);
          if (coord > uClipValue) discard;
        }

        // Anti-aliased edge feathering across ribbon width
        float halfTotal = (uLineWidth + 1.0) * 0.5;
        float distPx = abs(vSide) * halfTotal;
        float edgeAA = 1.0 - smoothstep(max(0.0, uLineWidth * 0.5 - 0.35), halfTotal, distPx);

        // Dashed / Dotted stroke clip along arc distance
        float strokeMask = 1.0;
        if (uStrokeMode == 1) {
          float cycle = fract(vArcDist * 2.4);
          strokeMask = smoothstep(0.0, 0.05, cycle) * (1.0 - smoothstep(0.56, 0.62, cycle));
        } else if (uStrokeMode == 2) {
          float cycle = fract(vArcDist * 5.2);
          strokeMask = smoothstep(0.0, 0.08, cycle) * (1.0 - smoothstep(0.32, 0.40, cycle));
        }

        float alpha = uOpacity * vAlpha * edgeAA * strokeMask;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
}

/**
 * Builds an extruded ribbon BufferGeometry from a flat polyline Float32Array (x,y,z,...).
 * Supports incremental re-use when updating dynamic data.
 */
export function buildHairlineRibbonGeometry(
  points: Float32Array,
  alphas?: Float32Array,
): THREE.BufferGeometry {
  const n = Math.floor(points.length / 3);
  const geo = new THREE.BufferGeometry();
  if (n < 2) return geo;

  const vertCount = n * 2;
  const positions = new Float32Array(vertCount * 3);
  const prevs = new Float32Array(vertCount * 3);
  const nexts = new Float32Array(vertCount * 3);
  const sides = new Float32Array(vertCount);
  const arcUs = new Float32Array(vertCount);
  const arcDists = new Float32Array(vertCount);
  const alphaArr = new Float32Array(vertCount);

  let totalDist = 0;
  const cumDist = new Float32Array(n);
  cumDist[0] = 0;
  for (let i = 1; i < n; i += 1) {
    const dx = points[i * 3]! - points[(i - 1) * 3]!;
    const dy = points[i * 3 + 1]! - points[(i - 1) * 3 + 1]!;
    const dz = points[i * 3 + 2]! - points[(i - 1) * 3 + 2]!;
    const d = Math.hypot(dx, dy, dz);
    totalDist += Number.isFinite(d) ? Math.min(d, 50) : 0;
    cumDist[i] = totalDist;
  }

  for (let i = 0; i < n; i += 1) {
    const px = points[i * 3]!;
    const py = points[i * 3 + 1]!;
    const pz = points[i * 3 + 2]!;

    const prevIdx = Math.max(0, i - 1);
    const nextIdx = Math.min(n - 1, i + 1);
    const prx = points[prevIdx * 3]!;
    const pry = points[prevIdx * 3 + 1]!;
    const prz = points[prevIdx * 3 + 2]!;
    const nx = points[nextIdx * 3]!;
    const ny = points[nextIdx * 3 + 1]!;
    const nz = points[nextIdx * 3 + 2]!;

    const u = i / Math.max(1, n - 1);
    const dist = cumDist[i]!;
    const alpha = alphas && i < alphas.length ? alphas[i]! : 1.0;

    for (let s = 0; s < 2; s += 1) {
      const vi = i * 2 + s;
      positions[vi * 3] = px;
      positions[vi * 3 + 1] = py;
      positions[vi * 3 + 2] = pz;
      prevs[vi * 3] = prx;
      prevs[vi * 3 + 1] = pry;
      prevs[vi * 3 + 2] = prz;
      nexts[vi * 3] = nx;
      nexts[vi * 3 + 1] = ny;
      nexts[vi * 3 + 2] = nz;
      sides[vi] = s === 0 ? -1 : 1;
      arcUs[vi] = u;
      arcDists[vi] = dist;
      alphaArr[vi] = alpha;
    }
  }

  const indices = new Uint32Array((n - 1) * 6);
  for (let i = 0; i < n - 1; i += 1) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    const base = i * 6;
    indices[base] = a;
    indices[base + 1] = b;
    indices[base + 2] = c;
    indices[base + 3] = b;
    indices[base + 4] = d;
    indices[base + 5] = c;
  }

  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aPrev', new THREE.BufferAttribute(prevs, 3));
  geo.setAttribute('aNext', new THREE.BufferAttribute(nexts, 3));
  geo.setAttribute('aSide', new THREE.BufferAttribute(sides, 1));
  geo.setAttribute('aArcU', new THREE.BufferAttribute(arcUs, 1));
  geo.setAttribute('aArcDist', new THREE.BufferAttribute(arcDists, 1));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphaArr, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds an extruded hairline BufferGeometry from unconnected segment pairs
 * (x0,y0,z0, x1,y1,z1, ...), ideal for Marching Squares implicit contours & grids.
 */
export function buildHairlineSegmentsGeometry(
  segmentPairs: Float32Array,
): THREE.BufferGeometry {
  const segCount = Math.floor(segmentPairs.length / 6);
  const geo = new THREE.BufferGeometry();
  if (segCount === 0) return geo;

  const vertCount = segCount * 4;
  const positions = new Float32Array(vertCount * 3);
  const prevs = new Float32Array(vertCount * 3);
  const nexts = new Float32Array(vertCount * 3);
  const sides = new Float32Array(vertCount);
  const arcUs = new Float32Array(vertCount);
  const arcDists = new Float32Array(vertCount);
  const alphaArr = new Float32Array(vertCount);
  const indices = new Uint32Array(segCount * 6);

  for (let s = 0; s < segCount; s += 1) {
    const x0 = segmentPairs[s * 6]!;
    const y0 = segmentPairs[s * 6 + 1]!;
    const z0 = segmentPairs[s * 6 + 2]!;
    const x1 = segmentPairs[s * 6 + 3]!;
    const y1 = segmentPairs[s * 6 + 4]!;
    const z1 = segmentPairs[s * 6 + 5]!;
    const len = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
    const u0 = s / Math.max(1, segCount);
    const u1 = (s + 1) / Math.max(1, segCount);

    const vBase = s * 4;
    const pts = [
      [x0, y0, z0, x0, y0, z0, x1, y1, z1, -1, u0, 0],
      [x0, y0, z0, x0, y0, z0, x1, y1, z1, 1, u0, 0],
      [x1, y1, z1, x0, y0, z0, x1, y1, z1, -1, u1, len],
      [x1, y1, z1, x0, y0, z0, x1, y1, z1, 1, u1, len],
    ];
    for (let k = 0; k < 4; k += 1) {
      const vi = vBase + k;
      const row = pts[k]!;
      positions[vi * 3] = row[0]!;
      positions[vi * 3 + 1] = row[1]!;
      positions[vi * 3 + 2] = row[2]!;
      prevs[vi * 3] = row[3]!;
      prevs[vi * 3 + 1] = row[4]!;
      prevs[vi * 3 + 2] = row[5]!;
      nexts[vi * 3] = row[6]!;
      nexts[vi * 3 + 1] = row[7]!;
      nexts[vi * 3 + 2] = row[8]!;
      sides[vi] = row[9]!;
      arcUs[vi] = row[10]!;
      arcDists[vi] = row[11]!;
      alphaArr[vi] = 1.0;
    }

    const iBase = s * 6;
    indices[iBase] = vBase;
    indices[iBase + 1] = vBase + 1;
    indices[iBase + 2] = vBase + 2;
    indices[iBase + 3] = vBase + 1;
    indices[iBase + 4] = vBase + 3;
    indices[iBase + 5] = vBase + 2;
  }

  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aPrev', new THREE.BufferAttribute(prevs, 3));
  geo.setAttribute('aNext', new THREE.BufferAttribute(nexts, 3));
  geo.setAttribute('aSide', new THREE.BufferAttribute(sides, 1));
  geo.setAttribute('aArcU', new THREE.BufferAttribute(arcUs, 1));
  geo.setAttribute('aArcDist', new THREE.BufferAttribute(arcDists, 1));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphaArr, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * MathBox arrow.position.js-calibrated slim vector arrow:
 * - Crisp screen-space hairline shaft
 * - Slim flat arrowhead whose length scales smoothly with cubic ease on tiny vectors
 */
export function createMathAdaptiveArrow(options: {
  origin: [number, number, number];
  tip: [number, number, number];
  color: string | number;
  lineWidth?: number;
  stroke?: MathStrokeStyle;
  opacity?: number;
  viewExtent: number;
  is3dView: boolean;
  coordSpace: MathCoordSpace;
  coordBend: number;
  resolution: THREE.Vector2;
  /** Optional target screen-space arrowhead length in CSS pixels (default 11px) */
  arrowTargetPx?: number;
}): THREE.Group {
  const group = new THREE.Group();
  const [ox, oy, oz] = options.origin;
  const [tx, ty, tz] = options.tip;
  const dx = tx - ox;
  const dy = ty - oy;
  const dz = tz - oz;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-12) return group;

  // Draw shaft cleanly all the way to tip so dynamically-scaled arrowheads never leave a gap
  const shaftGeo = buildHairlineRibbonGeometry(
    new Float32Array([ox, oy, oz, tx, ty, tz]),
  );
  const shaftMat = createMathHairlineMaterial({
    color: options.color,
    lineWidth: options.lineWidth ?? 2.1,
    opacity: options.opacity ?? 0.98,
    stroke: options.stroke ?? 'solid',
    coordSpace: options.coordSpace,
    coordBend: options.coordBend,
    is3dView: options.is3dView,
    resolution: options.resolution,
    proximity: 1e6,
  });
  if (!options.is3dView) shaftMat.depthTest = false;
  const shaftMesh = new THREE.Mesh(shaftGeo, shaftMat);
  shaftMesh.renderOrder = 5;
  shaftMesh.userData.isHairline = true;
  group.add(shaftMesh);

  // Convert math coordinates to Three.js world coordinates for tip-pivoted cone
  const toWorld = (x: number, y: number, z: number) =>
    options.is3dView ? new THREE.Vector3(x, z, -y) : new THREE.Vector3(x, y, z);
  const wOrigin = toWorld(ox, oy, oz);
  const wTip = toWorld(tx, ty, tz);
  const wDir = wTip.clone().sub(wOrigin);
  if (wDir.lengthSq() > 1e-24) {
    // Unit-length cone whose local origin (0, 0, 0) IS its exact sharp tip vertex!
    const headGeo = new THREE.ConeGeometry(0.25, 1.0, 12);
    headGeo.translate(0, -0.5, 0);
    const headMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(options.color),
      transparent: (options.opacity ?? 1) < 0.99,
      opacity: options.opacity ?? 1,
      depthTest: options.is3dView,
    });
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.copy(wTip);
    head.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      wDir.clone().normalize(),
    );
    // Initial calibrated scale; live viewport loop locks it to exact constant screen pixels
    const idealHead = Math.max(1e-6, options.viewExtent * 0.022);
    const initialLen = Math.min(len * 0.26, idealHead);
    head.scale.setScalar(initialLen);
    head.renderOrder = 6;
    head.userData.screenScaleArrow = {
      tipWorld: wTip.clone(),
      shaftLen: len,
      targetPx: options.arrowTargetPx ?? 11.0,
      maxShaftFrac: 0.26,
    };
    group.add(head);
  }

  return group;
}

/**
 * Infinite-horizon 3D spatial plane shader with smooth radial edge fade (uBounded = 0)
 * OR crisp finite bounded patch with glowing perimeter frame (uBounded = 1 when revealProgress < 1).
 */
export function createInfinitePlaneMaterial(options: {
  color: string | number;
  opacity?: number;
  dark: boolean;
  bounded?: boolean;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(options.color) },
      uOpacity: { value: Math.min(0.46, (options.opacity ?? 0.85) * 0.44) },
      uGridScale: { value: 1.0 },
      uBounded: { value: options.bounded ? 1.0 : 0.0 },
      uLineColor: {
        value: new THREE.Color(options.dark ? '#f8fafc' : '#0f172a'),
      },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uGridScale;
      uniform float uBounded;
      uniform vec3 uLineColor;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vec2 centered = vUv - vec2(0.5);

        // Subtle anti-aliased surface lattice lines
        vec2 gCoord = centered * uGridScale;
        vec2 g = abs(fract(gCoord - 0.5) - 0.5) / max(vec2(1e-5), fwidth(gCoord));
        float lineDist = min(g.x, g.y);
        float lineMask = 1.0 - smoothstep(0.0, 1.35, lineDist);

        if (uBounded > 0.5) {
          // Finite bounded patch with crisp anti-aliased glowing perimeter border
          float edgeCoord = max(abs(centered.x), abs(centered.y));
          float edgeFw = max(1e-4, fwidth(edgeCoord));
          float borderMask = smoothstep(0.5 - edgeFw * 2.1, 0.5 - edgeFw * 0.4, edgeCoord);
          vec3 col = mix(uColor, uLineColor, lineMask * 0.22);
          col = mix(col, mix(uColor, uLineColor, 0.35), borderMask * 0.85);
          float alpha = max(uOpacity + lineMask * 0.08, borderMask * 0.88);
          gl_FragColor = vec4(col, alpha);
          return;
        }

        // Infinite mode: smooth radial dissolve toward the horizon
        float radial = length(centered);
        float fade = smoothstep(0.5, 0.18, radial);
        if (fade <= 0.002) discard;

        vec3 col = mix(uColor, uLineColor, lineMask * 0.24);
        float alpha = (uOpacity + lineMask * 0.08) * fade;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * WebGL2 Surface Material combining:
 * - MathBox continuous Coordinate Space Bending (Cartesian / Spherical / Stereographic)
 * - Screen-space derivative `fwidth()` anti-aliased iso-contours
 * - Optional X/Y/Z Clipping Plane slice
 */
export function createBentSurfaceShaderMaterial(options: {
  zMin: number;
  zMax: number;
  dark: boolean;
  showContours: boolean;
  opacity?: number;
  wireframe?: boolean;
  coordSpace?: MathCoordSpace;
  coordBend?: number;
  clipEnabled?: boolean;
  clipAxis?: number;
  clipValue?: number;
  tintHex?: string;
}): THREE.ShaderMaterial {
  const {
    zMin,
    zMax,
    dark,
    showContours,
    opacity = 0.88,
    wireframe = false,
    coordSpace = 'cartesian-3d',
    coordBend = 0,
    clipEnabled = false,
    clipAxis = 2,
    clipValue = 0,
    tintHex,
  } = options;

  return new THREE.ShaderMaterial({
    transparent: true,
    wireframe,
    side: THREE.DoubleSide,
    uniforms: {
      uZMin: { value: zMin },
      uZMax: { value: Math.max(zMin + 1e-4, zMax) },
      uDark: { value: dark ? 1.0 : 0.0 },
      uShowContours: { value: showContours ? 1.0 : 0.0 },
      uContourCount: { value: 12.0 },
      uOpacity: { value: opacity },
      uLightDir: { value: new THREE.Vector3(0.55, 0.78, 0.42).normalize() },
      uCoordMode: { value: coordSpaceToMode(coordSpace) },
      uCoordBend: { value: coordBend },
      uIs3dView: { value: 1.0 },
      uClipEnabled: { value: clipEnabled ? 1.0 : 0.0 },
      uClipAxis: { value: clipAxis },
      uClipValue: { value: clipValue },
      uTint: { value: new THREE.Color(tintHex ?? '#0ea5e9') },
      uUseTint: { value: tintHex ? 0.22 : 0.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aRawZ;
      varying vec3 vWorldPos;
      varying vec3 vViewPos;
      varying float vRawZ;
      varying vec3 vMathPos;

      ${GLSL_COORD_BEND_CHUNK}

      void main() {
        vMathPos = position;
        vRawZ = aRawZ;
        vec3 bent = applyMathCoordBend(position, 0.0);
        vWorldPos = bent;
        vec4 mvPos = modelViewMatrix * vec4(bent, 1.0);
        vViewPos = -mvPos.xyz;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uZMin;
      uniform float uZMax;
      uniform float uDark;
      uniform float uShowContours;
      uniform float uContourCount;
      uniform float uOpacity;
      uniform vec3 uLightDir;
      uniform float uClipEnabled;
      uniform int uClipAxis;
      uniform float uClipValue;
      uniform vec3 uTint;
      uniform float uUseTint;

      varying vec3 vWorldPos;
      varying vec3 vViewPos;
      varying float vRawZ;
      varying vec3 vMathPos;

      vec3 scientificColormap(float t, float dark) {
        float x = clamp(t, 0.0, 1.0);
        vec3 c0 = mix(vec3(0.14, 0.24, 0.56), vec3(0.11, 0.22, 0.52), dark);
        vec3 c1 = mix(vec3(0.06, 0.52, 0.68), vec3(0.08, 0.58, 0.72), dark);
        vec3 c2 = mix(vec3(0.10, 0.72, 0.48), vec3(0.14, 0.76, 0.52), dark);
        vec3 c3 = mix(vec3(0.95, 0.64, 0.14), vec3(0.98, 0.68, 0.18), dark);
        if (x < 0.35) return mix(c0, c1, x / 0.35);
        if (x < 0.70) return mix(c1, c2, (x - 0.35) / 0.35);
        return mix(c2, c3, (x - 0.70) / 0.30);
      }

      void main() {
        if (uClipEnabled > 0.5) {
          float coord = uClipAxis == 0 ? vMathPos.x : (uClipAxis == 1 ? vMathPos.y : vMathPos.z);
          if (coord > uClipValue) discard;
        }

        float normZ = clamp((vRawZ - uZMin) / max(1e-5, uZMax - uZMin), 0.0, 1.0);
        vec3 baseCol = mix(scientificColormap(normZ, uDark), uTint, uUseTint);

        // Compute analytic screen-space normal so bent surfaces shade accurately without CPU normal recompute!
        vec3 dpdx = dFdx(vViewPos);
        vec3 dpdy = dFdy(vViewPos);
        vec3 N = normalize(cross(dpdx, dpdy));
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(vViewPos);
        vec3 L = normalize(uLightDir);
        vec3 H = normalize(L + V);

        float diff = max(dot(N, L), 0.0);
        float spec = pow(max(dot(N, H), 0.0), 28.0) * 0.18;
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.4) * 0.12;
        vec3 shaded = baseCol * (0.48 + 0.56 * diff) + vec3(spec) + vec3(0.55, 0.80, 1.0) * fresnel;

        if (uShowContours > 0.5) {
          float level = normZ * uContourCount;
          float df = fwidth(level);
          float distToLine = abs(fract(level - 0.5) - 0.5) / max(df, 1e-4);
          float lineAlpha = 1.0 - smoothstep(0.65, 1.45, distToLine);
          vec3 lineColor = uDark > 0.5 ? vec3(0.06, 0.09, 0.15) : vec3(1.0, 1.0, 1.0);
          shaded = mix(shaded, lineColor, lineAlpha * 0.42);
        }

        gl_FragColor = vec4(shaded, uOpacity);
      }
    `,
  });
}
