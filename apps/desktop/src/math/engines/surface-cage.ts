import * as T from 'three';
import { pickGeoGebraMajorStep } from '../scene-graph/math-ticks';
import type { Vec3 } from '../solvers/multivariable';
import {
  buildMergedDashedLineSegments,
  sharedThreeGeometryPool,
  type DashedSegmentInput,
} from '../../performance/gpu/three-batch-utils';

export interface AxisTickSpec {
  step: number;
  major: number[];
  minor: number[];
}

export interface CageGeometrySpec {
  dataMin: Vec3;
  dataMax: Vec3;
  cageMin: Vec3;
  cageMax: Vec3;
  plotMin: T.Vector3;
  plotMax: T.Vector3;
  ticks: {
    x: AxisTickSpec;
    y: AxisTickSpec;
    z: AxisTickSpec;
  };
}

export interface CageOrientation {
  /** Which X face is furthest from camera: -1 = minX, +1 = maxX */
  backX: -1 | 1;
  /** Which Y face is furthest from camera: -1 = minY, +1 = maxY */
  backY: -1 | 1;
  /** Which Z face acts as horizontal floor: -1 = minZ, +1 = maxZ */
  floorZ: -1 | 1;
  /** Screen-left open vertical corner for the Z tick rail */
  zCornerX: -1 | 1;
  zCornerY: -1 | 1;
}

export interface CageHudAnchor {
  id: string;
  text: string;
  worldPos: T.Vector3;
  role: 'tick' | 'axis' | 'probe' | 'slopeTick';
  axis: 'x' | 'y' | 'z' | 'slope';
  colorCss?: string;
}

export interface CagePalette {
  wallFill: number;
  wallOpacity: number;
  floorOpacity: number;
  frame: number;
  frameOpacity: number;
  railColor: number;
  railOpacity: number;
  majorGrid: number;
  majorOpacity: number;
  minorGrid: number;
  minorOpacity: number;
  zeroLine: number;
  zeroOpacity: number;
  tickNeedle: number;
  /** Restrained institutional semantic accents (only for active indicator notch / drop beam) */
  accentX: string;
  accentY: string;
  accentZ: string;
  dropPlumb: string;
}

export function getCagePalette(isDark: boolean): CagePalette {
  if (isDark) {
    return {
      wallFill: 0x0e1319,
      wallOpacity: 0.22,
      floorOpacity: 0.34,
      frame: 0x4b5764,
      frameOpacity: 0.62,
      railColor: 0x6c7a89,
      railOpacity: 0.9,
      majorGrid: 0x5c6a78,
      majorOpacity: 0.23,
      minorGrid: 0x434f5c,
      minorOpacity: 0.08,
      zeroLine: 0x8697a8,
      zeroOpacity: 0.42,
      tickNeedle: 0x7c8b9b,
      accentX: '#38a8e8',
      accentY: '#1fb88a',
      accentZ: '#f0bc69',
      dropPlumb: '#cbd5e1',
    };
  }
  return {
    wallFill: 0xedf1f6,
    wallOpacity: 0.38,
    floorOpacity: 0.5,
    frame: 0x8694a3,
    frameOpacity: 0.65,
    railColor: 0x526273,
    railOpacity: 0.88,
    majorGrid: 0x8d9cab,
    majorOpacity: 0.24,
    minorGrid: 0xaab6c2,
    minorOpacity: 0.1,
    zeroLine: 0x556677,
    zeroOpacity: 0.42,
    tickNeedle: 0x5b6c7d,
    accentX: '#0b74bd',
    accentY: '#0d8a64',
    accentZ: '#985a0b',
    dropPlumb: '#475569',
  };
}

export function formatCageTick(value: number, step?: number): string {
  if (!Number.isFinite(value)) return '';
  if (value === 0) return '0';
  const abs = Math.abs(value);
  const digits =
    step && step > 0
      ? Math.min(
          15,
          Math.max(
            4,
            Math.floor(Math.log10(abs)) - Math.floor(Math.log10(step)) + 2,
          ),
        )
      : 4;
  const rounded = Number(value.toPrecision(digits));
  return abs >= 1e6 || abs < 1e-3
    ? rounded.toExponential().replace('e+', 'e')
    : String(rounded);
}

export function generateAxisTicks(
  min: number,
  max: number,
  targetPx = 78,
): AxisTickSpec {
  const span = Math.max(max - min, 1e-9);
  const step = pickGeoGebraMajorStep(span, 430, targetPx);
  const firstIdx = Math.ceil((min - step * 1e-6) / step);
  const lastIdx = Math.floor((max + step * 1e-6) / step);
  const major: number[] = [];
  for (let j = 0; j <= Math.min(64, lastIdx - firstIdx); j++) {
    const i = firstIdx + j;
    const val =
      Math.abs(i * step) < step * 1e-9 ? 0 : Number((i * step).toPrecision(15));
    if (val >= min - span * 1e-5 && val <= max + span * 1e-5) {
      major.push(val);
    }
  }
  if (major.length < 2) {
    major.length = 0;
    major.push(min, (min + max) / 2, max);
  }
  const minor: number[] = [];
  const minorStep = step / 2;
  const mFirst = Math.ceil((min - minorStep * 1e-6) / minorStep);
  const mLast = Math.floor((max + minorStep * 1e-6) / minorStep);
  for (let j = 0; j <= Math.min(64, mLast - mFirst); j++) {
    const i = mFirst + j;
    if (i % 2 === 0) continue;
    const val = Number((i * minorStep).toPrecision(15));
    if (val > min + span * 1e-4 && val < max - span * 1e-4) {
      minor.push(val);
    }
  }
  return { step, major, minor };
}

export function computeCageGeometrySpec(
  bounds: T.Box3,
  project: (p: Vec3) => T.Vector3,
): CageGeometrySpec {
  const dataMin: Vec3 = [bounds.min.x, bounds.min.y, bounds.min.z];
  const dataMax: Vec3 = [bounds.max.x, bounds.max.y, bounds.max.z];
  // Keep a visible reference frame for constant graphs without inflating
  // the footprint of a tall surface with a compressed display Z scale.
  const spanXY = Math.max(
    dataMax[0] - dataMin[0],
    dataMax[1] - dataMin[1],
    1e-9,
  );
  const [xPad, yPad, zPad] = dataMax.map((max, i) =>
    Math.max((max - dataMin[i]) * 0.06, spanXY * 0.04),
  );
  const cageMin: Vec3 = [
    dataMin[0] - xPad,
    dataMin[1] - yPad,
    dataMin[2] - zPad,
  ];
  const cageMax: Vec3 = [
    dataMax[0] + xPad,
    dataMax[1] + yPad,
    dataMax[2] + zPad,
  ];
  return {
    dataMin,
    dataMax,
    cageMin,
    cageMax,
    plotMin: project(cageMin),
    plotMax: project(cageMax),
    ticks: {
      x: generateAxisTicks(cageMin[0], cageMax[0], 80),
      y: generateAxisTicks(cageMin[1], cageMax[1], 80),
      z: generateAxisTicks(cageMin[2], cageMax[2], 74),
    },
  };
}

/**
 * Resolves which two vertical walls and which horizontal face are furthest from
 * the camera, plus picks the screen-left open vertical corner for Z ticks.
 */
export function resolveCageOrientation(
  cameraPos: Vec3,
  targetPos: Vec3 = [0, 0, 0],
): CageOrientation {
  const dx = cameraPos[0] - targetPos[0];
  const dy = cameraPos[1] - targetPos[1];
  const dz = cameraPos[2] - targetPos[2];
  const backX: -1 | 1 = dx >= 0 ? -1 : 1;
  const backY: -1 | 1 = dy >= 0 ? -1 : 1;
  const floorZ: -1 | 1 = dz >= -0.35 ? -1 : 1;

  // Horizontal camera right vector in Z-up space: forward(-dx, -dy, 0) × up(0, 0, 1) = (-dy, dx, 0)
  const rightX = -dy;
  const rightY = dx;
  const c1Score = backX * rightX + -backY * rightY;
  const c2Score = -backX * rightX + backY * rightY;

  if (c1Score <= c2Score) {
    return {
      backX,
      backY,
      floorZ,
      zCornerX: backX,
      zCornerY: -backY as -1 | 1,
    };
  }
  return { backX, backY, floorZ, zCornerX: -backX as -1 | 1, zCornerY: backY };
}

export function cageOrientationKey(o: CageOrientation): string {
  return `${o.backX}:${o.backY}:${o.floorZ}:${o.zCornerX}:${o.zCornerY}`;
}

function pushSeg(out: number[], a: T.Vector3, b: T.Vector3) {
  out.push(a.x, a.y, a.z, b.x, b.y, b.z);
}

function buildLineSegments(
  coords: number[],
  color: number | string,
  opacity: number,
  renderOrder = 0,
): T.LineSegments | null {
  if (!coords.length) return null;
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(coords, 3));
  const mat = new T.LineBasicMaterial({
    color,
    transparent: opacity < 0.99,
    opacity,
    depthWrite: false,
  });
  const lines = new T.LineSegments(geo, mat);
  lines.renderOrder = renderOrder;
  return lines;
}

export function buildInstitutionalCage(
  cage: CageGeometrySpec,
  orient: CageOrientation,
  project: (p: Vec3) => T.Vector3,
  isDark: boolean,
): { group: T.Group; anchors: CageHudAnchor[] } {
  const pal = getCagePalette(isDark);
  const group = new T.Group();
  const anchors: CageHudAnchor[] = [];

  const [xMin, yMin, zMin] = cage.cageMin;
  const [xMax, yMax, zMax] = cage.cageMax;
  const pMin = cage.plotMin;
  const pMax = cage.plotMax;

  const wallX = orient.backX < 0 ? xMin : xMax;
  const frontX = orient.backX < 0 ? xMax : xMin;
  const wallY = orient.backY < 0 ? yMin : yMax;
  const frontY = orient.backY < 0 ? yMax : yMin;
  const floorZ = orient.floorZ < 0 ? zMin : zMax;

  const pWallX = orient.backX < 0 ? pMin.x : pMax.x;
  const pFrontX = orient.backX < 0 ? pMax.x : pMin.x;
  const pWallY = orient.backY < 0 ? pMin.y : pMax.y;
  const pFrontY = orient.backY < 0 ? pMax.y : pMin.y;
  const pFloorZ = orient.floorZ < 0 ? pMin.z : pMax.z;
  const pCeilZ = orient.floorZ < 0 ? pMax.z : pMin.z;

  const wX = Math.max(1e-5, pMax.x - pMin.x);
  const wY = Math.max(1e-5, pMax.y - pMin.y);
  const wZ = Math.max(1e-5, pMax.z - pMin.z);
  const midX = (pMin.x + pMax.x) / 2;
  const midY = (pMin.y + pMax.y) / 2;
  const midZ = (pMin.z + pMax.z) / 2;

  // 1. Subtle architectural matte planes (whisper-quiet spatial enclosure, never bulky boxes)
  const makeWallPlane = (
    width: number,
    height: number,
    opacity: number,
    pos: [number, number, number],
    rot: [number, number, number],
  ) => {
    const mesh = new T.Mesh(
      new T.PlaneGeometry(width, height),
      new T.MeshBasicMaterial({
        color: pal.wallFill,
        transparent: true,
        opacity,
        side: T.DoubleSide,
        depthWrite: false,
      }),
    );
    mesh.position.set(...pos);
    mesh.rotation.set(...rot);
    mesh.renderOrder = -4;
    group.add(mesh);
  };

  makeWallPlane(wX, wY, pal.floorOpacity, [midX, midY, pFloorZ], [0, 0, 0]);
  makeWallPlane(
    wX,
    wZ,
    pal.wallOpacity,
    [midX, pWallY, midZ],
    [Math.PI / 2, 0, 0],
  );
  makeWallPlane(
    wY,
    wZ,
    pal.wallOpacity,
    [pWallX, midY, midZ],
    [Math.PI / 2, Math.PI / 2, 0],
  );

  // 2. Disciplined 1-2-5 architectural grid lines & outward physical tick needles
  const majorCoords: number[] = [];
  const minorCoords: number[] = [];
  const zeroCoords: number[] = [];
  const tickCoords: number[] = [];

  const isZero = (v: number, step: number) => Math.abs(v) < step * 1e-4;
  const tickLen = Math.min(wX, wY) * 0.024;

  const pushXLine = (xv: number, target: number[]) => {
    pushSeg(target, project([xv, yMin, floorZ]), project([xv, yMax, floorZ]));
    pushSeg(target, project([xv, wallY, zMin]), project([xv, wallY, zMax]));
  };
  for (const xv of cage.ticks.x.minor) pushXLine(xv, minorCoords);
  const outDirY = orient.backY < 0 ? 1 : -1;
  for (const xv of cage.ticks.x.major) {
    pushXLine(xv, isZero(xv, cage.ticks.x.step) ? zeroCoords : majorCoords);
    const pTick = project([xv, frontY, floorZ]);
    const pTip = pTick.clone().add(new T.Vector3(0, outDirY * tickLen, 0));
    pushSeg(tickCoords, pTick, pTip);
    anchors.push({
      id: `tx-${xv}`,
      text: formatCageTick(xv, cage.ticks.x.step),
      worldPos: pTick,
      role: 'tick',
      axis: 'x',
    });
  }

  const pushYLine = (yv: number, target: number[]) => {
    pushSeg(target, project([xMin, yv, floorZ]), project([xMax, yv, floorZ]));
    pushSeg(target, project([wallX, yv, zMin]), project([wallX, yv, zMax]));
  };
  for (const yv of cage.ticks.y.minor) pushYLine(yv, minorCoords);
  const outDirX = orient.backX < 0 ? 1 : -1;
  for (const yv of cage.ticks.y.major) {
    pushYLine(yv, isZero(yv, cage.ticks.y.step) ? zeroCoords : majorCoords);
    const pTick = project([frontX, yv, floorZ]);
    const pTip = pTick.clone().add(new T.Vector3(outDirX * tickLen, 0, 0));
    pushSeg(tickCoords, pTick, pTip);
    anchors.push({
      id: `ty-${yv}`,
      text: formatCageTick(yv, cage.ticks.y.step),
      worldPos: pTick,
      role: 'tick',
      axis: 'y',
    });
  }

  // Z ticks along the screen-left open vertical corner
  const zRailX = orient.zCornerX < 0 ? xMin : xMax;
  const zRailY = orient.zCornerY < 0 ? yMin : yMax;
  const zTickVec = new T.Vector3(
    orient.zCornerX === orient.backX ? orient.backX : 0,
    orient.zCornerY === orient.backY ? orient.backY : 0,
    0,
  );
  if (zTickVec.lengthSq() < 1e-6) zTickVec.set(orient.backX, orient.backY, 0);
  zTickVec.normalize();

  const pushZLine = (zv: number, target: number[]) => {
    pushSeg(target, project([xMin, wallY, zv]), project([xMax, wallY, zv]));
    pushSeg(target, project([wallX, yMin, zv]), project([wallX, yMax, zv]));
  };
  for (const zv of cage.ticks.z.minor) pushZLine(zv, minorCoords);
  for (const zv of cage.ticks.z.major) {
    pushZLine(zv, isZero(zv, cage.ticks.z.step) ? zeroCoords : majorCoords);
    const pTick = project([zRailX, zRailY, zv]);
    const pTip = pTick.clone().addScaledVector(zTickVec, tickLen);
    pushSeg(tickCoords, pTick, pTip);
    anchors.push({
      id: `tz-${zv}`,
      text: formatCageTick(zv, cage.ticks.z.step),
      worldPos: pTick,
      role: 'tick',
      axis: 'z',
    });
  }

  for (const seg of [
    buildLineSegments(minorCoords, pal.minorGrid, pal.minorOpacity, -3),
    buildLineSegments(majorCoords, pal.majorGrid, pal.majorOpacity, -2),
    buildLineSegments(zeroCoords, pal.zeroLine, pal.zeroOpacity, -1),
    buildLineSegments(tickCoords, pal.tickNeedle, 0.85, 0),
  ]) {
    if (seg) group.add(seg);
  }

  // 3. Structural cage edges in calm monochrome architectural steel (no neon RGB borders)
  const frameCoords: number[] = [];
  const pBackCornerFloor = new T.Vector3(pWallX, pWallY, pFloorZ);
  const pBackCornerCeil = new T.Vector3(pWallX, pWallY, pCeilZ);
  const pXEdgeWallFloor = new T.Vector3(pFrontX, pWallY, pFloorZ);
  const pXEdgeWallCeil = new T.Vector3(pFrontX, pWallY, pCeilZ);
  const pYEdgeWallFloor = new T.Vector3(pWallX, pFrontY, pFloorZ);
  const pYEdgeWallCeil = new T.Vector3(pWallX, pFrontY, pCeilZ);

  pushSeg(frameCoords, pBackCornerFloor, pBackCornerCeil);
  pushSeg(frameCoords, pBackCornerCeil, pXEdgeWallCeil);
  pushSeg(frameCoords, pBackCornerCeil, pYEdgeWallCeil);
  pushSeg(frameCoords, pXEdgeWallFloor, pXEdgeWallCeil);
  pushSeg(frameCoords, pYEdgeWallFloor, pYEdgeWallCeil);
  pushSeg(frameCoords, pBackCornerFloor, pXEdgeWallFloor);
  pushSeg(frameCoords, pBackCornerFloor, pYEdgeWallFloor);

  const frameLines = buildLineSegments(
    frameCoords,
    pal.frame,
    pal.frameOpacity,
    0,
  );
  if (frameLines) group.add(frameLines);

  // 4. Primary reading rails — crisp institutional brushed steel (stronger than back edges, monochrome)
  const pZRailX = orient.zCornerX < 0 ? pMin.x : pMax.x;
  const pZRailY = orient.zCornerY < 0 ? pMin.y : pMax.y;
  const railCoords: number[] = [
    pMin.x,
    pFrontY,
    pFloorZ,
    pMax.x,
    pFrontY,
    pFloorZ,
    pFrontX,
    pMin.y,
    pFloorZ,
    pFrontX,
    pMax.y,
    pFloorZ,
    pZRailX,
    pZRailY,
    pMin.z,
    pZRailX,
    pZRailY,
    pMax.z,
  ];
  const readingRails = buildLineSegments(
    railCoords,
    pal.railColor,
    pal.railOpacity,
    1,
  );
  if (readingRails) group.add(readingRails);

  // The reading rails move with the camera. Mark the actual positive end
  // in every quadrant, sharing a single draw call for the three tips.
  const tips: number[] = [];
  const colors: number[] = [];
  function markPositive(axis: 'x' | 'y' | 'z', end: T.Vector3, color: string) {
    const dir = new T.Vector3();
    dir[axis] = 1;
    const tip = end.clone().addScaledVector(dir, tickLen * 1.15);
    const ink = new T.Color(color);
    const u = new T.Vector3(axis === 'x' ? 0 : 1, axis === 'x' ? 1 : 0, 0);
    const v = new T.Vector3().crossVectors(dir, u);
    const ring = [u, v, u.clone().negate(), v.clone().negate()].map((offset) =>
      end.clone().addScaledVector(offset, tickLen * 0.36),
    );
    for (let i = 0; i < 4; i++) {
      tips.push(
        ...tip.toArray(),
        ...ring[i].toArray(),
        ...ring[(i + 1) % 4].toArray(),
      );
      for (let j = 0; j < 3; j++) colors.push(ink.r, ink.g, ink.b);
    }
    anchors.push({
      id: 'axis-' + axis,
      text: axis.toUpperCase(),
      worldPos: end.clone().addScaledVector(dir, tickLen * 3),
      role: 'axis',
      axis,
      colorCss: color,
    });
  }
  markPositive('x', new T.Vector3(pMax.x, pFrontY, pFloorZ), pal.accentX);
  markPositive('y', new T.Vector3(pFrontX, pMax.y, pFloorZ), pal.accentY);
  markPositive('z', new T.Vector3(pZRailX, pZRailY, pMax.z), pal.accentZ);
  const tipsGeometry = new T.BufferGeometry();
  tipsGeometry.setAttribute('position', new T.Float32BufferAttribute(tips, 3));
  tipsGeometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  group.add(
    new T.Mesh(
      tipsGeometry,
      new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }),
    ),
  );
  return { group, anchors };
}

/**
 * Adds restrained three-way institutional spatial drop-lines from probe P(x0, y0, z0) to:
 * 1) Floor projection (x0, y0, floorZ) + crisp crosshair ring + floor guides to X & Y rails
 * 2) XZ back wall (x0, wallY, z0)
 * 3) YZ back wall (wallX, y0, z0)
 * Returns crisp Bloomberg-terminal-style hairline coordinate markers pinned on the X, Y, Z rails.
 */
export function buildProbeDropLines(
  point: Vec3,
  cage: CageGeometrySpec,
  orient: CageOrientation,
  project: (p: Vec3) => T.Vector3,
  activeAxis: 0 | 1 | 2 | null,
  activeColor: string | null,
  isDark: boolean,
  /** Optional standoff extension (in plotted scene units) so the active projection beam bridges the gap onto the detached 2D plane */
  activeWallStandoff = 0,
): { group: T.Group; probeAnchors: CageHudAnchor[] } {
  const pal = getCagePalette(isDark);
  const group = new T.Group();
  const [x0, y0, z0] = point;
  const [xMin, yMin, zMin] = cage.cageMin;
  const [xMax, yMax, zMax] = cage.cageMax;

  const wallX = orient.backX < 0 ? xMin : xMax;
  const frontX = orient.backX < 0 ? xMax : xMin;
  const wallY = orient.backY < 0 ? yMin : yMax;
  const frontY = orient.backY < 0 ? yMax : yMin;
  const floorZ = orient.floorZ < 0 ? zMin : zMax;
  const zRailX = orient.zCornerX < 0 ? xMin : xMax;
  const zRailY = orient.zCornerY < 0 ? yMin : yMax;

  const pProbe = project([x0, y0, z0]);
  const pFloor = project([x0, y0, floorZ]);
  const pOnXZ = project([x0, wallY, z0]);
  const pOnYZ = project([wallX, y0, z0]);
  const pRailX = project([x0, frontY, floorZ]);
  const pRailY = project([frontX, y0, floorZ]);
  const pRailZ = project([zRailX, zRailY, z0]);

  const dashedSegments: DashedSegmentInput[] = [];
  const addDashed = (
    a: T.Vector3,
    b: T.Vector3,
    color: string,
    opacity: number,
    dash = 0.032,
  ) => {
    dashedSegments.push({
      a,
      b,
      color,
      opacity,
      dashSize: dash,
      gapRatio: 0.72,
    });
  };

  // Vertical plumb drop-line to floor + crisp drafting crosshair ring on floor
  addDashed(pProbe, pFloor, pal.dropPlumb, 0.58, 0.03);
  const ring = new T.Mesh(
    sharedThreeGeometryPool.unitRing(0.013, 0.022, 24),
    new T.MeshBasicMaterial({
      color: pal.dropPlumb,
      side: T.DoubleSide,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    }),
  );
  ring.position
    .copy(pFloor)
    .add(new T.Vector3(0, 0, orient.floorZ < 0 ? 0.004 : -0.004));
  ring.renderOrder = 2;
  group.add(ring);

  // Subtle floor guides to X & Y rails
  addDashed(
    pFloor,
    pRailX,
    pal.dropPlumb,
    activeAxis === 0 ? 0.52 : 0.25,
    0.028,
  );
  addDashed(
    pFloor,
    pRailY,
    pal.dropPlumb,
    activeAxis === 1 ? 0.52 : 0.25,
    0.028,
  );

  // Horizontal projection beams straight onto the cage walls (extending across the standoff gap onto the detached 2D plane!)
  const beamColor = activeColor ?? pal.dropPlumb;
  if (activeAxis === 0) {
    const pDetachedXZ = pOnXZ
      .clone()
      .add(new T.Vector3(0, orient.backY * activeWallStandoff, 0));
    addDashed(pProbe, pDetachedXZ, beamColor, 0.76, 0.03);
    addDashed(pProbe, pOnYZ, pal.dropPlumb, 0.18, 0.03);
  } else if (activeAxis === 1) {
    const pDetachedYZ = pOnYZ
      .clone()
      .add(new T.Vector3(orient.backX * activeWallStandoff, 0, 0));
    addDashed(pProbe, pDetachedYZ, beamColor, 0.76, 0.03);
    addDashed(pProbe, pOnXZ, pal.dropPlumb, 0.18, 0.03);
  } else {
    addDashed(pProbe, pOnXZ, pal.dropPlumb, 0.22, 0.03);
    addDashed(pProbe, pOnYZ, pal.dropPlumb, 0.22, 0.03);
  }

  // Merge all dashed probe drop lines into a single GPU shader draw call
  const batchedDrops = buildMergedDashedLineSegments(dashedSegments, {
    renderOrder: 2,
  });
  if (batchedDrops) {
    group.add(batchedDrops);
  }

  // Subtle live crosshair index ticks on X, Y, Z rails (no neon pills — clean monochrome HUD markers)
  const probeAnchors: CageHudAnchor[] = [
    {
      id: 'probe-x',
      text: `x ${formatCageTick(x0, cage.ticks.x.step / 100)}`,
      worldPos: pRailX,
      role: 'probe',
      axis: 'x',
      colorCss: activeAxis === 0 ? (activeColor ?? pal.accentX) : pal.accentX,
    },
    {
      id: 'probe-y',
      text: `y ${formatCageTick(y0, cage.ticks.y.step / 100)}`,
      worldPos: pRailY,
      role: 'probe',
      axis: 'y',
      colorCss: activeAxis === 1 ? (activeColor ?? pal.accentY) : pal.accentY,
    },
    {
      id: 'probe-z',
      text: `z ${formatCageTick(z0, cage.ticks.z.step / 100)}`,
      worldPos: pRailZ,
      role: 'probe',
      axis: 'z',
      colorCss: pal.accentZ,
    },
  ];

  return { group, probeAnchors };
}
