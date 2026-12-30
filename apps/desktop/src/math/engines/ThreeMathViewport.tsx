import { StageTools, ToolBank } from '../presentation/InstrumentStage';
import { bindViewport } from '../../performance/scheduler/demand-frame';
import { useWorkspacePhase } from '../../performance/lifecycle/use-workspace-runtime';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Theme } from '../../app/app-storage';
import type {
  Gradient3dConfig,
  GradientOptimizerKind,
  LinearAlgebraConfig,
  VectorField3dConfig,
} from '../domain/math-studio-types';
import {
  matMulVec3,
  type Gradient3dResult,
  type LinearAlgebraResult,
  type VectorField3dResult,
} from '../solvers/math-solvers';
import type { ParametricCurve3dData } from '../solvers/formula-interpreter';
import type {
  MathProcessGeometryPayload,
  Matrix3x3,
} from '../step-through/math-process-types';
import { createSurfaceContourShaderMaterial } from './glsl-math-shaders';
import {
  projectToScreen,
  type HudAxisTick,
  type HudSceneAnchors,
  type HudVertexAnchor,
} from './three-hud-labels';
import {
  axisStretchToWorldScale,
  BlenderViewportGizmo,
  buildInSceneScaleGizmo,
  clampAxisStretch,
  computeOrbitDeltaPosition,
  computeSnapCameraPosition,
  DEFAULT_AXIS_STRETCH,
  type AxisStretchScale,
  type GizmoAxisId,
  type GizmoAxisKey,
  type GizmoInteractMode,
  type InSceneScaleGizmoHandleMeta,
} from './BlenderViewportGizmo';

export type ThreeMathScenePayload =
  | {
      kind: 'linear-algebra';
      config: LinearAlgebraConfig;
      result: LinearAlgebraResult;
    }
  | {
      kind: 'matrix-process';
      geometry: Extract<MathProcessGeometryPayload, { kind: 'matrix-3d' }>;
      tau: number;
    }
  | {
      kind: 'gauss-3d';
      geometry: Extract<MathProcessGeometryPayload, { kind: 'gauss-3d' }>;
    }
  | {
      kind: 'gradient-3d';
      config: Gradient3dConfig;
      result: Gradient3dResult;
    }
  | {
      kind: 'vector-field-3d';
      config: VectorField3dConfig;
      result: VectorField3dResult;
    }
  | {
      kind: 'parametric-3d';
      curve: ParametricCurve3dData;
    };

interface ThreeMathViewportProps {
  theme: Theme;
  scene: ThreeMathScenePayload;
  linAlgPlaying?: boolean;
  onToggleLinAlgPlay?: () => void;
  onScrubLinAlgT?: (t: number) => void;
  gradPlaying?: boolean;
  onToggleGradPlay?: () => void;
  onScrubGradStep?: (step: number) => void;
}

type CameraPreset = 'iso' | 'top' | 'front' | 'reset';

const OPTIMIZER_COLORS: Record<GradientOptimizerKind, number> = {
  sgd: 0xf97316,
  momentum: 0x3b82f6,
  adam: 0x10b981,
};

function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Sprite) {
      const mat = child.material;
      if (mat.map && !mat.userData.sharedCachedTexture) {
        mat.map.dispose();
      }
      mat.dispose();
      return;
    }
    if (
      child instanceof THREE.Mesh ||
      child instanceof THREE.Line ||
      child instanceof THREE.LineSegments ||
      child instanceof THREE.Points ||
      child instanceof THREE.InstancedMesh
    ) {
      child.geometry?.dispose();
      const mat = child.material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => m.dispose());
      } else if (mat) {
        mat.dispose();
      }
    }
  });
}

function heightColor(t: number, dark: boolean): THREE.Color {
  const clamped = Math.max(0, Math.min(1, t));
  const color = new THREE.Color();
  // Deep indigo/cobalt -> teal -> emerald -> warm amber
  const hue = 0.62 - clamped * 0.52;
  const sat = dark ? 0.72 : 0.68;
  const light = dark ? 0.36 + clamped * 0.28 : 0.38 + clamped * 0.24;
  color.setHSL(hue, sat, light);
  return color;
}

// Crisp mathematical vector palette (clean, non-metallic tones)
const METAL_I_HEX = 0xe11d48;
const METAL_J_HEX = 0x10b981;
const METAL_K_HEX = 0x3b82f6;
const METAL_BRASS_HEX = 0xf59e0b;
const METAL_CYAN_HEX = 0x06b6d4;
const METAL_VIOLET_HEX = 0x8b5cf6;

function makeVectorArrow(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  colorHex: number,
  viewExtent = 4.0,
  emphasis = 1.0,
): THREE.Group {
  const group = new THREE.Group();
  const len = dir.length();
  if (len < 1e-4) return group;
  const unit = dir.clone().normalize();
  const headLen = Math.min(len * 0.14, Math.max(0.055, viewExtent * 0.024));
  const headRadius = Math.min(
    headLen * 0.22,
    Math.max(0.011, viewExtent * 0.0046) * (emphasis > 1.05 ? 1.2 : 1.0),
  );
  const shaftLen = Math.max(0.004, len - headLen);

  // Crisp hairline shaft (pure thin line, never a thick cylinder)
  const shaftGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, shaftLen, 0),
  ]);
  const shaft = new THREE.Line(
    shaftGeo,
    new THREE.LineBasicMaterial({ color: colorHex }),
  );

  // Minimal flat-shaded arrowhead cone
  const headGeo = new THREE.ConeGeometry(headRadius, headLen, 10);
  const head = new THREE.Mesh(
    headGeo,
    new THREE.MeshBasicMaterial({ color: colorHex }),
  );
  head.position.y = shaftLen + headLen / 2;

  group.add(shaft, head);
  group.position.copy(origin);
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), unit);
  return group;
}

function addMachinedOriginHub(root: THREE.Group, viewExtent: number): void {
  const r = Math.max(0.006, Math.min(0.022, viewExtent * 0.0018));
  const hub = new THREE.Mesh(
    new THREE.SphereGeometry(r, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0x94a3b8 }),
  );
  root.add(hub);
}

function addInteractiveVertexPin(
  pickTargets: THREE.Object3D[],
  root: THREE.Group,
  pos: THREE.Vector3,
  viewExtent: number,
  colorHex: number,
  anchor: HudVertexAnchor,
  verticesOut: HudVertexAnchor[],
): void {
  verticesOut.push(anchor);
  const visibleRadius = Math.max(0.007, Math.min(0.026, viewExtent * 0.0022));
  const pin = new THREE.Mesh(
    new THREE.SphereGeometry(visibleRadius, 10, 10),
    new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.9,
    }),
  );
  pin.position.copy(pos);
  root.add(pin);

  // Larger invisible hit collider so thin precision vertices are effortless to click
  const hitRadius = Math.max(visibleRadius * 4.5, viewExtent * 0.032);
  const collider = new THREE.Mesh(
    new THREE.SphereGeometry(hitRadius, 8, 8),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  collider.position.copy(pos);
  collider.userData.vertexAnchorId = anchor.id;
  root.add(collider);
  pickTargets.push(collider);
}

function addAxisTickAnchors(
  ticksOut: HudAxisTick[],
  options: {
    is2d: boolean;
    bound: number;
    step: number;
    viewExtent: number;
    mathToThreeFn: (x: number, y: number, z: number) => THREE.Vector3;
  },
): void {
  const { is2d, bound, step, viewExtent, mathToThreeFn } = options;
  const offset = Math.max(0.14, viewExtent * 0.045);

  for (let v = -bound; v <= bound; v += step) {
    if (v === 0) continue;
    ticksOut.push({
      id: `tx-${v}`,
      label: String(v),
      kind: 'tick',
      worldPos: is2d
        ? new THREE.Vector3(v, -offset, 0.02)
        : mathToThreeFn(v, -offset, 0),
    });
    ticksOut.push({
      id: `ty-${v}`,
      label: String(v),
      kind: 'tick',
      worldPos: is2d
        ? new THREE.Vector3(-offset, v, 0.02)
        : mathToThreeFn(-offset, v, 0),
    });
  }

  ticksOut.push({
    id: 'axis-x',
    label: 'X',
    kind: 'axis',
    worldPos: is2d
      ? new THREE.Vector3(bound + offset * 0.55, 0, 0.02)
      : mathToThreeFn(bound + offset * 0.55, 0, 0),
  });
  ticksOut.push({
    id: 'axis-y',
    label: 'Y',
    kind: 'axis',
    worldPos: is2d
      ? new THREE.Vector3(0, bound + offset * 0.55, 0.02)
      : mathToThreeFn(0, bound + offset * 0.55, 0),
  });
  if (!is2d) {
    ticksOut.push({
      id: 'axis-z',
      label: 'Z',
      kind: 'axis',
      worldPos: mathToThreeFn(0, 0, bound + offset * 0.55),
    });
  }
}

function lerpMat3(from: Matrix3x3, to: Matrix3x3, tau: number): Matrix3x3 {
  const t = Math.max(0, Math.min(1, tau));
  return [
    [
      from[0][0] + (to[0][0] - from[0][0]) * t,
      from[0][1] + (to[0][1] - from[0][1]) * t,
      from[0][2] + (to[0][2] - from[0][2]) * t,
    ],
    [
      from[1][0] + (to[1][0] - from[1][0]) * t,
      from[1][1] + (to[1][1] - from[1][1]) * t,
      from[1][2] + (to[1][2] - from[1][2]) * t,
    ],
    [
      from[2][0] + (to[2][0] - from[2][0]) * t,
      from[2][1] + (to[2][1] - from[2][1]) * t,
      from[2][2] + (to[2][2] - from[2][2]) * t,
    ],
  ];
}

function matDet(m: Matrix3x3, dim: 2 | 3): number {
  if (dim === 2) {
    return m[0][0] * m[1][1] - m[0][1] * m[1][0];
  }
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

function computeMatrixExtent(m: Matrix3x3, dim: 2 | 3): number {
  let maxVal = 3.2;
  const corners: Array<[number, number, number]> =
    dim === 2
      ? [
          [1, 0, 0],
          [0, 1, 0],
          [1, 1, 0],
        ]
      : [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
          [1, 1, 1],
        ];
  for (const [x, y, z] of corners) {
    const v = matMulVec3(m, [x, y, z]);
    maxVal = Math.max(maxVal, Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2]));
  }
  return Math.max(3.5, Math.ceil(maxVal * 1.18));
}

function addUnitRegionOutline(
  root: THREE.Group,
  m: Matrix3x3,
  is2d: boolean,
  colorHex: number,
  dashed: boolean,
  opacity: number,
  scaleFactor: number,
  zLift = 0.015,
): void {
  const toWorld = (v: [number, number, number]) =>
    is2d ? new THREE.Vector3(v[0], v[1], zLift) : mathToThree(v[0], v[1], v[2]);

  if (is2d) {
    const p0 = toWorld(matMulVec3(m, [0, 0, 0]));
    const p1 = toWorld(matMulVec3(m, [1, 0, 0]));
    const p2 = toWorld(matMulVec3(m, [1, 1, 0]));
    const p3 = toWorld(matMulVec3(m, [0, 1, 0]));
    const geo = new THREE.BufferGeometry().setFromPoints([p0, p1, p2, p3, p0]);
    if (dashed) {
      const line = new THREE.Line(
        geo,
        new THREE.LineDashedMaterial({
          color: colorHex,
          dashSize: 0.16 * scaleFactor,
          gapSize: 0.1 * scaleFactor,
          transparent: true,
          opacity,
        }),
      );
      line.computeLineDistances();
      root.add(line);
    } else {
      root.add(
        new THREE.Line(
          geo,
          new THREE.LineBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity,
          }),
        ),
      );
    }
    return;
  }

  const edges: Array<[[number, number, number], [number, number, number]]> = [
    [
      [0, 0, 0],
      [1, 0, 0],
    ],
    [
      [0, 0, 0],
      [0, 1, 0],
    ],
    [
      [0, 0, 0],
      [0, 0, 1],
    ],
    [
      [1, 0, 0],
      [1, 1, 0],
    ],
    [
      [1, 0, 0],
      [1, 0, 1],
    ],
    [
      [0, 1, 0],
      [1, 1, 0],
    ],
    [
      [0, 1, 0],
      [0, 1, 1],
    ],
    [
      [0, 0, 1],
      [1, 0, 1],
    ],
    [
      [0, 0, 1],
      [0, 1, 1],
    ],
    [
      [1, 1, 0],
      [1, 1, 1],
    ],
    [
      [1, 0, 1],
      [1, 1, 1],
    ],
    [
      [0, 1, 1],
      [1, 1, 1],
    ],
  ];
  const pts: number[] = [];
  for (const [a, b] of edges) {
    const wa = toWorld(matMulVec3(m, a));
    const wb = toWorld(matMulVec3(m, b));
    pts.push(wa.x, wa.y, wa.z, wb.x, wb.y, wb.z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  if (dashed) {
    const segs = new THREE.LineSegments(
      geo,
      new THREE.LineDashedMaterial({
        color: colorHex,
        dashSize: 0.14 * scaleFactor,
        gapSize: 0.09 * scaleFactor,
        transparent: true,
        opacity,
      }),
    );
    segs.computeLineDistances();
    root.add(segs);
  } else {
    root.add(
      new THREE.LineSegments(
        geo,
        new THREE.LineBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity,
        }),
      ),
    );
  }
}

function addUnitRegionFill(
  root: THREE.Group,
  m: Matrix3x3,
  is2d: boolean,
  colorHex: number,
  opacity: number,
  zLift = 0.008,
): void {
  const toWorld = (v: [number, number, number]) =>
    is2d ? new THREE.Vector3(v[0], v[1], zLift) : mathToThree(v[0], v[1], v[2]);

  if (is2d) {
    const p0 = toWorld(matMulVec3(m, [0, 0, 0]));
    const p1 = toWorld(matMulVec3(m, [1, 0, 0]));
    const p2 = toWorld(matMulVec3(m, [1, 1, 0]));
    const p3 = toWorld(matMulVec3(m, [0, 1, 0]));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          p0.x,
          p0.y,
          zLift,
          p1.x,
          p1.y,
          zLift,
          p2.x,
          p2.y,
          zLift,
          p0.x,
          p0.y,
          zLift,
          p2.x,
          p2.y,
          zLift,
          p3.x,
          p3.y,
          zLift,
        ],
        3,
      ),
    );
    geo.computeVertexNormals();
    root.add(
      new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity,
          side: THREE.DoubleSide,
        }),
      ),
    );
  } else {
    const box = new THREE.BoxGeometry(1, 1, 1);
    box.translate(0.5, 0.5, 0.5);
    const pos = box.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i += 1) {
      const tv = toWorld(
        matMulVec3(m, [pos.getX(i), pos.getY(i), pos.getZ(i)]),
      );
      pos.setXYZ(i, tv.x, tv.y, tv.z);
    }
    box.computeVertexNormals();
    root.add(
      new THREE.Mesh(
        box,
        new THREE.MeshStandardMaterial({
          color: colorHex,
          transparent: true,
          opacity,
          roughness: 0.4,
          side: THREE.DoubleSide,
        }),
      ),
    );
  }
}

function buildMatrixProcessScene(
  root: THREE.Group,
  geo: Extract<MathProcessGeometryPayload, { kind: 'matrix-3d' }>,
  tau: number,
  dark: boolean,
  pickTargetsOut: THREE.Object3D[],
): HudSceneAnchors {
  const is2d = geo.dimension === 2;
  const m = lerpMat3(geo.fromMatrix, geo.toMatrix, tau);
  // Frame dynamically to the active step's actual vectors + optional ghosts
  let currentExtent = computeMatrixExtent(m, geo.dimension);
  if (geo.ghostMatrix) {
    currentExtent = Math.max(
      currentExtent,
      computeMatrixExtent(geo.ghostMatrix, geo.dimension),
    );
  }
  if (geo.compareMatrix) {
    currentExtent = Math.max(
      currentExtent,
      computeMatrixExtent(geo.compareMatrix, geo.dimension),
    );
  }
  const extent = Math.max(3.2, currentExtent);
  const scaleFactor = Math.max(1, extent / 4.2);
  const toWorld = (v: [number, number, number]) =>
    is2d ? new THREE.Vector3(v[0], v[1], 0) : mathToThree(v[0], v[1], v[2]);

  const ticks: HudAxisTick[] = [];
  const vertices: HudVertexAnchor[] = [];

  // Precision architectural minor + major background grid
  const step = extent <= 5 ? 1 : extent <= 12 ? 2 : extent <= 28 ? 5 : 10;
  const bound = Math.ceil((extent * 1.25) / step) * step;
  const minorStep = step >= 2 ? step / 2 : 0.5;

  const minorPts: number[] = [];
  const majorPts: number[] = [];
  const axisPts: number[] = [];

  for (let i = -bound; i <= bound + 1e-6; i += minorStep) {
    const snapped = Math.round(i * 100) / 100;
    const isZero = Math.abs(snapped) < 1e-6;
    const isMajor = Math.abs(snapped % step) < 1e-4;
    const target = isZero ? axisPts : isMajor ? majorPts : minorPts;
    if (is2d) {
      target.push(-bound, snapped, -0.04, bound, snapped, -0.04);
      target.push(snapped, -bound, -0.04, snapped, bound, -0.04);
    } else if (isMajor || isZero) {
      const a = mathToThree(-bound, snapped, 0);
      const b = mathToThree(bound, snapped, 0);
      target.push(a.x, a.y, a.z, b.x, b.y, b.z);
      const c = mathToThree(snapped, -bound, 0);
      const d = mathToThree(snapped, bound, 0);
      target.push(c.x, c.y, c.z, d.x, d.y, d.z);
    }
  }
  if (!is2d) {
    const z0 = mathToThree(0, 0, -bound);
    const z1 = mathToThree(0, 0, bound);
    axisPts.push(z0.x, z0.y, z0.z, z1.x, z1.y, z1.z);
  }

  if (minorPts.length > 0) {
    const minorGeo = new THREE.BufferGeometry();
    minorGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(minorPts, 3),
    );
    root.add(
      new THREE.LineSegments(
        minorGeo,
        new THREE.LineBasicMaterial({
          color: dark ? 0xd8e0e8 : 0xe2e8f0,
          transparent: true,
          opacity: dark ? 0.14 : 0.65,
        }),
      ),
    );
  }
  if (majorPts.length > 0) {
    const refGeo = new THREE.BufferGeometry();
    refGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(majorPts, 3),
    );
    root.add(
      new THREE.LineSegments(
        refGeo,
        new THREE.LineBasicMaterial({
          color: dark ? 0xe2e8f0 : 0xcbd5e1,
          transparent: true,
          opacity: dark ? 0.24 : 0.72,
        }),
      ),
    );
  }
  if (axisPts.length > 0) {
    const axGeo = new THREE.BufferGeometry();
    axGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(axisPts, 3),
    );
    root.add(
      new THREE.LineSegments(
        axGeo,
        new THREE.LineBasicMaterial({
          color: dark ? 0xf8fafc : 0x64748b,
          transparent: true,
          opacity: dark ? 0.88 : 0.88,
        }),
      ),
    );
  }

  // Register crisp screen-space axis ticks
  addAxisTickAnchors(ticks, {
    is2d,
    bound,
    step,
    viewExtent: extent,
    mathToThreeFn: mathToThree,
  });

  // Layer 1: Faint standard unit square/cube reference (I)
  const identity: Matrix3x3 = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  addUnitRegionOutline(
    root,
    identity,
    is2d,
    dark ? 0xe2e8f0 : 0x64748b,
    true,
    0.48,
    scaleFactor,
    0.004,
  );

  // Layer 2: Optional Ghost of prior step (e.g., B while applying A -> AB)
  if (geo.ghostMatrix) {
    addUnitRegionFill(root, geo.ghostMatrix, is2d, METAL_CYAN_HEX, 0.06, 0.006);
    addUnitRegionOutline(
      root,
      geo.ghostMatrix,
      is2d,
      METAL_CYAN_HEX,
      true,
      0.78,
      scaleFactor,
      0.012,
    );
    const origin = new THREE.Vector3(0, 0, 0);
    const gi = toWorld(matMulVec3(geo.ghostMatrix, [1, 0, 0]));
    const gj = toWorld(matMulVec3(geo.ghostMatrix, [0, 1, 0]));
    const ghostBasisPts = [origin, gi, origin, gj];
    if (!is2d) {
      ghostBasisPts.push(
        origin,
        toWorld(matMulVec3(geo.ghostMatrix, [0, 0, 1])),
      );
    }
    const gbGeo = new THREE.BufferGeometry().setFromPoints(ghostBasisPts);
    const gbSegs = new THREE.LineSegments(
      gbGeo,
      new THREE.LineDashedMaterial({
        color: METAL_CYAN_HEX,
        dashSize: 0.12 * scaleFactor,
        gapSize: 0.08 * scaleFactor,
        transparent: true,
        opacity: 0.55,
      }),
    );
    gbSegs.computeLineDistances();
    root.add(gbSegs);

    const gc = toWorld(matMulVec3(geo.ghostMatrix, [1, 1, is2d ? 0 : 1]));
    const gVec = matMulVec3(geo.ghostMatrix, [1, 1, is2d ? 0 : 1]);
    addInteractiveVertexPin(
      pickTargetsOut,
      root,
      gc,
      extent,
      METAL_CYAN_HEX,
      {
        id: 'ghost-corner',
        symbol: geo.ghostLabel ? `残影 ${geo.ghostLabel}` : '残影角点',
        coordsText: is2d
          ? `(${fmtTipNum(gVec[0])}, ${fmtTipNum(gVec[1])})`
          : `(${fmtTipNum(gVec[0])}, ${fmtTipNum(gVec[1])}, ${fmtTipNum(gVec[2])})`,
        worldPos: gc,
        accentCss: '#38bdf8',
        alwaysShowWhenZoomed: false,
      },
      vertices,
    );
  }

  // Layer 3: Active morphing matrix M(tau)
  const transPts: number[] = [];
  if (is2d) {
    const r = 2;
    for (let i = -r; i <= r; i += 1) {
      const a = toWorld(matMulVec3(m, [-r, i, 0]));
      const b = toWorld(matMulVec3(m, [r, i, 0]));
      transPts.push(a.x, a.y, 0.002, b.x, b.y, 0.002);
      const c = toWorld(matMulVec3(m, [i, -r, 0]));
      const d = toWorld(matMulVec3(m, [i, r, 0]));
      transPts.push(c.x, c.y, 0.002, d.x, d.y, 0.002);
    }
  } else {
    for (let a = 0; a <= 1; a += 1) {
      for (let b = 0; b <= 1; b += 1) {
        const x0 = toWorld(matMulVec3(m, [0, a, b]));
        const x1 = toWorld(matMulVec3(m, [1, a, b]));
        transPts.push(x0.x, x0.y, x0.z, x1.x, x1.y, x1.z);
        const y0 = toWorld(matMulVec3(m, [a, 0, b]));
        const y1 = toWorld(matMulVec3(m, [a, 1, b]));
        transPts.push(y0.x, y0.y, y0.z, y1.x, y1.y, y1.z);
        const z0 = toWorld(matMulVec3(m, [a, b, 0]));
        const z1 = toWorld(matMulVec3(m, [a, b, 1]));
        transPts.push(z0.x, z0.y, z0.z, z1.x, z1.y, z1.z);
      }
    }
  }
  const transGeo = new THREE.BufferGeometry();
  transGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(transPts, 3),
  );
  root.add(
    new THREE.LineSegments(
      transGeo,
      new THREE.LineBasicMaterial({
        color: dark ? 0x38bdf8 : 0x0284c7,
        transparent: true,
        opacity: dark ? 0.24 : 0.22,
      }),
    ),
  );

  // Shaded unit parallelogram / parallelepiped (subtle anodized glass fill + crisp edge)
  const det = matDet(m, geo.dimension);
  const detColor = det >= 0 ? 0x06b6d4 : 0xe11d48;
  addUnitRegionFill(root, m, is2d, detColor, 0.13, 0.01);
  addUnitRegionOutline(
    root,
    m,
    is2d,
    detColor,
    false,
    0.85,
    scaleFactor,
    0.018,
  );

  // Machined origin joint & brushed metallic basis needle vectors
  const origin = new THREE.Vector3(0, 0, 0);
  addMachinedOriginHub(root, extent);
  const col0 = toWorld(matMulVec3(m, [1, 0, 0]));
  const col1 = toWorld(matMulVec3(m, [0, 1, 0]));
  const col2 = toWorld(matMulVec3(m, [0, 0, 1]));
  const cornerVec = matMulVec3(m, [1, 1, is2d ? 0 : 1]);
  const cornerWorld = toWorld(cornerVec);

  const iHex = geo.highlightCol === 0 ? METAL_BRASS_HEX : METAL_I_HEX;
  const jHex = geo.highlightCol === 1 ? METAL_BRASS_HEX : METAL_J_HEX;
  const kHex = geo.highlightCol === 2 ? METAL_BRASS_HEX : METAL_K_HEX;

  root.add(
    makeVectorArrow(
      origin,
      col0,
      iHex,
      extent,
      geo.highlightCol === 0 ? 1.3 : 1.0,
    ),
  );
  root.add(
    makeVectorArrow(
      origin,
      col1,
      jHex,
      extent,
      geo.highlightCol === 1 ? 1.3 : 1.0,
    ),
  );
  if (!is2d) {
    root.add(
      makeVectorArrow(
        origin,
        col2,
        kHex,
        extent,
        geo.highlightCol === 2 ? 1.3 : 1.0,
      ),
    );
  }

  // Clickable vertex pins (coordinates hidden at overview distance; revealed on Click or Zoom)
  addInteractiveVertexPin(
    pickTargetsOut,
    root,
    col0,
    extent,
    iHex,
    {
      id: 'basis-i',
      symbol: "î'",
      coordsText: is2d
        ? `(${fmtTipNum(m[0][0])}, ${fmtTipNum(m[1][0])})`
        : `(${fmtTipNum(m[0][0])}, ${fmtTipNum(m[1][0])}, ${fmtTipNum(m[2][0])})`,
      detailText: `|î'| = ${Math.hypot(m[0][0], m[1][0], is2d ? 0 : m[2][0]).toFixed(2)}`,
      worldPos: col0,
      accentCss: '#e11d48',
      alwaysShowWhenZoomed: true,
    },
    vertices,
  );
  addInteractiveVertexPin(
    pickTargetsOut,
    root,
    col1,
    extent,
    jHex,
    {
      id: 'basis-j',
      symbol: "ĵ'",
      coordsText: is2d
        ? `(${fmtTipNum(m[0][1])}, ${fmtTipNum(m[1][1])})`
        : `(${fmtTipNum(m[0][1])}, ${fmtTipNum(m[1][1])}, ${fmtTipNum(m[2][1])})`,
      detailText: `|ĵ'| = ${Math.hypot(m[0][1], m[1][1], is2d ? 0 : m[2][1]).toFixed(2)}`,
      worldPos: col1,
      accentCss: '#10b981',
      alwaysShowWhenZoomed: true,
    },
    vertices,
  );
  if (!is2d) {
    addInteractiveVertexPin(
      pickTargetsOut,
      root,
      col2,
      extent,
      kHex,
      {
        id: 'basis-k',
        symbol: "k̂'",
        coordsText: `(${fmtTipNum(m[0][2])}, ${fmtTipNum(m[1][2])}, ${fmtTipNum(m[2][2])})`,
        detailText: `|k̂'| = ${Math.hypot(m[0][2], m[1][2], m[2][2]).toFixed(2)}`,
        worldPos: col2,
        accentCss: '#3b82f6',
        alwaysShowWhenZoomed: true,
      },
      vertices,
    );
  }
  addInteractiveVertexPin(
    pickTargetsOut,
    root,
    cornerWorld,
    extent,
    detColor,
    {
      id: 'unit-corner',
      symbol: is2d ? "î'+ĵ'" : "î'+ĵ'+k̂'",
      coordsText: is2d
        ? `(${fmtTipNum(cornerVec[0])}, ${fmtTipNum(cornerVec[1])})`
        : `(${fmtTipNum(cornerVec[0])}, ${fmtTipNum(cornerVec[1])}, ${fmtTipNum(cornerVec[2])})`,
      detailText: `det = ${det.toFixed(2)}`,
      worldPos: cornerWorld,
      accentCss: '#38bdf8',
      alwaysShowWhenZoomed: false,
    },
    vertices,
  );

  // SVD Unit Circle -> Transformed Ellipse Overlay
  if (is2d && geo.showUnitCircle) {
    const segs = 72;
    const unitPts: THREE.Vector3[] = [];
    const ellPts: THREE.Vector3[] = [];
    for (let s = 0; s <= segs; s += 1) {
      const ang = (2 * Math.PI * s) / segs;
      const cx = Math.cos(ang);
      const cy = Math.sin(ang);
      unitPts.push(new THREE.Vector3(cx, cy, 0.015));
      const tv = matMulVec3(m, [cx, cy, 0]);
      ellPts.push(new THREE.Vector3(tv[0], tv[1], 0.025));
    }
    const unitLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(unitPts),
      new THREE.LineDashedMaterial({
        color: dark ? 0x94a3b8 : 0x64748b,
        dashSize: 0.14 * scaleFactor,
        gapSize: 0.1 * scaleFactor,
        transparent: true,
        opacity: 0.65,
      }),
    );
    unitLine.computeLineDistances();
    root.add(unitLine);
    root.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(ellPts),
        new THREE.LineBasicMaterial({ color: METAL_BRASS_HEX }),
      ),
    );
  }

  // Dot-product column coordinate projection highlight
  if (geo.highlightCol !== undefined) {
    const colVec: [number, number, number] = [
      m[0][geo.highlightCol]!,
      m[1][geo.highlightCol]!,
      is2d ? 0 : m[2][geo.highlightCol]!,
    ];
    const tip = toWorld(colVec);
    const tipDot = new THREE.Mesh(
      new THREE.SphereGeometry(
        Math.min(0.042, Math.max(0.012, extent * 0.004)),
        10,
        10,
      ),
      new THREE.MeshBasicMaterial({ color: METAL_BRASS_HEX }),
    );
    tipDot.position.copy(tip);
    root.add(tipDot);

    if (geo.highlightRow !== undefined) {
      const projPoint: [number, number, number] = [
        geo.highlightRow === 0 ? colVec[0] : 0,
        geo.highlightRow === 1 ? colVec[1] : 0,
        !is2d && geo.highlightRow === 2 ? colVec[2] : 0,
      ];
      const projWorld = toWorld(projPoint);
      const dropGeo = new THREE.BufferGeometry().setFromPoints([
        tip,
        projWorld,
      ]);
      const dropLine = new THREE.Line(
        dropGeo,
        new THREE.LineDashedMaterial({
          color: METAL_BRASS_HEX,
          dashSize: 0.12 * scaleFactor,
          gapSize: 0.08 * scaleFactor,
        }),
      );
      dropLine.computeLineDistances();
      root.add(dropLine);

      const segGeo = new THREE.BufferGeometry().setFromPoints([
        origin,
        projWorld,
      ]);
      root.add(
        new THREE.Line(
          segGeo,
          new THREE.LineBasicMaterial({ color: METAL_BRASS_HEX }),
        ),
      );
    }
  }

  // Layer 4: Non-commutative comparison ghost (B · A)
  if (geo.compareMatrix) {
    addUnitRegionFill(
      root,
      geo.compareMatrix,
      is2d,
      METAL_VIOLET_HEX,
      0.09,
      0.007,
    );
    addUnitRegionOutline(
      root,
      geo.compareMatrix,
      is2d,
      METAL_VIOLET_HEX,
      true,
      0.88,
      scaleFactor,
      0.02,
    );
    const ci = toWorld(matMulVec3(geo.compareMatrix, [1, 0, 0]));
    const cj = toWorld(matMulVec3(geo.compareMatrix, [0, 1, 0]));
    root.add(makeVectorArrow(origin, ci, METAL_VIOLET_HEX, extent, 0.8));
    root.add(makeVectorArrow(origin, cj, METAL_VIOLET_HEX, extent, 0.8));
    if (!is2d) {
      const ck = toWorld(matMulVec3(geo.compareMatrix, [0, 0, 1]));
      root.add(makeVectorArrow(origin, ck, METAL_VIOLET_HEX, extent, 0.8));
    }
    const cc = toWorld(matMulVec3(geo.compareMatrix, [1, 1, is2d ? 0 : 1]));
    const cVec = matMulVec3(geo.compareMatrix, [1, 1, is2d ? 0 : 1]);
    addInteractiveVertexPin(
      pickTargetsOut,
      root,
      cc,
      extent,
      METAL_VIOLET_HEX,
      {
        id: 'compare-ba-corner',
        symbol: geo.compareLabel || '对比 B·A',
        coordsText: is2d
          ? `(${fmtTipNum(cVec[0])}, ${fmtTipNum(cVec[1])})`
          : `(${fmtTipNum(cVec[0])}, ${fmtTipNum(cVec[1])}, ${fmtTipNum(cVec[2])})`,
        worldPos: cc,
        accentCss: '#a855f7',
        alwaysShowWhenZoomed: false,
      },
      vertices,
    );
  }

  return {
    ticks,
    vertices,
    zoomRevealDist: is2d
      ? Math.max(4.5, extent * 1.48)
      : Math.max(5.2, extent * 1.6),
    currentStepExtent: extent,
  };
}

function fmtTipNum(v: number): string {
  const r = Math.round(v * 100) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

function buildGauss3dScene(
  root: THREE.Group,
  geo: Extract<MathProcessGeometryPayload, { kind: 'gauss-3d' }>,
  dark: boolean,
  pickTargetsOut: THREE.Object3D[],
): HudSceneAnchors {
  const extent = Math.max(4, geo.autoFitExtent);
  const ticks: HudAxisTick[] = [];
  const vertices: HudVertexAnchor[] = [];

  const grid = new THREE.GridHelper(
    extent * 2,
    10,
    dark ? 0xcbd5e1 : 0x94a3b8,
    dark ? 0x64748b : 0xe2e8f0,
  );
  grid.position.y = -extent * 0.8;
  root.add(grid);
  root.add(new THREE.AxesHelper(extent * 0.95));

  addAxisTickAnchors(ticks, {
    is2d: false,
    bound: Math.round(extent * 0.8),
    step: Math.max(1, Math.round(extent / 3)),
    viewExtent: extent,
    mathToThreeFn: mathToThree,
  });

  const cx = geo.intersection ? geo.intersection[0] : 0;
  const cy = geo.intersection ? geo.intersection[1] : 0;
  const cz = geo.intersection ? geo.intersection[2] : 0;
  const patchSize = extent * 1.45;

  for (const plane of geo.planes) {
    const [nx, ny, nz] = plane.normal;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-8) continue;

    const dist = (nx * cx + ny * cy + nz * cz - plane.rhs) / (len * len);
    const px = cx - dist * nx;
    const py = cy - dist * ny;
    const pz = cz - dist * nz;

    const unitMathNormal = new THREE.Vector3(nx / len, ny / len, nz / len);
    const unitThreeNormal = mathToThree(
      unitMathNormal.x,
      unitMathNormal.y,
      unitMathNormal.z,
    ).normalize();

    const pGeo = new THREE.PlaneGeometry(patchSize, patchSize);
    const pMat = new THREE.MeshStandardMaterial({
      color: plane.colorHex,
      transparent: true,
      opacity: plane.isActive ? 0.34 : 0.18,
      roughness: 0.38,
      metalness: 0.15,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(pGeo, pMat);
    mesh.position.copy(mathToThree(px, py, pz));
    mesh.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      unitThreeNormal,
    );
    root.add(mesh);

    const edgesGeo = new THREE.EdgesGeometry(pGeo);
    const edges = new THREE.LineSegments(
      edgesGeo,
      new THREE.LineBasicMaterial({
        color: plane.colorHex,
        transparent: true,
        opacity: plane.isActive ? 0.9 : 0.42,
      }),
    );
    edges.position.copy(mesh.position);
    edges.quaternion.copy(mesh.quaternion);
    root.add(edges);
  }

  if (geo.intersection) {
    const [ix, iy, iz] = geo.intersection;
    const solPos = mathToThree(ix, iy, iz);
    addInteractiveVertexPin(
      pickTargetsOut,
      root,
      solPos,
      extent * 1.35,
      METAL_BRASS_HEX,
      {
        id: 'gauss-sol',
        symbol: '不变交点 x*',
        coordsText: `(${fmtTipNum(ix)}, ${fmtTipNum(iy)}, ${fmtTipNum(iz)})`,
        worldPos: solPos,
        accentCss: '#f59e0b',
        alwaysShowWhenZoomed: true,
      },
      vertices,
    );
  }

  return {
    ticks,
    vertices,
    zoomRevealDist: Math.max(5.5, extent * 1.65),
    currentStepExtent: extent,
  };
}

/**
 * Math coordinate (x, y, z) -> Three.js right-handed Y-up: (x, z, -y)
 * so X points right, Y goes into depth (or horizontal plane), and Z points UP.
 */
function mathToThree(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, z, -y);
}

function buildLinearAlgebraScene(
  root: THREE.Group,
  config: LinearAlgebraConfig,
  result: LinearAlgebraResult,
  dark: boolean,
  pickTargetsOut: THREE.Object3D[],
): HudSceneAnchors {
  const is2d = config.dimension === 2;
  const m = result.interpolated;
  const extent = computeMatrixExtent(config.matrix, config.dimension);
  const toWorld = (v: [number, number, number]) =>
    is2d ? new THREE.Vector3(v[0], v[1], 0) : mathToThree(v[0], v[1], v[2]);

  const ticks: HudAxisTick[] = [];
  const vertices: HudVertexAnchor[] = [];

  // Reference architectural grid (adaptive to matrix scale)
  const step = extent <= 6 ? 1 : extent <= 14 ? 2 : extent <= 30 ? 5 : 10;
  const bound = is2d
    ? Math.max(4, Math.ceil(extent / step) * step)
    : Math.max(2, Math.ceil(extent / step) * step);
  const refPts: number[] = [];
  const axisPts: number[] = [];
  for (let i = -bound; i <= bound; i += step) {
    const target = i === 0 ? axisPts : refPts;
    if (is2d) {
      target.push(-bound, i, -0.02, bound, i, -0.02);
      target.push(i, -bound, -0.02, i, bound, -0.02);
    } else {
      const a = mathToThree(-bound, i, 0);
      const b = mathToThree(bound, i, 0);
      target.push(a.x, a.y, a.z, b.x, b.y, b.z);
      const c = mathToThree(i, -bound, 0);
      const d = mathToThree(i, bound, 0);
      target.push(c.x, c.y, c.z, d.x, d.y, d.z);
    }
  }
  const refGeo = new THREE.BufferGeometry();
  refGeo.setAttribute('position', new THREE.Float32BufferAttribute(refPts, 3));
  root.add(
    new THREE.LineSegments(
      refGeo,
      new THREE.LineBasicMaterial({
        color: dark ? 0xe2e8f0 : 0xcbd5e1,
        transparent: true,
        opacity: dark ? 0.22 : 0.6,
      }),
    ),
  );
  if (axisPts.length > 0) {
    const axGeo = new THREE.BufferGeometry();
    axGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(axisPts, 3),
    );
    root.add(
      new THREE.LineSegments(
        axGeo,
        new THREE.LineBasicMaterial({
          color: dark ? 0xf8fafc : 0x64748b,
          transparent: true,
          opacity: dark ? 0.88 : 0.85,
        }),
      ),
    );
  }

  addAxisTickAnchors(ticks, {
    is2d,
    bound,
    step,
    viewExtent: extent,
    mathToThreeFn: mathToThree,
  });

  // Transformed grid
  if (config.showGrid) {
    const transPts: number[] = [];
    const range = is2d ? 3 : 2;
    if (is2d) {
      for (let i = -range; i <= range; i += 1) {
        const a = toWorld(matMulVec3(m, [-range, i, 0]));
        const b = toWorld(matMulVec3(m, [range, i, 0]));
        transPts.push(a.x, a.y, a.z, b.x, b.y, b.z);
        const c = toWorld(matMulVec3(m, [i, -range, 0]));
        const d = toWorld(matMulVec3(m, [i, range, 0]));
        transPts.push(c.x, c.y, c.z, d.x, d.y, d.z);
      }
    } else {
      for (let a = -1; a <= 1; a += 1) {
        for (let b = -1; b <= 1; b += 1) {
          const x0 = toWorld(matMulVec3(m, [-1, a, b]));
          const x1 = toWorld(matMulVec3(m, [1, a, b]));
          transPts.push(x0.x, x0.y, x0.z, x1.x, x1.y, x1.z);
          const y0 = toWorld(matMulVec3(m, [a, -1, b]));
          const y1 = toWorld(matMulVec3(m, [a, 1, b]));
          transPts.push(y0.x, y0.y, y0.z, y1.x, y1.y, y1.z);
          const z0 = toWorld(matMulVec3(m, [a, b, -1]));
          const z1 = toWorld(matMulVec3(m, [a, b, 1]));
          transPts.push(z0.x, z0.y, z0.z, z1.x, z1.y, z1.z);
        }
      }
    }
    const transGeo = new THREE.BufferGeometry();
    transGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(transPts, 3),
    );
    root.add(
      new THREE.LineSegments(
        transGeo,
        new THREE.LineBasicMaterial({
          color: dark ? 0x38bdf8 : 0x0284c7,
          transparent: true,
          opacity: dark ? 0.58 : 0.65,
        }),
      ),
    );
  }

  // Unit square / unit cube shaded region (visualizing |det A|)
  if (config.showUnitRegion) {
    const detColor = result.determinant >= 0 ? 0x38bdf8 : 0xf43f5e;
    if (is2d) {
      const p0 = toWorld(matMulVec3(m, [0, 0, 0]));
      const p1 = toWorld(matMulVec3(m, [1, 0, 0]));
      const p2 = toWorld(matMulVec3(m, [1, 1, 0]));
      const p3 = toWorld(matMulVec3(m, [0, 1, 0]));
      const geo = new THREE.BufferGeometry();
      geo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(
          [
            p0.x,
            p0.y,
            0.01,
            p1.x,
            p1.y,
            0.01,
            p2.x,
            p2.y,
            0.01,
            p0.x,
            p0.y,
            0.01,
            p2.x,
            p2.y,
            0.01,
            p3.x,
            p3.y,
            0.01,
          ],
          3,
        ),
      );
      geo.computeVertexNormals();
      root.add(
        new THREE.Mesh(
          geo,
          new THREE.MeshBasicMaterial({
            color: detColor,
            transparent: true,
            opacity: 0.24,
            side: THREE.DoubleSide,
          }),
        ),
      );
    } else {
      const box = new THREE.BoxGeometry(1, 1, 1);
      box.translate(0.5, 0.5, 0.5);
      const pos = box.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i += 1) {
        const vx = pos.getX(i);
        const vy = pos.getY(i);
        const vz = pos.getZ(i);
        const tv = toWorld(matMulVec3(m, [vx, vy, vz]));
        pos.setXYZ(i, tv.x, tv.y, tv.z);
      }
      box.computeVertexNormals();
      root.add(
        new THREE.Mesh(
          box,
          new THREE.MeshStandardMaterial({
            color: detColor,
            transparent: true,
            opacity: 0.26,
            roughness: 0.4,
            side: THREE.DoubleSide,
          }),
        ),
      );
    }
  }

  // Real eigenvector span lines
  if (config.showEigenvectors) {
    const eigenColors = [0xa855f7, 0xeab308, 0x06b6d4];
    result.eigen.forEach((ev, idx) => {
      if (Math.abs(ev.imag) > 1e-6 || !ev.vector) return;
      const dir = toWorld(ev.vector).normalize();
      const span = 4.2;
      const geo = new THREE.BufferGeometry().setFromPoints([
        dir.clone().multiplyScalar(-span),
        dir.clone().multiplyScalar(span),
      ]);
      const line = new THREE.Line(
        geo,
        new THREE.LineDashedMaterial({
          color: eigenColors[idx % eigenColors.length],
          dashSize: 0.22,
          gapSize: 0.14,
        }),
      );
      line.computeLineDistances();
      root.add(line);

      // Scaled eigenvector arrow
      const scaled = toWorld([
        ev.vector[0] * (1 - config.t + config.t * ev.real),
        ev.vector[1] * (1 - config.t + config.t * ev.real),
        ev.vector[2] * (1 - config.t + config.t * ev.real),
      ]);
      root.add(
        makeVectorArrow(
          new THREE.Vector3(0, 0, 0),
          scaled,
          eigenColors[idx % eigenColors.length]!,
          extent,
          0.75,
        ),
      );
    });
  }

  // Brushed metallic basis vectors i, j, (k) + clickable vertex pins
  const origin = new THREE.Vector3(0, 0, 0);
  addMachinedOriginHub(root, extent);
  const wI = toWorld(result.basisI);
  const wJ = toWorld(result.basisJ);
  const wK = toWorld(result.basisK);
  root.add(makeVectorArrow(origin, wI, METAL_I_HEX, extent, 1.0));
  root.add(makeVectorArrow(origin, wJ, METAL_J_HEX, extent, 1.0));
  addInteractiveVertexPin(
    pickTargetsOut,
    root,
    wI,
    extent,
    METAL_I_HEX,
    {
      id: 'la-i',
      symbol: "î'",
      coordsText: is2d
        ? `(${fmtTipNum(result.basisI[0])}, ${fmtTipNum(result.basisI[1])})`
        : `(${fmtTipNum(result.basisI[0])}, ${fmtTipNum(result.basisI[1])}, ${fmtTipNum(result.basisI[2])})`,
      worldPos: wI,
      accentCss: '#e11d48',
      alwaysShowWhenZoomed: true,
    },
    vertices,
  );
  addInteractiveVertexPin(
    pickTargetsOut,
    root,
    wJ,
    extent,
    METAL_J_HEX,
    {
      id: 'la-j',
      symbol: "ĵ'",
      coordsText: is2d
        ? `(${fmtTipNum(result.basisJ[0])}, ${fmtTipNum(result.basisJ[1])})`
        : `(${fmtTipNum(result.basisJ[0])}, ${fmtTipNum(result.basisJ[1])}, ${fmtTipNum(result.basisJ[2])})`,
      worldPos: wJ,
      accentCss: '#10b981',
      alwaysShowWhenZoomed: true,
    },
    vertices,
  );
  if (!is2d) {
    root.add(makeVectorArrow(origin, wK, METAL_K_HEX, extent, 1.0));
    addInteractiveVertexPin(
      pickTargetsOut,
      root,
      wK,
      extent,
      METAL_K_HEX,
      {
        id: 'la-k',
        symbol: "k̂'",
        coordsText: `(${fmtTipNum(result.basisK[0])}, ${fmtTipNum(result.basisK[1])}, ${fmtTipNum(result.basisK[2])})`,
        worldPos: wK,
        accentCss: '#3b82f6',
        alwaysShowWhenZoomed: true,
      },
      vertices,
    );
  }

  // Custom vectors
  for (const vec of result.transformedVectors) {
    const colorNum =
      parseInt(vec.color.replace('#', ''), 16) || METAL_BRASS_HEX;
    const wv = toWorld(vec.current);
    root.add(makeVectorArrow(origin, wv, colorNum, extent, 0.9));
    addInteractiveVertexPin(
      pickTargetsOut,
      root,
      wv,
      extent,
      colorNum,
      {
        id: `la-vec-${vec.id}`,
        symbol: vec.label,
        coordsText: is2d
          ? `(${fmtTipNum(vec.current[0])}, ${fmtTipNum(vec.current[1])})`
          : `(${fmtTipNum(vec.current[0])}, ${fmtTipNum(vec.current[1])}, ${fmtTipNum(vec.current[2])})`,
        worldPos: wv,
        accentCss: vec.color,
        alwaysShowWhenZoomed: false,
      },
      vertices,
    );
  }

  // 3Blue1Brown SVD: Unit Circle -> Transformed Ellipse + Singular Axes
  if (is2d && config.showSvdEllipse && result.svd2d) {
    const { unitCircle, transformedEllipse, v1, v2 } = result.svd2d;
    const circlePts = unitCircle.map(
      ([x, y]) => new THREE.Vector3(x, y, 0.015),
    );
    const circleGeo = new THREE.BufferGeometry().setFromPoints(circlePts);
    const circleLine = new THREE.Line(
      circleGeo,
      new THREE.LineDashedMaterial({
        color: dark ? 0x94a3b8 : 0x64748b,
        dashSize: 0.14,
        gapSize: 0.1,
        transparent: true,
        opacity: 0.65,
      }),
    );
    circleLine.computeLineDistances();
    root.add(circleLine);

    const ellipsePts = transformedEllipse.map(
      ([x, y]) => new THREE.Vector3(x, y, 0.025),
    );
    const ellipseGeo = new THREE.BufferGeometry().setFromPoints(ellipsePts);
    root.add(
      new THREE.Line(
        ellipseGeo,
        new THREE.LineBasicMaterial({ color: METAL_BRASS_HEX }),
      ),
    );

    const axis1 = toWorld(matMulVec3(m, [v1[0], v1[1], 0]));
    const axis2 = toWorld(matMulVec3(m, [v2[0], v2[1], 0]));
    root.add(makeVectorArrow(origin, axis1, METAL_BRASS_HEX, extent, 0.85));
    root.add(makeVectorArrow(origin, axis2, METAL_VIOLET_HEX, extent, 0.85));
  }

  return {
    ticks,
    vertices,
    zoomRevealDist: is2d
      ? Math.max(4.5, extent * 1.48)
      : Math.max(5.2, extent * 1.6),
    currentStepExtent: extent,
  };
}

function buildGradient3dScene(
  root: THREE.Group,
  config: Gradient3dConfig,
  result: Gradient3dResult,
  dark: boolean,
): void {
  if (!result.ok || result.xValues.length < 2 || result.yValues.length < 2)
    return;
  const xMin = result.xValues[0]!;
  const xMax = result.xValues[result.xValues.length - 1]!;
  const yMin = result.yValues[0]!;
  const yMax = result.yValues[result.yValues.length - 1]!;
  const zMin = result.zMin;
  const zMax = result.zMax;
  const zRange = Math.max(1e-6, zMax - zMin);

  const scaleX = (x: number) =>
    ((x - xMin) / Math.max(1e-6, xMax - xMin) - 0.5) * 6;
  const scaleY = (y: number) =>
    ((y - yMin) / Math.max(1e-6, yMax - yMin) - 0.5) * 6;
  const scaleZ = (z: number) => ((z - zMin) / zRange) * 2.6 - 1.0;

  const toWorld = (x: number, y: number, z: number) =>
    mathToThree(scaleX(x), scaleY(y), scaleZ(z));

  // Surface geometry with GLSL analytic iso-contour shader
  const rows = result.yValues.length;
  const cols = result.xValues.length;
  const positions: number[] = [];
  const rawZs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const zVal = result.zGrid[r]?.[c] ?? zMin;
      const p = toWorld(result.xValues[c]!, result.yValues[r]!, zVal);
      positions.push(p.x, p.y, p.z);
      rawZs.push(zVal);
    }
  }

  for (let r = 0; r < rows - 1; r += 1) {
    for (let c = 0; c < cols - 1; c += 1) {
      if (result.gaps?.has(r * cols + c)) continue;
      const z00 = result.zGrid[r]?.[c];
      const z10 = result.zGrid[r]?.[c + 1];
      const z01 = result.zGrid[r + 1]?.[c];
      const z11 = result.zGrid[r + 1]?.[c + 1];
      if (z00 === null || z10 === null || z01 === null || z11 === null)
        continue;
      const i00 = r * cols + c;
      const i10 = i00 + 1;
      const i01 = (r + 1) * cols + c;
      const i11 = i01 + 1;
      indices.push(i00, i10, i11, i00, i11, i01);
    }
  }

  const surfGeo = new THREE.BufferGeometry();
  surfGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3),
  );
  surfGeo.setAttribute('aRawZ', new THREE.Float32BufferAttribute(rawZs, 1));
  surfGeo.setIndex(indices);
  surfGeo.computeVertexNormals();

  root.add(
    new THREE.Mesh(
      surfGeo,
      createSurfaceContourShaderMaterial({
        zMin,
        zMax,
        dark,
        showContours: config.showContours,
        contourCount: 14,
      }),
    ),
  );

  // Subtle wireframe grid lines on surface
  const wirePts: number[] = [];
  const stride = Math.max(1, Math.floor(cols / 14));
  for (let r = 0; r < rows; r += stride) {
    for (let c = 0; c < cols - 1; c += 1) {
      if (result.gaps?.has(r * cols + c)) continue;
      const z0 = result.zGrid[r]?.[c];
      const z1 = result.zGrid[r]?.[c + 1];
      if (z0 === null || z1 === null || z0 === undefined || z1 === undefined)
        continue;
      const p0 = toWorld(result.xValues[c]!, result.yValues[r]!, z0);
      const p1 = toWorld(result.xValues[c + 1]!, result.yValues[r]!, z1);
      wirePts.push(p0.x, p0.y + 0.008, p0.z, p1.x, p1.y + 0.008, p1.z);
    }
  }
  for (let c = 0; c < cols; c += stride) {
    for (let r = 0; r < rows - 1; r += 1) {
      if (result.gaps?.has(r * cols + c)) continue;
      const z0 = result.zGrid[r]?.[c];
      const z1 = result.zGrid[r + 1]?.[c];
      if (z0 === null || z1 === null || z0 === undefined || z1 === undefined)
        continue;
      const p0 = toWorld(result.xValues[c]!, result.yValues[r]!, z0);
      const p1 = toWorld(result.xValues[c]!, result.yValues[r + 1]!, z1);
      wirePts.push(p0.x, p0.y + 0.008, p0.z, p1.x, p1.y + 0.008, p1.z);
    }
  }
  const wireGeo = new THREE.BufferGeometry();
  wireGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(wirePts, 3),
  );
  root.add(
    new THREE.LineSegments(
      wireGeo,
      new THREE.LineBasicMaterial({
        color: dark ? 0x0f172a : 0xffffff,
        transparent: true,
        opacity: dark ? 0.22 : 0.2,
      }),
    ),
  );

  // Floor reference grid & contour projection
  const floorY = -1.35;
  const gridHelper = new THREE.GridHelper(
    6,
    12,
    dark ? 0xcbd5e1 : 0x94a3b8,
    dark ? 0x64748b : 0xe2e8f0,
  );
  gridHelper.position.y = floorY;
  root.add(gridHelper);

  if (config.showContours) {
    // Project 5 iso-level contour markers on floor
    const levels = 6;
    const contourPts: number[] = [];
    for (let lv = 1; lv < levels; lv += 1) {
      const iso = zMin + (zRange * lv) / levels;
      for (let r = 0; r < rows - 1; r += 1) {
        for (let c = 0; c < cols - 1; c += 1) {
          if (result.gaps?.has(r * cols + c)) continue;
          const z0 = result.zGrid[r]?.[c];
          const z1 = result.zGrid[r]?.[c + 1];
          const z2 = result.zGrid[r + 1]?.[c];
          if (z0 == null || z1 == null || z2 == null) continue;
          if ((z0 - iso) * (z1 - iso) < 0) {
            const alpha = (iso - z0) / (z1 - z0);
            const x =
              result.xValues[c]! +
              alpha * (result.xValues[c + 1]! - result.xValues[c]!);
            const p = mathToThree(
              scaleX(x),
              scaleY(result.yValues[r]!),
              floorY + 0.02,
            );
            contourPts.push(p.x, p.y, p.z);
          }
          if ((z0 - iso) * (z2 - iso) < 0) {
            const alpha = (iso - z0) / (z2 - z0);
            const y =
              result.yValues[r]! +
              alpha * (result.yValues[r + 1]! - result.yValues[r]!);
            const p = mathToThree(
              scaleX(result.xValues[c]!),
              scaleY(y),
              floorY + 0.02,
            );
            contourPts.push(p.x, p.y, p.z);
          }
        }
      }
    }
    if (contourPts.length > 0) {
      const cGeo = new THREE.BufferGeometry();
      cGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(contourPts, 3),
      );
      root.add(
        new THREE.Points(
          cGeo,
          new THREE.PointsMaterial({
            color: dark ? 0x94a3b8 : 0x475569,
            size: 0.026,
            transparent: true,
            opacity: 0.6,
          }),
        ),
      );
    }
  }

  // Optimizer trajectories & active markers
  let leadPoint: {
    x: number;
    y: number;
    z: number;
    gx: number;
    gy: number;
  } | null = null;
  for (let optIdx = 0; optIdx < config.optimizers.length; optIdx += 1) {
    const opt = config.optimizers[optIdx]!;
    const fullPath = result.trajectories[opt];
    if (!fullPath || fullPath.length === 0) continue;
    const endIdx = Math.max(
      0,
      Math.min(fullPath.length - 1, Math.round(config.currentStep)),
    );
    const slice = fullPath.slice(0, endIdx + 1);
    const colorHex = OPTIMIZER_COLORS[opt];
    const liftY = 0.028 + optIdx * 0.008;

    const worldPts = slice.map((pt) => {
      const p = toWorld(pt.x, pt.y, pt.z);
      p.y += liftY;
      return p;
    });
    if (worldPts.length >= 2) {
      const lineGeo = new THREE.BufferGeometry().setFromPoints(worldPts);
      root.add(
        new THREE.Line(
          lineGeo,
          new THREE.LineBasicMaterial({ color: colorHex }),
        ),
      );
      // Floor shadow projection of trajectory
      const floorPts = worldPts.map(
        (p) => new THREE.Vector3(p.x, floorY + 0.02, p.z),
      );
      root.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(floorPts),
          new THREE.LineBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: 0.32,
          }),
        ),
      );
    }

    const active = slice[slice.length - 1]!;
    const activeWorld = worldPts[worldPts.length - 1]!;
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 16, 16),
      new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 0.28,
        roughness: 0.25,
      }),
    );
    ball.position.copy(activeWorld);
    root.add(ball);

    if (!leadPoint) {
      leadPoint = active;
    }
  }

  // Tangent plane & negative gradient descent arrow at lead point
  if (config.showTangentPlane && leadPoint) {
    const p0 = toWorld(leadPoint.x, leadPoint.y, leadPoint.z);
    const dxStep = 0.34;
    const dyStep = 0.34;
    const corners: THREE.Vector3[] = [];
    for (const [ox, oy] of [
      [-dxStep, -dyStep],
      [dxStep, -dyStep],
      [dxStep, dyStep],
      [-dxStep, dyStep],
    ] as const) {
      const tx = leadPoint.x + ox;
      const ty = leadPoint.y + oy;
      const tz = leadPoint.z + leadPoint.gx * ox + leadPoint.gy * oy;
      const cp = toWorld(tx, ty, tz);
      cp.y += 0.022;
      corners.push(cp);
    }
    const tpGeo = new THREE.BufferGeometry();
    tpGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          corners[0]!.x,
          corners[0]!.y,
          corners[0]!.z,
          corners[1]!.x,
          corners[1]!.y,
          corners[1]!.z,
          corners[2]!.x,
          corners[2]!.y,
          corners[2]!.z,
          corners[0]!.x,
          corners[0]!.y,
          corners[0]!.z,
          corners[2]!.x,
          corners[2]!.y,
          corners[2]!.z,
          corners[3]!.x,
          corners[3]!.y,
          corners[3]!.z,
        ],
        3,
      ),
    );
    tpGeo.computeVertexNormals();
    root.add(
      new THREE.Mesh(
        tpGeo,
        new THREE.MeshBasicMaterial({
          color: 0xfacc15,
          transparent: true,
          opacity: 0.14,
          side: THREE.DoubleSide,
        }),
      ),
    );
    const borderGeo = new THREE.BufferGeometry().setFromPoints([
      corners[0]!,
      corners[1]!,
      corners[2]!,
      corners[3]!,
      corners[0]!,
    ]);
    root.add(
      new THREE.Line(
        borderGeo,
        new THREE.LineBasicMaterial({
          color: 0xfacc15,
          transparent: true,
          opacity: 0.65,
        }),
      ),
    );

    // Slim -grad descent direction arrow
    const gLen = Math.hypot(leadPoint.gx, leadPoint.gy);
    if (gLen > 1e-4) {
      const target = toWorld(
        leadPoint.x - (leadPoint.gx / gLen) * 0.55,
        leadPoint.y - (leadPoint.gy / gLen) * 0.55,
        leadPoint.z,
      );
      const arrowDir = target.clone().sub(p0);
      arrowDir.y = 0;
      root.add(
        makeVectorArrow(
          p0.clone().add(new THREE.Vector3(0, 0.05, 0)),
          arrowDir,
          METAL_BRASS_HEX,
          4.2,
          0.9,
        ),
      );
    }
  }
}

function buildVectorField3dScene(
  root: THREE.Group,
  result: VectorField3dResult,
  dark: boolean,
): void {
  if (!result.ok) return;
  const maxMag = Math.max(1e-5, result.maxMagnitude);

  // Subtle bounding box axes
  const axes = new THREE.AxesHelper(2.6);
  root.add(axes);

  const grid = new THREE.GridHelper(
    5,
    10,
    dark ? 0xcbd5e1 : 0x94a3b8,
    dark ? 0x64748b : 0xe2e8f0,
  );
  grid.position.y = -2.3;
  root.add(grid);

  // GPU InstancedMesh Vector Lattice Arrows (2 draw calls total instead of 2*N^3)
  const validArrows = result.arrows.filter((a) => a.magnitude >= 1e-4);
  if (validArrows.length > 0) {
    const unitShaftGeo = new THREE.CylinderGeometry(0.007, 0.007, 1, 6);
    unitShaftGeo.translate(0, 0.5, 0);
    const unitHeadGeo = new THREE.ConeGeometry(0.018, 1, 8);
    unitHeadGeo.translate(0, 0.5, 0);
    const instMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
    });

    const shaftInst = new THREE.InstancedMesh(
      unitShaftGeo,
      instMat,
      validArrows.length,
    );
    const headInst = new THREE.InstancedMesh(
      unitHeadGeo,
      instMat.clone(),
      validArrows.length,
    );

    const up = new THREE.Vector3(0, 1, 0);
    const dummyPos = new THREE.Vector3();
    const dummyDir = new THREE.Vector3();
    const dummyQuat = new THREE.Quaternion();
    const dummyScale = new THREE.Vector3();
    const shaftMat4 = new THREE.Matrix4();
    const headMat4 = new THREE.Matrix4();

    validArrows.forEach((arrow, idx) => {
      const norm = Math.min(1, arrow.magnitude / maxMag);
      const len = 0.25 + norm * 0.58;
      const headLen = Math.min(0.14, len * 0.28);
      const shaftLen = Math.max(0.02, len - headLen);

      dummyPos.copy(
        mathToThree(arrow.origin[0], arrow.origin[1], arrow.origin[2]),
      );
      dummyDir
        .copy(mathToThree(arrow.vector[0], arrow.vector[1], arrow.vector[2]))
        .normalize();
      dummyQuat.setFromUnitVectors(up, dummyDir);

      dummyScale.set(1, shaftLen, 1);
      shaftMat4.compose(dummyPos, dummyQuat, dummyScale);
      shaftInst.setMatrixAt(idx, shaftMat4);

      const headPos = dummyPos.clone().addScaledVector(dummyDir, shaftLen);
      dummyScale.set(1, headLen, 1);
      headMat4.compose(headPos, dummyQuat, dummyScale);
      headInst.setMatrixAt(idx, headMat4);

      const col = heightColor(norm, dark);
      shaftInst.setColorAt(idx, col);
      headInst.setColorAt(idx, col);
    });

    shaftInst.instanceMatrix.needsUpdate = true;
    headInst.instanceMatrix.needsUpdate = true;
    if (shaftInst.instanceColor) shaftInst.instanceColor.needsUpdate = true;
    if (headInst.instanceColor) headInst.instanceColor.needsUpdate = true;
    root.add(shaftInst, headInst);
  }

  // RK4 Streamlines
  const streamColors = [
    0x38bdf8, 0xf59e0b, 0x34d399, 0xf472b6, 0xa78bfa, 0xfb7185,
  ];
  result.streamlines.forEach((pts, idx) => {
    const worldPts = pts.map(([x, y, z]) => mathToThree(x, y, z));
    if (worldPts.length < 2) return;
    const geo = new THREE.BufferGeometry().setFromPoints(worldPts);
    root.add(
      new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({
          color: streamColors[idx % streamColors.length],
          transparent: true,
          opacity: 0.9,
        }),
      ),
    );
  });
}

function buildParametric3dScene(
  root: THREE.Group,
  curve: ParametricCurve3dData,
  dark: boolean,
): void {
  const axes = new THREE.AxesHelper(2.8);
  root.add(axes);
  const grid = new THREE.GridHelper(
    6,
    12,
    dark ? 0xcbd5e1 : 0x94a3b8,
    dark ? 0x64748b : 0xe2e8f0,
  );
  grid.position.y = -2.0;
  root.add(grid);

  if (curve.points.length < 2) return;
  let maxAbs = 1e-5;
  for (const [x, y, z] of curve.points) {
    maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(y), Math.abs(z));
  }
  const scale = 2.4 / maxAbs;
  const worldPts = curve.points.map(([x, y, z]) =>
    mathToThree(x * scale, y * scale, z * scale),
  );
  const geo = new THREE.BufferGeometry().setFromPoints(worldPts);
  root.add(
    new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x38bdf8 })),
  );

  // Subtle start & end nodes
  const startDot = new THREE.Mesh(
    new THREE.SphereGeometry(0.05, 14, 14),
    new THREE.MeshStandardMaterial({ color: 0x10b981 }),
  );
  startDot.position.copy(worldPts[0]!);
  root.add(startDot);

  // Tangent velocity vector at midpoint
  if (curve.tangentOrigin && curve.tangentVector) {
    const o = mathToThree(
      curve.tangentOrigin[0] * scale,
      curve.tangentOrigin[1] * scale,
      curve.tangentOrigin[2] * scale,
    );
    const dir = mathToThree(
      curve.tangentVector[0],
      curve.tangentVector[1],
      curve.tangentVector[2],
    );
    if (dir.length() > 1e-4) {
      dir.normalize().multiplyScalar(0.85);
      root.add(makeVectorArrow(o, dir, METAL_BRASS_HEX, 4.0, 0.9));
    }
  }
}

function GradientLossHud({
  config,
  result,
}: {
  config: Gradient3dConfig;
  result: Gradient3dResult;
}) {
  const w = 216;
  const h = 76;
  const padL = 8;
  const padR = 8;
  const padT = 8;
  const padB = 8;

  let minL = Infinity;
  let maxL = -Infinity;
  const maxSteps = Math.max(1, config.steps);
  for (const opt of config.optimizers) {
    for (const pt of result.trajectories[opt] ?? []) {
      if (Number.isFinite(pt.z)) {
        if (pt.z < minL) minL = pt.z;
        if (pt.z > maxL) maxL = pt.z;
      }
    }
  }
  if (!Number.isFinite(minL) || !Number.isFinite(maxL)) return null;
  const rangeL = Math.max(1e-5, maxL - minL);
  const toX = (s: number) => padL + ((w - padL - padR) * s) / maxSteps;
  const toY = (v: number) =>
    h - padB - ((h - padT - padB) * (v - minL)) / rangeL;

  const curStep = Math.max(
    0,
    Math.min(maxSteps, Math.round(config.currentStep)),
  );
  const cursorX = toX(curStep);

  const colorStr: Record<GradientOptimizerKind, string> = {
    sgd: '#f97316',
    momentum: '#3b82f6',
    adam: '#10b981',
  };

  return (
    <div className="math-loss-hud" aria-label="实时 Loss 收敛曲线">
      <div className="math-loss-hud-head">
        <span>Loss 收敛曲线</span>
        <span className="math-mono">Step {curStep}</span>
      </div>
      <svg className="math-loss-hud-svg" viewBox={`0 0 ${w} ${h}`}>
        <line
          x1={padL}
          y1={h - padB}
          x2={w - padR}
          y2={h - padB}
          className="math-loss-hud-axis"
        />
        <line
          x1={cursorX}
          y1={padT}
          x2={cursorX}
          y2={h - padB}
          className="math-loss-hud-cursor"
        />
        {config.optimizers.map((opt) => {
          const pts = result.trajectories[opt] ?? [];
          if (pts.length < 2) return null;
          const d = pts
            .map(
              (pt, idx) =>
                `${idx === 0 ? 'M' : 'L'}${toX(pt.step).toFixed(1)},${toY(pt.z).toFixed(1)}`,
            )
            .join(' ');
          const activePt = pts[Math.min(pts.length - 1, curStep)]!;
          return (
            <g key={opt}>
              <path
                d={d}
                fill="none"
                stroke={colorStr[opt]}
                strokeWidth={1.6}
                strokeLinejoin="round"
              />
              <circle
                cx={toX(activePt.step)}
                cy={toY(activePt.z)}
                r={2.8}
                fill={colorStr[opt]}
              />
            </g>
          );
        })}
      </svg>
      <div className="math-loss-hud-legend">
        {config.optimizers.map((opt) => {
          const pts = result.trajectories[opt] ?? [];
          const activePt = pts[Math.min(pts.length - 1, curStep)];
          if (!activePt) return null;
          return (
            <span key={opt} className="math-loss-hud-item">
              <i
                className="math-loss-hud-dot"
                style={{ backgroundColor: colorStr[opt] }}
              />
              {opt.toUpperCase()} {activePt.z.toFixed(2)}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function ThreeMathViewport({
  theme,
  scene,
  linAlgPlaying = false,
  onToggleLinAlgPlay,
  onScrubLinAlgT,
  gradPlaying = false,
  onToggleGradPlay,
  onScrubGradStep,
}: ThreeMathViewportProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const hudTicksLayerRef = useRef<HTMLDivElement | null>(null);
  const hudVerticesLayerRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [hudAnchors, setHudAnchors] = useState<HudSceneAnchors>({
    ticks: [],
    vertices: [],
    zoomRevealDist: 6.5,
    currentStepExtent: 4.0,
  });
  const [pinnedVertexId, setPinnedVertexId] = useState<string | null>(null);
  const [hoveredVertexId, setHoveredVertexId] = useState<string | null>(null);
  const [gizmoMode, setGizmoMode] = useState<GizmoInteractMode>('rotate');
  const [axisScale, setAxisScale] =
    useState<AxisStretchScale>(DEFAULT_AXIS_STRETCH);

  const phase = useWorkspacePhase('math');
  const invalidateRef = useRef<(() => void) | null>(null);
  // Props, projected labels and selection may change without moving the camera.
  useEffect(() => {
    invalidateRef.current?.();
  });
  const released = phase === 'suspended' || phase === 'evicted';
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const contentGroupRef = useRef<THREE.Group | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const threeSceneRef = useRef<THREE.Scene | null>(null);
  const pickTargetsRef = useRef<THREE.Object3D[]>([]);
  const scaleGizmoHitsRef = useRef<THREE.Object3D[]>([]);
  const gizmoSyncRef = useRef<((q: THREE.Quaternion) => void) | null>(null);
  const gizmoModeRef = useRef<GizmoInteractMode>('rotate');
  const axisScaleRef = useRef<AxisStretchScale>(DEFAULT_AXIS_STRETCH);
  const is3dScene =
    scene.kind === 'linear-algebra'
      ? scene.config.dimension === 3
      : scene.kind === 'matrix-process'
        ? scene.geometry.dimension === 3
        : true;
  const is3dSceneRef = useRef<boolean>(is3dScene);
  const hudAnchorsRef = useRef<HudSceneAnchors>(hudAnchors);
  const pinnedVertexIdRef = useRef<string | null>(null);
  const hoveredVertexIdRef = useRef<string | null>(null);
  const desiredCamPosRef = useRef<THREE.Vector3 | null>(null);
  const lastModeKeyRef = useRef<string>('');
  const lastStepExtentRef = useRef<number>(4);

  const dark = theme !== 'light';
  gizmoModeRef.current = gizmoMode;
  axisScaleRef.current = axisScale;
  is3dSceneRef.current = is3dScene;
  hudAnchorsRef.current = hudAnchors;
  pinnedVertexIdRef.current = pinnedVertexId;
  hoveredVertexIdRef.current = hoveredVertexId;

  // Initialize persistent Three.js context + Metallic Studio Environment once
  useEffect(() => {
    if (released) return;
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      setWebglError(
        err instanceof Error ? err.message : '无法初始化 WebGL2 渲染器',
      );
      return;
    }

    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(
      Math.max(1, host.clientWidth),
      Math.max(1, host.clientHeight),
    );
    host.replaceChildren(renderer.domElement);

    const threeScene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(
      42,
      Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight),
      0.05,
      1000,
    );
    camera.position.set(5.4, 4.3, 6.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxDistance = 260;
    controls.minDistance = 0.8;

    // Yield smooth auto-camera framing immediately when user manually drags/zooms
    const handleControlStart = () => {
      desiredCamPosRef.current = null;
    };
    controls.addEventListener('start', handleControlStart);

    const ambient = new THREE.AmbientLight(0xffffff, 0.55);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.05);
    keyLight.position.set(8, 12, 9);
    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.42);
    fillLight.position.set(-7, 5, -8);
    threeScene.add(ambient, keyLight, fillLight);

    const contentGroup = new THREE.Group();
    threeScene.add(contentGroup);

    const { group: scaleGizmoGroup, hitTargets: scaleGizmoHits } =
      buildInSceneScaleGizmo('z-up');
    scaleGizmoGroup.visible = false;
    threeScene.add(scaleGizmoGroup);

    rendererRef.current = renderer;
    threeSceneRef.current = threeScene;
    cameraRef.current = camera;
    controlsRef.current = controls;
    contentGroupRef.current = contentGroup;
    scaleGizmoHitsRef.current = scaleGizmoHits;

    // Raycaster for precision vertex pin hover & click inspection + 3D Blender scale gizmo
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const scaledAnchorScratch = new THREE.Vector3();
    let pointerDownPos: { x: number; y: number } | null = null;
    let activeAxisStretch: {
      axis: GizmoAxisKey;
      screenDirX: number;
      screenDirY: number;
      startX: number;
      startY: number;
      startScale: number;
      pointerId: number;
    } | null = null;

    const pickVertex = (clientX: number, clientY: number): string | null => {
      const targets = pickTargetsRef.current;
      if (targets.length === 0) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(targets, false);
      const hitId = hits[0]?.object?.userData?.vertexAnchorId;
      return typeof hitId === 'string' ? hitId : null;
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (activeAxisStretch && activeAxisStretch.pointerId === ev.pointerId) {
        const dx = ev.clientX - activeAxisStretch.startX;
        const dy = ev.clientY - activeAxisStretch.startY;
        const projPx =
          dx * activeAxisStretch.screenDirX + dy * activeAxisStretch.screenDirY;
        const nextVal = clampAxisStretch(
          activeAxisStretch.startScale * Math.exp(projPx * 0.0085),
        );
        const nextScale: AxisStretchScale = {
          ...axisScaleRef.current,
          [activeAxisStretch.axis]: nextVal,
        };
        axisScaleRef.current = nextScale;
        setAxisScale(nextScale);
        renderer.domElement.style.cursor = 'ew-resize';
        return;
      }
      if (
        is3dSceneRef.current &&
        gizmoModeRef.current === 'stretch' &&
        scaleGizmoHitsRef.current.length > 0
      ) {
        const rect = renderer.domElement.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
          pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(pointerNdc, camera);
          if (
            raycaster.intersectObjects(scaleGizmoHitsRef.current, false)
              .length > 0
          ) {
            renderer.domElement.style.cursor = 'grab';
            return;
          }
        }
      }
      const hit = pickVertex(ev.clientX, ev.clientY);
      renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
      setHoveredVertexId((prev) => (prev === hit ? prev : hit));
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      if (
        is3dSceneRef.current &&
        gizmoModeRef.current === 'stretch' &&
        scaleGizmoHitsRef.current.length > 0
      ) {
        const rect = renderer.domElement.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
          pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(pointerNdc, camera);
          const gHits = raycaster.intersectObjects(
            scaleGizmoHitsRef.current,
            false,
          );
          const gMeta = gHits[0]?.object.userData.scaleGizmoHandle as
            InSceneScaleGizmoHandleMeta | undefined;
          if (gMeta) {
            const oScreen = { x: 0, y: 0, visible: false };
            const tScreen = { x: 0, y: 0, visible: false };
            projectToScreen(
              new THREE.Vector3(0, 0, 0),
              camera,
              rect.width,
              rect.height,
              oScreen,
            );
            projectToScreen(
              gMeta.worldDir.clone(),
              camera,
              rect.width,
              rect.height,
              tScreen,
            );
            const sdx = tScreen.x - oScreen.x;
            const sdy = tScreen.y - oScreen.y;
            const sLen = Math.hypot(sdx, sdy) || 1;
            activeAxisStretch = {
              axis: gMeta.axis,
              screenDirX: sdx / sLen,
              screenDirY: sdy / sLen,
              startX: ev.clientX,
              startY: ev.clientY,
              startScale: axisScaleRef.current[gMeta.axis],
              pointerId: ev.pointerId,
            };
            controls.enabled = false;
            try {
              renderer.domElement.setPointerCapture(ev.pointerId);
            } catch {
              // ignore
            }
            return;
          }
        }
      }
      pointerDownPos = { x: ev.clientX, y: ev.clientY };
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (activeAxisStretch && activeAxisStretch.pointerId === ev.pointerId) {
        activeAxisStretch = null;
        controls.enabled = true;
        renderer.domElement.style.cursor = 'grab';
        try {
          if (renderer.domElement.hasPointerCapture(ev.pointerId)) {
            renderer.domElement.releasePointerCapture(ev.pointerId);
          }
        } catch {
          // ignore
        }
        return;
      }
      if (ev.button !== 0 || !pointerDownPos) return;
      const distMoved = Math.hypot(
        ev.clientX - pointerDownPos.x,
        ev.clientY - pointerDownPos.y,
      );
      pointerDownPos = null;
      if (distMoved > 5) return; // Ignore orbit drags
      const hit = pickVertex(ev.clientX, ev.clientY);
      setPinnedVertexId((prev) => (hit ? (prev === hit ? null : hit) : null));
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const screenTmp = { x: 0, y: 0, visible: false };
    const animate = () => {
      if (desiredCamPosRef.current) {
        camera.position.lerp(desiredCamPosRef.current, 0.14);
        if (camera.position.distanceTo(desiredCamPosRef.current) < 0.03) {
          camera.position.copy(desiredCamPosRef.current);
          desiredCamPosRef.current = null;
        }
      }
      controls.update();

      const camDist = camera.position.distanceTo(controls.target);
      if (is3dSceneRef.current) {
        const [sx, sy, sz] = axisStretchToWorldScale(
          axisScaleRef.current,
          'z-up',
        );
        contentGroup.scale.set(sx, sy, sz);
        const showScaleGizmo = gizmoModeRef.current === 'stretch';
        scaleGizmoGroup.visible = showScaleGizmo;
        if (showScaleGizmo) {
          scaleGizmoGroup.position.set(0, 0, 0);
          scaleGizmoGroup.scale.setScalar(Math.max(0.15, camDist * 0.145));
        }
        gizmoSyncRef.current?.(camera.quaternion);
      } else {
        contentGroup.scale.set(1, 1, 1);
        scaleGizmoGroup.visible = false;
      }

      renderer.render(threeScene, camera);

      // Direct-DOM 60fps screen projection for crisp hairline ticks & LOD vertex pins
      const w = host.clientWidth;
      const h = host.clientHeight;
      const anchors = hudAnchorsRef.current;
      const isZoomedClose = camDist <= anchors.zoomRevealDist;
      const zoomFade = isZoomedClose
        ? Math.min(
            1,
            (anchors.zoomRevealDist - camDist) /
              Math.max(0.6, anchors.zoomRevealDist * 0.25) +
              0.35,
          )
        : 0;

      const tickLayer = hudTicksLayerRef.current;
      if (tickLayer) {
        const children = tickLayer.children;
        for (let i = 0; i < anchors.ticks.length; i += 1) {
          const el = children[i] as HTMLElement | undefined;
          if (!el) continue;
          const tk = anchors.ticks[i]!;
          scaledAnchorScratch.copy(tk.worldPos).multiply(contentGroup.scale);
          projectToScreen(scaledAnchorScratch, camera, w, h, screenTmp);
          if (!screenTmp.visible) {
            el.style.opacity = '0';
          } else {
            el.style.transform = `translate3d(${screenTmp.x.toFixed(1)}px, ${screenTmp.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
            el.style.opacity = tk.kind === 'axis' ? '0.88' : '0.58';
          }
        }
      }

      const vertexLayer = hudVerticesLayerRef.current;
      if (vertexLayer) {
        const pinnedId = pinnedVertexIdRef.current;
        const hoveredId = hoveredVertexIdRef.current;
        const children = vertexLayer.children;
        for (let i = 0; i < anchors.vertices.length; i += 1) {
          const el = children[i] as HTMLElement | undefined;
          if (!el) continue;
          const vx = anchors.vertices[i]!;
          const isPinned = pinnedId === vx.id;
          const isHovered = hoveredId === vx.id;
          const showByZoom = isZoomedClose && vx.alwaysShowWhenZoomed;
          if (!isPinned && !isHovered && !showByZoom) {
            el.style.opacity = '0';
            el.style.pointerEvents = 'none';
            continue;
          }
          scaledAnchorScratch.copy(vx.worldPos).multiply(contentGroup.scale);
          projectToScreen(scaledAnchorScratch, camera, w, h, screenTmp);
          if (!screenTmp.visible) {
            el.style.opacity = '0';
            el.style.pointerEvents = 'none';
          } else {
            el.style.transform = `translate3d(${screenTmp.x.toFixed(1)}px, ${screenTmp.y.toFixed(1)}px, 0)`;
            el.style.opacity = isPinned || isHovered ? '1' : String(zoomFade);
            el.style.pointerEvents = isPinned ? 'auto' : 'none';
          }
        }
      }
      return Boolean(desiredCamPosRef.current);
    };
    const loop = bindViewport(host, animate);
    invalidateRef.current = loop.invalidate;
    controls.addEventListener('change', loop.invalidate);
    const ro = new ResizeObserver(() => {
      loop.invalidate();
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(host);

    return () => {
      controls.removeEventListener('change', loop.invalidate);
      invalidateRef.current = null;
      loop.dispose();
      ro.disconnect();
      controls.removeEventListener('start', handleControlStart);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      disposeObject3D(contentGroup);
      disposeObject3D(scaleGizmoGroup);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      rendererRef.current = null;
      threeSceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      contentGroupRef.current = null;
      scaleGizmoHitsRef.current = [];
    };
  }, [released]);

  const getSceneExtent = (
    targetScene: ThreeMathScenePayload,
  ): { is2d: boolean; extent: number } => {
    if (targetScene.kind === 'matrix-process') {
      const geo = targetScene.geometry;
      const m = lerpMat3(geo.fromMatrix, geo.toMatrix, targetScene.tau);
      let ex = computeMatrixExtent(m, geo.dimension);
      if (geo.ghostMatrix)
        ex = Math.max(ex, computeMatrixExtent(geo.ghostMatrix, geo.dimension));
      if (geo.compareMatrix)
        ex = Math.max(
          ex,
          computeMatrixExtent(geo.compareMatrix, geo.dimension),
        );
      return {
        is2d: geo.dimension === 2,
        extent: Math.max(3.2, ex),
      };
    }
    if (targetScene.kind === 'gauss-3d') {
      return {
        is2d: false,
        extent: Math.max(4, targetScene.geometry.autoFitExtent),
      };
    }
    if (targetScene.kind === 'linear-algebra') {
      return {
        is2d: targetScene.config.dimension === 2,
        extent: computeMatrixExtent(
          targetScene.config.matrix,
          targetScene.config.dimension,
        ),
      };
    }
    return { is2d: false, extent: 4.2 };
  };

  const applyCameraPreset = (preset: CameraPreset) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    desiredCamPosRef.current = null;
    const { is2d, extent } = getSceneExtent(scene);
    const dist2d = Math.max(6.8, extent * 2.55);
    const scale3d = Math.max(0.9, extent / 4.0);
    ctrl.maxDistance = Math.max(60, extent * 8);
    ctrl.target.set(0, 0, 0);
    if (is2d && (preset === 'reset' || preset === 'front')) {
      cam.position.set(0, 0, dist2d);
    } else if (preset === 'top') {
      cam.position.set(0.01, Math.max(8.2, extent * 2.3), 0.01);
    } else if (preset === 'front') {
      cam.position.set(0, 1.4 * scale3d, Math.max(7.6, extent * 2.2));
    } else {
      cam.position.set(5.2 * scale3d, 4.1 * scale3d, 6.0 * scale3d);
    }
    ctrl.update();
  };

  // Rebuild math geometry whenever scene data or theme changes
  useEffect(() => {
    const contentGroup = contentGroupRef.current;
    const threeScene = threeSceneRef.current;
    if (!contentGroup || !threeScene) return;

    while (contentGroup.children.length > 0) {
      const child = contentGroup.children[0]!;
      disposeObject3D(child);
      contentGroup.remove(child);
    }
    const nextPickTargets: THREE.Object3D[] = [];
    let nextAnchors: HudSceneAnchors = {
      ticks: [],
      vertices: [],
      zoomRevealDist: 6.5,
      currentStepExtent: 4.0,
    };

    if (scene.kind === 'linear-algebra') {
      nextAnchors = buildLinearAlgebraScene(
        contentGroup,
        scene.config,
        scene.result,
        dark,
        nextPickTargets,
      );
    } else if (scene.kind === 'matrix-process') {
      nextAnchors = buildMatrixProcessScene(
        contentGroup,
        scene.geometry,
        scene.tau,
        dark,
        nextPickTargets,
      );
    } else if (scene.kind === 'gauss-3d') {
      nextAnchors = buildGauss3dScene(
        contentGroup,
        scene.geometry,
        dark,
        nextPickTargets,
      );
    } else if (scene.kind === 'gradient-3d') {
      buildGradient3dScene(contentGroup, scene.config, scene.result, dark);
    } else if (scene.kind === 'parametric-3d') {
      buildParametric3dScene(contentGroup, scene.curve, dark);
    } else {
      buildVectorField3dScene(contentGroup, scene.result, dark);
    }

    pickTargetsRef.current = nextPickTargets;
    setHudAnchors(nextAnchors);

    const { is2d, extent } = getSceneExtent(scene);
    const baseKey =
      scene.kind === 'linear-algebra'
        ? `${scene.kind}-${scene.config.dimension}`
        : scene.kind === 'matrix-process'
          ? `${scene.kind}-${scene.geometry.dimension}`
          : scene.kind;

    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (cam && ctrl) {
      const dist2d = Math.max(6.8, extent * 2.55);
      const scale3d = Math.max(0.9, extent / 4.0);
      ctrl.maxDistance = Math.max(60, extent * 8);

      if (lastModeKeyRef.current !== baseKey) {
        lastModeKeyRef.current = baseKey;
        lastStepExtentRef.current = extent;
        desiredCamPosRef.current = null;
        setPinnedVertexId(null);
        ctrl.target.set(0, 0, 0);
        if (is2d) {
          cam.position.set(0, 0, dist2d);
        } else {
          cam.position.set(5.2 * scale3d, 4.1 * scale3d, 6.0 * scale3d);
        }
        ctrl.update();
      } else if (Math.abs(lastStepExtentRef.current - extent) > 0.75) {
        // Smooth camera glide when step extent grows or shrinks cleanly
        lastStepExtentRef.current = extent;
        if (is2d) {
          invalidateRef.current?.();
          desiredCamPosRef.current = new THREE.Vector3(
            cam.position.x,
            cam.position.y,
            dist2d,
          );
        } else {
          const dir = cam.position.clone().sub(ctrl.target).normalize();
          const targetDist = Math.hypot(
            5.2 * scale3d,
            4.1 * scale3d,
            6.0 * scale3d,
          );
          invalidateRef.current?.();
          desiredCamPosRef.current = ctrl.target
            .clone()
            .addScaledVector(dir, targetDist);
        }
      }
    }
  }, [scene, dark, released]);

  const handleGizmoOrbitDelta = (deltaX: number, deltaY: number) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls || !is3dScene) return;
    desiredCamPosRef.current = null;
    const nextPos = computeOrbitDeltaPosition(
      camera.position,
      controls.target,
      deltaX,
      deltaY,
    );
    camera.position.copy(nextPos);
    camera.lookAt(controls.target);
    controls.update();
  };

  const handleGizmoSnapAxis = (axis: GizmoAxisId) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls || !is3dScene) return;
    invalidateRef.current?.();
    desiredCamPosRef.current = computeSnapCameraPosition(
      camera.position,
      controls.target,
      axis,
      'z-up',
    );
  };

  if (webglError) {
    return (
      <div className="math-stage-fallback">
        <p>WebGL2 3D 渲染暂不可用：{webglError}</p>
        <p>可切换至 Python 生态模式使用 Matplotlib / Plotly 渲染。</p>
      </div>
    );
  }

  return (
    <div className="math-three-viewport">
      <div ref={hostRef} className="math-three-canvas-host" />

      {/* Screen-Space Crisp Axis Ticks & Vertex Coordinate HUD (LOD + Click-to-Inspect) */}
      <div className="math-three-hud-layer" aria-hidden="true">
        <div ref={hudTicksLayerRef} className="math-three-hud-ticks">
          {hudAnchors.ticks.map((tk) => (
            <span
              key={tk.id}
              className={`math-three-hud-tick ${tk.kind === 'axis' ? 'is-axis' : ''}`}
            >
              {tk.label}
            </span>
          ))}
        </div>
        <div ref={hudVerticesLayerRef} className="math-three-hud-vertices">
          {hudAnchors.vertices.map((vx) => (
            <div
              key={vx.id}
              className={`math-three-hud-callout ${pinnedVertexId === vx.id ? 'is-pinned' : ''}`}
            >
              <span
                className="math-three-hud-pin-dot"
                style={{ backgroundColor: vx.accentCss }}
              />
              <span className="math-three-hud-pin-sym">{vx.symbol}</span>
              <span className="math-three-hud-pin-coords">{vx.coordsText}</span>
              {vx.detailText && pinnedVertexId === vx.id && (
                <span className="math-three-hud-pin-detail">
                  {vx.detailText}
                </span>
              )}
              {pinnedVertexId === vx.id && (
                <button
                  type="button"
                  className="math-three-hud-close"
                  onClick={() => setPinnedVertexId(null)}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <StageTools>
        <ToolBank label="视角" kind="camera">
          {hudAnchors.vertices.length > 0 && !pinnedVertexId && (
            <span className="math-three-inspect-hint">
              点击顶点查看坐标 · 滚轮放大显示细节
            </span>
          )}
          <div className="math-three-camera-bar">
            <button
              type="button"
              className="math-chip-btn"
              onClick={() => applyCameraPreset('iso')}
            >
              等轴
            </button>
            <button
              type="button"
              className="math-chip-btn"
              onClick={() => applyCameraPreset('top')}
            >
              俯视
            </button>
            <button
              type="button"
              className="math-chip-btn"
              onClick={() => applyCameraPreset('front')}
            >
              正视
            </button>
            <button
              type="button"
              className="math-chip-btn"
              onClick={() => applyCameraPreset('reset')}
            >
              复位
            </button>
          </div>
        </ToolBank>
      </StageTools>

      {scene.kind === 'gradient-3d' && scene.result.ok && (
        <GradientLossHud config={scene.config} result={scene.result} />
      )}

      {scene.kind === 'linear-algebra' && onScrubLinAlgT && (
        <div className="math-stage-timeline">
          <button
            type="button"
            className="math-stage-play-btn"
            onClick={onToggleLinAlgPlay}
          >
            {linAlgPlaying ? '暂停' : '▶ 形变'}
          </button>
          <span className="math-stage-tl-label">
            t = {scene.config.t.toFixed(2)}
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={scene.config.t}
            onChange={(e) => onScrubLinAlgT(Number(e.target.value))}
          />
          {scene.result.svd2d && scene.config.showSvdEllipse && (
            <span className="math-stage-tl-meta">
              σ₁={scene.result.svd2d.sigma1.toFixed(2)} · σ₂=
              {scene.result.svd2d.sigma2.toFixed(2)}
            </span>
          )}
        </div>
      )}

      {is3dScene && (
        <BlenderViewportGizmo
          dark={dark}
          convention="z-up"
          mode={gizmoMode}
          onChangeMode={setGizmoMode}
          axisScale={axisScale}
          onChangeAxisScale={setAxisScale}
          onResetAxisScale={() => setAxisScale(DEFAULT_AXIS_STRETCH)}
          onOrbitDelta={handleGizmoOrbitDelta}
          onSnapAxis={handleGizmoSnapAxis}
          syncRef={gizmoSyncRef}
        />
      )}

      {scene.kind === 'gradient-3d' && onScrubGradStep && (
        <div className="math-stage-timeline is-grad">
          <button
            type="button"
            className="math-stage-play-btn"
            onClick={onToggleGradPlay}
          >
            {gradPlaying ? '暂停' : '▶ 迭代'}
          </button>
          <span className="math-stage-tl-label">
            {scene.config.currentStep}/{scene.config.steps}
          </span>
          <input
            type="range"
            min={0}
            max={scene.config.steps}
            value={scene.config.currentStep}
            onChange={(e) => onScrubGradStep(Number(e.target.value))}
          />
        </div>
      )}
    </div>
  );
}
