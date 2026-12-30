import * as T from 'three';
import type { SectionPoint } from '../solvers/surface-analysis';
import type { Vec3 } from '../solvers/multivariable';
import {
  formatCageTick,
  type CageGeometrySpec,
  type CageHudAnchor,
  type CageOrientation,
} from './surface-cage';

export type EmbeddedSliceMode = 'fusion' | 'wall' | 'curtain' | 'off';

export interface EmbeddedSliceSpec {
  /** 0 = along x (fixed y), 1 = along y (fixed x), 2 = directional angle θ */
  axis: 0 | 1 | 2;
  angleDeg: number;
  probe: Vec3 | null;
  points: SectionPoint[];
  color: string;
  valueLabel: string;
  slopeLabel: string;
  mode: EmbeddedSliceMode;
}

export interface EmbeddedSliceTelemetry {
  axisLabel: string;
  color: string;
  value: number | null;
  valueRange: [number, number] | null;
  slopeLabel: string;
  slope: number | null;
  slopeRange: [number, number] | null;
  stationary: boolean;
}

export interface EmbeddedWallHitTarget {
  meshes: T.Mesh[];
  /** Plane in Three.js plotted space for smooth drag continuation */
  worldPlane: T.Plane;
  /** Origin of plane center in Three.js plotted space */
  center: T.Vector3;
  /** Unit vector pointing toward UV +u (screen-right) */
  right: T.Vector3;
  /** Physical width of the 2D wall plane in Three.js plotted space */
  width: number;
  /** Subtle highlight outline toggled on hover */
  hoverOutline: T.Line | null;
  /** Inverse UV -> data point resolver */
  pickAtUvX: (uvX: number) => Vec3 | null;
}

export interface WallBasis {
  right: T.Vector3;
  up: T.Vector3;
  normal: T.Vector3;
  quaternion: T.Quaternion;
}

/**
 * Shared architectural standoff gap (in plotted Three.js scene units) separating the
 * 3D coordinate cage from the detached 2D cross-section projection plane.
 */
export function computeSliceWallStandoff(
  cage: CageGeometrySpec,
  axis: 0 | 1 | 2,
): number {
  const wX = Math.max(1e-5, cage.plotMax.x - cage.plotMin.x);
  const wY = Math.max(1e-5, cage.plotMax.y - cage.plotMin.y);
  if (axis === 0) return wY * 0.27;
  if (axis === 1) return wX * 0.27;
  return Math.max(wX, wY) * 0.25;
}

/**
 * Computes the minimum outward offset distance from the cage center along an arbitrary
 * unit horizontal outward normal (-inwardNormal) so an angled 2D plane is mathematically
 * guaranteed to clear EVERY corner of the 3D coordinate box by `standoffGap`.
 */
export function computeDiagonalClearanceDistance(
  cage: CageGeometrySpec,
  outwardNormal: Vec3,
): number {
  const halfX = Math.max(1e-5, cage.plotMax.x - cage.plotMin.x) * 0.5;
  const halfY = Math.max(1e-5, cage.plotMax.y - cage.plotMin.y) * 0.5;
  const boxSupport =
    Math.abs(outwardNormal[0]) * halfX + Math.abs(outwardNormal[1]) * halfY;
  return boxSupport + computeSliceWallStandoff(cage, 2);
}

/**
 * Computes an orthonormal right-handed plane basis facing `inwardNormal` (pointing toward camera)
 * with world +Z as vertical UP, guaranteeing consistent left-to-right orientation from every angle.
 */
export function computeWallBasis(inwardNormal: Vec3): WallBasis {
  const normal = new T.Vector3(inwardNormal[0], inwardNormal[1], 0).normalize();
  const up = new T.Vector3(0, 0, 1);
  const right = new T.Vector3(-normal.y, normal.x, 0).normalize();
  const basis = new T.Matrix4().makeBasis(right, up, normal);
  const quaternion = new T.Quaternion().setFromRotationMatrix(basis);
  return { right, up, normal, quaternion };
}

/**
 * Maps a sample along the active slice to normalized horizontal UV u ∈ [0, 1]
 * on the detached 2D projection plane so 3D data points project 1:1 across the gap.
 */
export function sampleToWallU(
  sample: SectionPoint,
  slice: EmbeddedSliceSpec,
  cage: CageGeometrySpec,
  wallRight: T.Vector3,
  tRange: [number, number],
): number | null {
  if (!sample.point) return null;
  if (slice.axis === 0) {
    const [xMin, xMax] = [cage.cageMin[0], cage.cageMax[0]];
    const raw = (sample.point[0] - xMin) / Math.max(xMax - xMin, 1e-9);
    return wallRight.x >= 0 ? raw : 1 - raw;
  }
  if (slice.axis === 1) {
    const [yMin, yMax] = [cage.cageMin[1], cage.cageMax[1]];
    const raw = (sample.point[1] - yMin) / Math.max(yMax - yMin, 1e-9);
    return wallRight.y >= 0 ? raw : 1 - raw;
  }
  const [tMin, tMax] = tRange;
  const raw = (sample.t - tMin) / Math.max(tMax - tMin, 1e-9);
  const rad = (slice.angleDeg * Math.PI) / 180;
  const align = wallRight.x * Math.cos(rad) + wallRight.y * Math.sin(rad);
  return align >= 0 ? raw : 1 - raw;
}

/**
 * Inverse mapping: converts a normalized Raycaster hit `uvX ∈ [0, 1]` on the detached
 * 3D 2D-projection plane back to the closest valid 3D sample point on the cross-section.
 */
export function pickPointFromWallUvX(
  uvX: number,
  slice: EmbeddedSliceSpec,
  cage: CageGeometrySpec,
  wallRight: T.Vector3,
  tRangeOverride?: [number, number],
): Vec3 | null {
  const pts = slice.points;
  if (!pts.length) return null;
  const uClamped = Math.max(0, Math.min(1, uvX));
  const tRange: [number, number] = tRangeOverride ?? [
    pts[0].t,
    pts[pts.length - 1].t,
  ];

  let bestPoint: Vec3 | null = null;
  let bestDist = Infinity;
  for (const sp of pts) {
    if (!sp.point) continue;
    const u = sampleToWallU(sp, slice, cage, wallRight, tRange);
    if (u === null) continue;
    const dist = Math.abs(u - uClamped);
    if (dist < bestDist) {
      bestDist = dist;
      bestPoint = sp.point;
    }
  }
  return bestPoint;
}

/**
 * Computes crisp institutional telemetry numbers for the viewport top-left Bloomberg readout strip.
 */
export function computeSliceTelemetry(
  slice: EmbeddedSliceSpec | null | undefined,
): EmbeddedSliceTelemetry | null {
  if (!slice || slice.mode === 'off' || !slice.points.length) return null;
  let valLo = Infinity;
  let valHi = -Infinity;
  let slpLo = Infinity;
  let slpHi = -Infinity;
  let cursorSample: SectionPoint | null = null;
  let bestT = Infinity;

  for (const sp of slice.points) {
    if (sp.point) {
      const z = sp.point[2];
      if (Number.isFinite(z)) {
        if (z < valLo) valLo = z;
        if (z > valHi) valHi = z;
      }
      if (Math.abs(sp.t) < bestT) {
        bestT = Math.abs(sp.t);
        cursorSample = sp;
      }
    }
    if (sp.slope !== null && Number.isFinite(sp.slope)) {
      if (sp.slope < slpLo) slpLo = sp.slope;
      if (sp.slope > slpHi) slpHi = sp.slope;
    }
  }

  const value = slice.probe?.[2] ?? cursorSample?.point?.[2] ?? null;
  const slope = cursorSample?.slope ?? null;
  return {
    axisLabel: slice.valueLabel,
    color: slice.color,
    value: value !== null && Number.isFinite(value) ? value : null,
    valueRange:
      Number.isFinite(valLo) && Number.isFinite(valHi) ? [valLo, valHi] : null,
    slopeLabel: slice.slopeLabel,
    slope: slope !== null && Number.isFinite(slope) ? slope : null,
    slopeRange:
      Number.isFinite(slpLo) && Number.isFinite(slpHi) ? [slpLo, slpHi] : null,
    stationary:
      slope !== null && Number.isFinite(slope) && Math.abs(slope) < 0.04,
  };
}

/**
 * Clips a horizontal line passing through (x0, y0) in direction (cos θ, sin θ)
 * strictly inside the 2D bounding box [xMin, xMax] × [yMin, yMax].
 */
export function clipLineToCageXY(
  x0: number,
  y0: number,
  cosA: number,
  sinA: number,
  cage: CageGeometrySpec,
): {
  start: [number, number];
  end: [number, number];
  tMin: number;
  tMax: number;
} | null {
  const [xMin, yMin] = cage.cageMin;
  const [xMax, yMax] = cage.cageMax;
  let lo = -Infinity;
  let hi = Infinity;
  for (const [d, p, mn, mx] of [
    [cosA, x0, xMin, xMax],
    [sinA, y0, yMin, yMax],
  ] as const) {
    if (Math.abs(d) < 1e-12) {
      if (p < mn - 1e-9 || p > mx + 1e-9) return null;
      continue;
    }
    const a = (mn - p) / d;
    const b = (mx - p) / d;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return null;
  return {
    start: [x0 + lo * cosA, y0 + lo * sinA],
    end: [x0 + hi * cosA, y0 + hi * sinA],
    tMin: lo,
    tMax: hi,
  };
}

function buildVectorStroke(
  segments: Array<[T.Vector3, T.Vector3]>,
  color: string,
  radius: number,
  opacity = 1,
  renderOrder = 3,
): T.InstancedMesh | null {
  if (!segments.length) return null;
  const mesh = new T.InstancedMesh(
    new T.CylinderGeometry(radius, radius, 1, 6),
    new T.MeshBasicMaterial({
      color,
      transparent: opacity < 0.99,
      opacity,
      depthWrite: false,
    }),
    segments.length,
  );
  const dummy = new T.Object3D();
  const upAxis = new T.Vector3(0, 1, 0);
  const dir = new T.Vector3();
  segments.forEach(([a, b], idx) => {
    dir.subVectors(b, a);
    const len = dir.length();
    if (len < 1e-7) {
      dummy.scale.set(0, 0, 0);
    } else {
      dummy.position.lerpVectors(a, b, 0.5);
      dummy.scale.set(1, len, 1);
      dummy.quaternion.setFromUnitVectors(upAxis, dir.divideScalar(len));
    }
    dummy.updateMatrix();
    mesh.setMatrixAt(idx, dummy.matrix);
  });
  mesh.renderOrder = renderOrder;
  return mesh;
}

function buildArchitecturalRibbon(
  quads: Array<{
    topA: T.Vector3;
    topB: T.Vector3;
    botA: T.Vector3;
    botB: T.Vector3;
    mathZA: number;
    mathZB: number;
    datumZ: number;
  }>,
  color: string,
  zStep: number,
  topAlpha: number,
  botAlpha: number,
  showRulings: boolean,
  renderOrder = 1,
): T.Mesh | null {
  if (!quads.length) return null;
  const positions: number[] = [];
  const fracs: number[] = [];
  const mathZs: number[] = [];
  const indices: number[] = [];

  for (const q of quads) {
    const base = positions.length / 3;
    positions.push(
      q.topA.x,
      q.topA.y,
      q.topA.z,
      q.topB.x,
      q.topB.y,
      q.topB.z,
      q.botA.x,
      q.botA.y,
      q.botA.z,
      q.botB.x,
      q.botB.y,
      q.botB.z,
    );
    fracs.push(1, 1, 0, 0);
    mathZs.push(q.mathZA, q.mathZB, q.datumZ, q.datumZ);
    indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  }

  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aFrac', new T.Float32BufferAttribute(fracs, 1));
  geo.setAttribute('aMathZ', new T.Float32BufferAttribute(mathZs, 1));
  geo.setIndex(indices);

  const mat = new T.ShaderMaterial({
    uniforms: {
      uColor: { value: new T.Color(color) },
      uTopAlpha: { value: topAlpha },
      uBotAlpha: { value: botAlpha },
      uZStep: { value: Math.max(zStep, 1e-6) },
      uShowRulings: { value: showRulings ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aFrac;
      attribute float aMathZ;
      varying float vFrac;
      varying float vMathZ;
      void main() {
        vFrac = aFrac;
        vMathZ = aMathZ;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTopAlpha;
      uniform float uBotAlpha;
      uniform float uZStep;
      uniform float uShowRulings;
      varying float vFrac;
      varying float vMathZ;
      void main() {
        float grad = mix(uBotAlpha, uTopAlpha, pow(clamp(vFrac, 0.0, 1.0), 1.55));
        float ruling = 0.0;
        if (uShowRulings > 0.5) {
          float s = vMathZ / uZStep;
          float d = abs(fract(s - 0.5) - 0.5);
          float fw = max(fwidth(s), 1e-5);
          ruling = (1.0 - smoothstep(0.6 * fw, 1.5 * fw, d)) * 0.13;
        }
        vec3 finalCol = mix(uColor, vec3(0.95, 0.97, 1.0), ruling * 1.4);
        gl_FragColor = vec4(finalCol, grad + ruling);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
  });

  const mesh = new T.Mesh(geo, mat);
  mesh.renderOrder = renderOrder;
  return mesh;
}

function addDottedBridge(
  group: T.Group,
  a: T.Vector3,
  b: T.Vector3,
  color: string | number,
  opacity: number,
  dash = 0.024,
) {
  const geo = new T.BufferGeometry().setFromPoints([a, b]);
  const mat = new T.LineDashedMaterial({
    color,
    dashSize: dash,
    gapSize: dash * 1.15,
    transparent: true,
    opacity,
    depthWrite: false,
  });
  const line = new T.Line(geo, mat);
  line.computeLineDistances();
  line.renderOrder = 1;
  group.add(line);
}

/**
 * Pure-vector detached 2D cross-section projection plane cleanly separated from the
 * 3D coordinate cage by an intentional architectural standoff gap.
 * Includes its own recessed matte drafting grid, `f` elevation silhouette + vector curve,
 * Bloomberg dual-axis dashed `f'` derivative curve + quiet right-edge ticks, and dotted
 * corner tie-lines bridging the gap back to the 3D coordinate cage.
 */
function buildDetached2DProjectionPlane(
  slice: EmbeddedSliceSpec,
  cage: CageGeometrySpec,
  orient: CageOrientation,
  project: (p: Vec3) => T.Vector3,
  spec: {
    /** World-space plotted corner anchors on the detached plane (bottom-left, bottom-right, top-right, top-left in data ordering) */
    p00: T.Vector3;
    p10: T.Vector3;
    p11: T.Vector3;
    p01: T.Vector3;
    /** Optional 4 corresponding anchor corners on the 3D cage wall/cut to draw subtle dotted gap bridges */
    cageBridgeFrom?: [T.Vector3, T.Vector3, T.Vector3, T.Vector3];
    /** Maps a SectionPoint (with non-null .point) to plotted 3D position on this detached plane */
    projectPointOnPlane: (sp: SectionPoint, zOverride?: number) => T.Vector3;
    /** Maps a horizontal fraction u ∈ [0,1] along (p00 -> p10) and a math z to plotted 3D position */
    projectFracZOnPlane: (frac01: number, zVal: number) => T.Vector3;
    /** Optional horizontal grid tick fractions in [0, 1] matching cage ticks */
    hTickFracs: number[];
    /** Unit inward normal facing the camera */
    inwardNormal: Vec3;
    /** Direction sign of (p10 - p00) relative to positive derivative direction (+x, +y, or +u) */
    tangentDirSign: 1 | -1;
    /** Physical math span corresponding to (p00 -> p10) for accurate 2D tangent slope */
    mathSpanHorizontal: number;
    tRangeOverride?: [number, number];
  },
  isDark: boolean,
): {
  group: T.Group;
  hitTarget: EmbeddedWallHitTarget;
  slopeAnchors: CageHudAnchor[];
} {
  const group = new T.Group();
  const slopeAnchors: CageHudAnchor[] = [];
  const pts = slice.points;

  const [zMin, zMax] = [cage.cageMin[2], cage.cageMax[2]];
  const zSpan = Math.max(zMax - zMin, 1e-6);
  const floorZ = orient.floorZ < 0 ? zMin : zMax;
  const datumZ = zMin <= 0 && zMax >= 0 ? 0 : floorZ;

  const { p00, p10, p11, p01, inwardNormal } = spec;
  const basis = computeWallBasis(inwardNormal);

  const planeCenter = new T.Vector3().addVectors(p00, p11).multiplyScalar(0.5);
  const planeWidth = p00.distanceTo(p10);
  const planeHeight = p00.distanceTo(p01);

  // 1. Subtle recessed matte architectural drafting sheet (visually separate from the 3D cage!)
  const sheetFill = new T.Mesh(
    new T.PlaneGeometry(planeWidth, planeHeight),
    new T.MeshBasicMaterial({
      color: isDark ? 0x10161e : 0xf2f5f9,
      transparent: true,
      opacity: isDark ? 0.56 : 0.74,
      side: T.DoubleSide,
      depthWrite: false,
    }),
  );
  sheetFill.position.copy(planeCenter);
  sheetFill.quaternion.copy(basis.quaternion);
  sheetFill.renderOrder = -2;
  group.add(sheetFill);

  // Crisp architectural frame border around the detached 2D plane + slim colored top rule
  const frameColor = isDark ? 0x566575 : 0x7b8b9c;
  const frameBorder = new T.Line(
    new T.BufferGeometry().setFromPoints([p00, p10, p11, p01, p00]),
    new T.LineBasicMaterial({
      color: frameColor,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    }),
  );
  frameBorder.renderOrder = 0;
  group.add(frameBorder);

  const topAccent = new T.Line(
    new T.BufferGeometry().setFromPoints([p01, p11]),
    new T.LineBasicMaterial({
      color: slice.color,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    }),
  );
  topAccent.renderOrder = 1;
  group.add(topAccent);

  // Internal 2D drafting grid aligned with 3D cage Z-ticks & horizontal ticks
  const gridCoords: number[] = [];
  const gridOffset = basis.normal.clone().multiplyScalar(0.002);
  for (const zv of cage.ticks.z.major) {
    const a = spec.projectFracZOnPlane(0, zv).add(gridOffset);
    const b = spec.projectFracZOnPlane(1, zv).add(gridOffset);
    gridCoords.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }
  for (const frac of spec.hTickFracs) {
    const a = spec.projectFracZOnPlane(frac, zMin).add(gridOffset);
    const b = spec.projectFracZOnPlane(frac, zMax).add(gridOffset);
    gridCoords.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }
  if (gridCoords.length > 0) {
    const gGeo = new T.BufferGeometry();
    gGeo.setAttribute('position', new T.Float32BufferAttribute(gridCoords, 3));
    const gLines = new T.LineSegments(
      gGeo,
      new T.LineBasicMaterial({
        color: isDark ? 0x5c6d7e : 0x8ea0b2,
        transparent: true,
        opacity: isDark ? 0.22 : 0.24,
        depthWrite: false,
      }),
    );
    gLines.renderOrder = -1;
    group.add(gLines);
  }

  // Emphasized z = 0 datum line on the detached 2D sheet
  if (zMin <= 0 && zMax >= 0) {
    const za = spec.projectFracZOnPlane(0, 0).add(gridOffset);
    const zb = spec.projectFracZOnPlane(1, 0).add(gridOffset);
    const zZeroLine = new T.Line(
      new T.BufferGeometry().setFromPoints([za, zb]),
      new T.LineBasicMaterial({
        color: isDark ? 0x8ea4b8 : 0x526577,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      }),
    );
    zZeroLine.renderOrder = 0;
    group.add(zZeroLine);
  }

  // 2. Whisper-thin dotted architectural corner tie-lines spanning the empty standoff gap!
  if (spec.cageBridgeFrom) {
    const toCorners = [p00, p10, p11, p01];
    const tieColor = isDark ? 0x627385 : 0x8092a4;
    for (let i = 0; i < 4; i++) {
      addDottedBridge(
        group,
        spec.cageBridgeFrom[i],
        toCorners[i],
        tieColor,
        0.34,
        0.022,
      );
    }
  }

  // 3. Invisible Raycaster hit plane + hover outline for direct 3D dragging
  const hitMesh = new T.Mesh(
    new T.PlaneGeometry(planeWidth, planeHeight),
    new T.MeshBasicMaterial({ visible: false, side: T.DoubleSide }),
  );
  hitMesh.position.copy(planeCenter);
  hitMesh.quaternion.copy(basis.quaternion);
  group.add(hitMesh);

  const hoverOutline = new T.Line(
    new T.BufferGeometry().setFromPoints([p00, p10, p11, p01, p00]),
    new T.LineBasicMaterial({
      color: slice.color,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    }),
  );
  hoverOutline.visible = false;
  hoverOutline.renderOrder = 4;
  group.add(hoverOutline);

  // 4. Series 1: Pure-vector Elevation Silhouette (`f`) + Razor-Sharp Vector Curve
  const fgOffset = basis.normal.clone().multiplyScalar(0.005);
  const heightQuads: Parameters<typeof buildArchitecturalRibbon>[0] = [];
  const heightSegs: Array<[T.Vector3, T.Vector3]> = [];

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (b.gap || !a.point || !b.point) continue;
    const pTopA = spec.projectPointOnPlane(a).add(fgOffset);
    const pTopB = spec.projectPointOnPlane(b).add(fgOffset);
    const pBotA = spec.projectPointOnPlane(a, datumZ).add(fgOffset);
    const pBotB = spec.projectPointOnPlane(b, datumZ).add(fgOffset);

    heightQuads.push({
      topA: pTopA,
      topB: pTopB,
      botA: pBotA,
      botB: pBotB,
      mathZA: a.point[2],
      mathZB: b.point[2],
      datumZ,
    });
    heightSegs.push([pTopA, pTopB]);
  }

  const silhouette = buildArchitecturalRibbon(
    heightQuads,
    slice.color,
    cage.ticks.z.step,
    isDark ? 0.2 : 0.17,
    0.015,
    true,
    1,
  );
  if (silhouette) group.add(silhouette);

  const curveBars = buildVectorStroke(heightSegs, slice.color, 0.0038, 0.96, 3);
  if (curveBars) group.add(curveBars);

  // 5. Series 2: Secondary-Axis First Derivative (`fₓ / fᵧ / Dᵤf`) on the Detached 2D Plane
  const finiteSlopes = pts
    .map((p) => p.slope)
    .filter((s): s is number => s !== null && Number.isFinite(s));

  let mapSlopeToZ: ((s: number) => number) | null = null;
  const slopeColor = isDark ? '#d8e1ec' : '#3a4a5c';

  if (finiteSlopes.length >= 2) {
    const rawLo = Math.min(...finiteSlopes);
    const rawHi = Math.max(...finiteSlopes);
    const sPad = Math.max((rawHi - rawLo) * 0.12, 0.12);
    const sMin = Math.min(rawLo, 0) - sPad;
    const sMax = Math.max(rawHi, 0) + sPad;
    const sSpan = Math.max(sMax - sMin, 1e-6);

    const zBot = zMin + zSpan * 0.1;
    const zTop = zMax - zSpan * 0.1;
    mapSlopeToZ = (s: number) => zBot + ((s - sMin) / sSpan) * (zTop - zBot);

    if (sMin <= 0 && sMax >= 0) {
      const zZeroSlope = mapSlopeToZ(0);
      addDottedBridge(
        group,
        spec.projectFracZOnPlane(0, zZeroSlope).add(fgOffset),
        spec.projectFracZOnPlane(1, zZeroSlope).add(fgOffset),
        slopeColor,
        0.34,
        0.022,
      );
    }

    const slopePoints: T.Vector3[] = [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (
        b.gap ||
        !a.point ||
        !b.point ||
        a.slope === null ||
        b.slope === null ||
        !Number.isFinite(a.slope) ||
        !Number.isFinite(b.slope)
      ) {
        continue;
      }
      slopePoints.push(
        spec.projectPointOnPlane(a, mapSlopeToZ(a.slope)).add(fgOffset),
        spec.projectPointOnPlane(b, mapSlopeToZ(b.slope)).add(fgOffset),
      );
    }
    if (slopePoints.length >= 2) {
      const slopeLine = new T.LineSegments(
        new T.BufferGeometry().setFromPoints(slopePoints),
        new T.LineDashedMaterial({
          color: slopeColor,
          dashSize: 0.036,
          gapSize: 0.02,
          transparent: true,
          opacity: isDark ? 0.82 : 0.8,
          depthWrite: false,
        }),
      );
      slopeLine.computeLineDistances();
      slopeLine.renderOrder = 3;
      group.add(slopeLine);
    }

    // Quiet secondary-axis `f'` ticks cleanly outside the screen-right vertical edge of the detached sheet
    const startDot = p00.clone().sub(planeCenter).dot(basis.right);
    const rightFrac = startDot >= 0 ? 0 : 1;
    const edgeOutOffset = basis.right.clone().multiplyScalar(0.095);

    const pushSlopeTick = (id: string, text: string, sVal: number) => {
      const worldPos = spec
        .projectFracZOnPlane(rightFrac, mapSlopeToZ!(sVal))
        .add(fgOffset)
        .add(edgeOutOffset);
      slopeAnchors.push({
        id,
        text,
        worldPos,
        role: 'slopeTick',
        axis: 'slope',
      });
    };
    pushSlopeTick('st-hi', `f' ${formatCageTick(rawHi)}`, rawHi);
    if (rawLo < -0.05 && rawHi > 0.05) {
      pushSlopeTick('st-zero', `f' 0`, 0);
    }
    pushSlopeTick('st-lo', `f' ${formatCageTick(rawLo)}`, rawLo);
  }

  // 6. Probe vertical crosshair hairline, 2D `f` ring, 2D tangent slope & `f'` diamond marker
  let cursorSample: SectionPoint | null = null;
  let bestT = Infinity;
  for (const sp of pts) {
    if (sp.point && Math.abs(sp.t) < bestT) {
      bestT = Math.abs(sp.t);
      cursorSample = sp;
    }
  }

  if (cursorSample?.point) {
    const cz = slice.probe?.[2] ?? cursorSample.point[2];
    const pCurBot = spec.projectPointOnPlane(cursorSample, zMin).add(fgOffset);
    const pCurTop = spec.projectPointOnPlane(cursorSample, zMax).add(fgOffset);
    addDottedBridge(
      group,
      pCurBot,
      pCurTop,
      isDark ? '#dce5ef' : '#283645',
      0.52,
      0.025,
    );

    const pF = spec.projectPointOnPlane(cursorSample, cz).add(fgOffset);

    // For diagonal detached plane, shoot a clean horizontal projection beam from 3D probe P across the gap to pF!
    if (slice.axis === 2 && slice.probe) {
      addDottedBridge(
        group,
        project(slice.probe),
        pF,
        slice.color,
        0.78,
        0.028,
      );
    }

    const fDot = new T.Mesh(
      new T.CircleGeometry(0.017, 18),
      new T.MeshBasicMaterial({
        color: isDark ? 0xf8fafc : 0xffffff,
        side: T.DoubleSide,
        depthTest: false,
      }),
    );
    fDot.position.copy(pF);
    fDot.quaternion.copy(basis.quaternion);
    fDot.renderOrder = 5;
    group.add(fDot);

    const fRing = new T.Mesh(
      new T.RingGeometry(0.017, 0.027, 20),
      new T.MeshBasicMaterial({
        color: slice.color,
        side: T.DoubleSide,
        depthTest: false,
      }),
    );
    fRing.position.copy(pF);
    fRing.quaternion.copy(basis.quaternion);
    fRing.renderOrder = 5;
    group.add(fRing);

    if (cursorSample.slope !== null && Number.isFinite(cursorSample.slope)) {
      const planeRightUnit = new T.Vector3().subVectors(p10, p00).normalize();
      const duFrac = 0.11;
      const dt = duFrac * spec.mathSpanHorizontal * spec.tangentDirSign;
      const dz = cursorSample.slope * dt;
      const zScalePlotted = planeHeight / zSpan;
      const stepH = planeRightUnit.clone().multiplyScalar(duFrac * planeWidth);
      const stepV = new T.Vector3(0, 0, dz * zScalePlotted);

      const pTa = pF.clone().sub(stepH).sub(stepV);
      const pTb = pF.clone().add(stepH).add(stepV);
      pTa.z = Math.max(p00.z, Math.min(p01.z, pTa.z));
      pTb.z = Math.max(p00.z, Math.min(p01.z, pTb.z));

      const tanLine = new T.Line(
        new T.BufferGeometry().setFromPoints([pTa, pTb]),
        new T.LineBasicMaterial({
          color: isDark ? '#f2d388' : '#9a5b13',
          transparent: true,
          opacity: 0.88,
          depthWrite: false,
        }),
      );
      tanLine.renderOrder = 4;
      group.add(tanLine);

      if (mapSlopeToZ) {
        const pS = spec
          .projectPointOnPlane(cursorSample, mapSlopeToZ(cursorSample.slope))
          .add(fgOffset);
        const sDiamond = new T.Mesh(
          new T.CircleGeometry(0.017, 4),
          new T.MeshBasicMaterial({
            color: slopeColor,
            side: T.DoubleSide,
            depthTest: false,
          }),
        );
        sDiamond.position.copy(pS);
        sDiamond.quaternion.copy(basis.quaternion);
        sDiamond.renderOrder = 5;
        group.add(sDiamond);
      }
    }
  }

  const worldPlane = new T.Plane().setFromNormalAndCoplanarPoint(
    basis.normal,
    planeCenter,
  );

  return {
    group,
    slopeAnchors,
    hitTarget: {
      meshes: [hitMesh],
      worldPlane,
      center: planeCenter,
      right: basis.right,
      width: planeWidth,
      hoverOutline,
      pickAtUvX: (uvX: number) =>
        pickPointFromWallUvX(
          uvX,
          slice,
          cage,
          basis.right,
          spec.tRangeOverride,
        ),
    },
  };
}

/**
 * Clean architectural vertical slice cutting through the 3D surface at probe P
 * (`f` datum curtain + floor intersection trace only — zero cluttered text or slope lines on the surface!).
 */
function buildInSurfaceArchitecturalCut(
  slice: EmbeddedSliceSpec,
  cage: CageGeometrySpec,
  orient: CageOrientation,
  project: (p: Vec3) => T.Vector3,
  isDark: boolean,
): T.Group {
  const group = new T.Group();
  const pts = slice.points;
  if (!pts.length || !slice.probe) return group;

  const [zMin, zMax] = [cage.cageMin[2], cage.cageMax[2]];
  const floorZ = orient.floorZ < 0 ? zMin : zMax;
  const datumZ = zMin <= 0 && zMax >= 0 ? 0 : floorZ;

  const quads: Parameters<typeof buildArchitecturalRibbon>[0] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (b.gap || !a.point || !b.point) continue;
    quads.push({
      topA: project(a.point),
      topB: project(b.point),
      botA: project([a.point[0], a.point[1], datumZ]),
      botB: project([b.point[0], b.point[1], datumZ]),
      mathZA: a.point[2],
      mathZB: b.point[2],
      datumZ,
    });
  }
  const curtain = buildArchitecturalRibbon(
    quads,
    slice.color,
    cage.ticks.z.step,
    isDark ? 0.18 : 0.15,
    0.014,
    true,
    1,
  );
  if (curtain) group.add(curtain);

  const [x0, y0] = slice.probe;
  const rad = (slice.angleDeg * Math.PI) / 180;
  const cosA = slice.axis === 0 ? 1 : slice.axis === 1 ? 0 : Math.cos(rad);
  const sinA = slice.axis === 0 ? 0 : slice.axis === 1 ? 1 : Math.sin(rad);
  const clipped = clipLineToCageXY(x0, y0, cosA, sinA, cage);
  if (clipped) {
    const floorTrace = new T.Line(
      new T.BufferGeometry().setFromPoints([
        project([clipped.start[0], clipped.start[1], floorZ]),
        project([clipped.end[0], clipped.end[1], floorZ]),
      ]),
      new T.LineBasicMaterial({
        color: slice.color,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      }),
    );
    floorTrace.renderOrder = 1;
    group.add(floorTrace);
  }

  return group;
}

/**
 * Builds the complete Separated Architectural 2D-in-3D Slice Assembly:
 * - Inside the 3D surface at probe P: subtle translucent datum curtain + floor trace (when mode is 'fusion' or 'curtain')
 * - Outside the far side of the 3D coordinate cage, separated by a crisp intentional standoff gap:
 *   pure-vector 2D projection plane (`f` + `f'`) with aligned internal grid, dotted gap tie-bridges,
 *   and full 3D Raycaster drag-scrubbing! Zero overlap with the 3D surface or cage walls.
 */
export function buildEmbeddedSliceAssembly(
  slice: EmbeddedSliceSpec,
  cage: CageGeometrySpec,
  orient: CageOrientation,
  project: (p: Vec3) => T.Vector3,
  cameraPos: Vec3,
  isDark: boolean,
): {
  group: T.Group;
  hitTarget: EmbeddedWallHitTarget | null;
  slopeAnchors: CageHudAnchor[];
} {
  const group = new T.Group();
  if (slice.mode === 'off' || !slice.points.length) {
    return { group, hitTarget: null, slopeAnchors: [] };
  }

  // 1. In-surface architectural slice curtain (clean, zero floating labels on top of the surface!)
  if (slice.mode === 'fusion' || slice.mode === 'curtain') {
    group.add(
      buildInSurfaceArchitecturalCut(slice, cage, orient, project, isDark),
    );
  }

  if (slice.mode === 'curtain') {
    return { group, hitTarget: null, slopeAnchors: [] };
  }

  const [xMin, yMin, zMin] = cage.cageMin;
  const [xMax, yMax, zMax] = cage.cageMax;
  const xSpan = Math.max(xMax - xMin, 1e-6);
  const ySpan = Math.max(yMax - yMin, 1e-6);

  // 2A. Cardinal `沿 x` (axis === 0): detached behind the far XZ cage wall by `standoff`
  if (slice.axis === 0) {
    const wallY = orient.backY < 0 ? yMin : yMax;
    const standoff = computeSliceWallStandoff(cage, 0);
    const gapVec = new T.Vector3(0, orient.backY * standoff, 0);
    const c00 = project([xMin, wallY, zMin]);
    const c10 = project([xMax, wallY, zMin]);
    const c11 = project([xMax, wallY, zMax]);
    const c01 = project([xMin, wallY, zMax]);

    const hTickFracs = cage.ticks.x.major.map((xv) => (xv - xMin) / xSpan);
    const detached = buildDetached2DProjectionPlane(
      slice,
      cage,
      orient,
      project,
      {
        p00: c00.clone().add(gapVec),
        p10: c10.clone().add(gapVec),
        p11: c11.clone().add(gapVec),
        p01: c01.clone().add(gapVec),
        cageBridgeFrom: [c00, c10, c11, c01],
        projectPointOnPlane: (sp, zOvr) =>
          project([sp.point![0], wallY, zOvr ?? sp.point![2]]).add(gapVec),
        projectFracZOnPlane: (frac, zVal) =>
          project([xMin + frac * xSpan, wallY, zVal]).add(gapVec),
        hTickFracs,
        inwardNormal: [0, -orient.backY, 0],
        tangentDirSign: 1,
        mathSpanHorizontal: xSpan,
      },
      isDark,
    );
    group.add(detached.group);
    return {
      group,
      hitTarget: detached.hitTarget,
      slopeAnchors: detached.slopeAnchors,
    };
  }

  // 2B. Cardinal `沿 y` (axis === 1): detached behind the far YZ cage wall by `standoff`
  if (slice.axis === 1) {
    const wallX = orient.backX < 0 ? xMin : xMax;
    const standoff = computeSliceWallStandoff(cage, 1);
    const gapVec = new T.Vector3(orient.backX * standoff, 0, 0);
    const c00 = project([wallX, yMin, zMin]);
    const c10 = project([wallX, yMax, zMin]);
    const c11 = project([wallX, yMax, zMax]);
    const c01 = project([wallX, yMin, zMax]);

    const hTickFracs = cage.ticks.y.major.map((yv) => (yv - yMin) / ySpan);
    const detached = buildDetached2DProjectionPlane(
      slice,
      cage,
      orient,
      project,
      {
        p00: c00.clone().add(gapVec),
        p10: c10.clone().add(gapVec),
        p11: c11.clone().add(gapVec),
        p01: c01.clone().add(gapVec),
        cageBridgeFrom: [c00, c10, c11, c01],
        projectPointOnPlane: (sp, zOvr) =>
          project([wallX, sp.point![1], zOvr ?? sp.point![2]]).add(gapVec),
        projectFracZOnPlane: (frac, zVal) =>
          project([wallX, yMin + frac * ySpan, zVal]).add(gapVec),
        hTickFracs,
        inwardNormal: [-orient.backX, 0, 0],
        tangentDirSign: 1,
        mathSpanHorizontal: ySpan,
      },
      isDark,
    );
    group.add(detached.group);
    return {
      group,
      hitTarget: detached.hitTarget,
      slopeAnchors: detached.slopeAnchors,
    };
  }

  // 2C. Arbitrary `θ°` diagonal slice (axis === 2):
  // Detached CLEANLY OUTSIDE the far side of the entire 3D cage by `boxSupport + standoffGap`
  // so it NEVER collides with the cage OR 3D surface from any angle!
  if (!slice.probe) return { group, hitTarget: null, slopeAnchors: [] };
  const rad = (slice.angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const clipped = clipLineToCageXY(
    slice.probe[0],
    slice.probe[1],
    cosA,
    sinA,
    cage,
  );
  if (!clipped) return { group, hitTarget: null, slopeAnchors: [] };

  const candA: Vec3 = [-sinA, cosA, 0];
  const dotCam = candA[0] * cameraPos[0] + candA[1] * cameraPos[1];
  const inwardNormal: Vec3 = dotCam >= 0 ? candA : [-candA[0], -candA[1], 0];
  const outwardNormal: Vec3 = [-inwardNormal[0], -inwardNormal[1], 0];

  const clearDist = computeDiagonalClearanceDistance(cage, outwardNormal);
  const boxCenterPlotted = new T.Vector3()
    .addVectors(cage.plotMin, cage.plotMax)
    .multiplyScalar(0.5);

  const c00 = project([clipped.start[0], clipped.start[1], zMin]);
  const c10 = project([clipped.end[0], clipped.end[1], zMin]);
  const c11 = project([clipped.end[0], clipped.end[1], zMax]);
  const c01 = project([clipped.start[0], clipped.start[1], zMax]);

  // Project any cut point along outwardNormal onto the clearance plane (boxCenter + outwardNormal * clearDist)
  const outVec = new T.Vector3(outwardNormal[0], outwardNormal[1], 0);
  const targetSigned = boxCenterPlotted.dot(outVec) + clearDist;
  const shiftToDetached = (p: T.Vector3) => {
    const curSigned = p.dot(outVec);
    return p.clone().addScaledVector(outVec, targetSigned - curSigned);
  };

  const p00 = shiftToDetached(c00);
  const p10 = shiftToDetached(c10);
  const p11 = shiftToDetached(c11);
  const p01 = shiftToDetached(c01);
  const tSpan = Math.max(clipped.tMax - clipped.tMin, 1e-6);

  // 4 clean internal vertical grid divisions on the diagonal projection sheet
  const hTickFracs = [0.2, 0.4, 0.6, 0.8];

  const detached = buildDetached2DProjectionPlane(
    slice,
    cage,
    orient,
    project,
    {
      p00,
      p10,
      p11,
      p01,
      cageBridgeFrom: [c00, c10, c11, c01],
      projectPointOnPlane: (sp, zOvr) =>
        shiftToDetached(
          project([sp.point![0], sp.point![1], zOvr ?? sp.point![2]]),
        ),
      projectFracZOnPlane: (frac, zVal) => {
        const tx =
          clipped.start[0] + frac * (clipped.end[0] - clipped.start[0]);
        const ty =
          clipped.start[1] + frac * (clipped.end[1] - clipped.start[1]);
        return shiftToDetached(project([tx, ty, zVal]));
      },
      hTickFracs,
      inwardNormal,
      tangentDirSign: 1,
      mathSpanHorizontal: tSpan,
      tRangeOverride: [clipped.tMin, clipped.tMax],
    },
    isDark,
  );
  group.add(detached.group);
  return {
    group,
    hitTarget: detached.hitTarget,
    slopeAnchors: detached.slopeAnchors,
  };
}
