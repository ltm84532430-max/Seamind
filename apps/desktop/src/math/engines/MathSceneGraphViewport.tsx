import { StageTools, ToolBank } from '../presentation/InstrumentStage';
import { bindViewport } from '../../performance/scheduler/demand-frame';
import { useWorkspacePhase } from '../../performance/lifecycle/use-workspace-runtime';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Theme } from '../../app/app-storage';
import { matMulVec3 } from '../solvers/math-solvers';
import {
  evaluateSceneProbe,
  sampleExplicitCurveForViewport,
  sampleImplicitSegmentsForViewport,
  type EvaluatedMathScene,
  type EvaluatedSceneObject,
  type MathProbeHit,
} from '../scene-graph/math-scene-evaluator';
import {
  computeAdaptiveGridAxis,
  gridMajorStep,
  formatTickLabel,
} from '../scene-graph/math-ticks';
import type {
  MathCoordinateView,
  MathViewportToolMode,
} from '../scene-graph/math-scene-types';
import {
  buildHairlineRibbonGeometry,
  buildHairlineSegmentsGeometry,
  coordSpaceToMode,
  createInfinitePlaneMaterial,
  createMathAdaptiveArrow,
  createMathHairlineMaterial,
} from './mathbox-glsl-primitives';
import {
  disposeObject3DSafe,
  sharedThreeGeometryPool,
} from '../../performance/gpu/three-batch-utils';
import {
  SurfaceLayer,
  fitSurface,
  surfaceBounds,
  type SurfacePreset,
} from './surface-layer';
import {
  projectToScreen,
  type HudAxisTick,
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

export interface SceneDragHandleUpdate {
  objectId: string;
  role: 'vector-tip' | 'point' | 'matrix-col0' | 'matrix-col1' | 'matrix-col2';
  coords: [number, number, number];
}

export interface SceneCameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

export interface MathSceneGraphViewportProps {
  theme: Theme;
  view: MathCoordinateView;
  evaluatedScene: EvaluatedMathScene;
  toolMode: MathViewportToolMode;
  cameraKeyframe?: SceneCameraPose | null;
  cameraCaptureRef?: React.MutableRefObject<
    (() => SceneCameraPose | null) | null
  >;
  onDragHandle?: (update: SceneDragHandleUpdate) => void;
  /** Optional stage overlay toolbar slot rendered at top */
  toolbarSlot?: React.ReactNode;
}

interface DraggableHandleMeta {
  objectId: string;
  role: SceneDragHandleUpdate['role'];
  is3d: boolean;
  label: string;
  color: string;
}

function disposeObject3D(obj: THREE.Object3D): void {
  disposeObject3DSafe(obj);
}

function mathToWorld(
  x: number,
  y: number,
  z: number,
  is3d: boolean,
): THREE.Vector3 {
  return is3d ? new THREE.Vector3(x, z, -y) : new THREE.Vector3(x, y, z);
}

function worldToMath(
  v: THREE.Vector3,
  is3d: boolean,
): [number, number, number] {
  return is3d ? [v.x, -v.z, v.y] : [v.x, v.y, v.z];
}

function clipAxisIndex(axis: 'x' | 'y' | 'z'): number {
  return axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
}

const FIXED_2D_FOV_DEG = 42;
const FIXED_2D_CAM_Z =
  1 / Math.tan(THREE.MathUtils.degToRad(FIXED_2D_FOV_DEG * 0.5));
const FLOAT64_MIN_HALF_H = 1e-11;
const FLOAT64_MAX_HALF_H = 1e11;

interface Float64Norm2d {
  cx: number;
  cy: number;
  halfH: number;
}

interface ScreenScaleArrowMeta {
  tipWorld: THREE.Vector3;
  shaftLen: number;
  targetPx: number;
  maxShaftFrac: number;
}

interface ScreenScaleDotMeta {
  posWorld: THREE.Vector3;
  targetPx: number;
}

interface ScreenScaleOrthoMeta {
  posWorld: THREE.Vector3;
  targetPx: number;
  maxWorldSize: number;
}

interface InfinitePlaneMeta {
  footWorld: THREE.Vector3;
  normalWorld: THREE.Vector3;
  distFromOrigin: number;
  revealProgress: number;
  baseFiniteExtent: number;
}

function fmtCoord(v: number, scaleHint?: number): string {
  const abs = Math.abs(v);
  if (scaleHint && scaleHint < 1e-3 && abs > 0) {
    return formatTickLabel(v, 'decimal', scaleHint);
  }
  const r = Math.round(v * 100) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

function pushSubdividedSegment(
  out: number[],
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  subdivisions: number,
): void {
  const steps = Math.max(1, subdivisions);
  for (let i = 0; i < steps; i += 1) {
    const t0 = i / steps;
    const t1 = (i + 1) / steps;
    out.push(
      x0 + (x1 - x0) * t0,
      y0 + (y1 - y0) * t0,
      z0 + (z1 - z0) * t0,
      x0 + (x1 - x0) * t1,
      y0 + (y1 - y0) * t1,
      z0 + (z1 - z0) * t1,
    );
  }
}

interface AdaptiveViewportBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  zMin: number;
  zMax: number;
}

interface AdaptiveGridBuildResult {
  group: THREE.Group;
  majorStepX: number;
  minorStepX: number;
  stepLabel: string;
  minorStepLabel: string;
}

function buildCoordinateGridGroup(
  view: MathCoordinateView,
  is3d: boolean,
  bounds: AdaptiveViewportBounds,
  viewportW: number,
  viewportH: number,
  dark: boolean,
  resolution: THREE.Vector2,
  ticksOut: HudAxisTick[],
  norm2d?: Float64Norm2d,
): AdaptiveGridBuildResult {
  const group = new THREE.Group();
  const minorGridColor = dark ? '#f8fafc' : '#cbd5e1';
  const majorGridColor = dark ? '#f8fafc' : '#94a3b8';
  const axisColor = dark ? '#f8fafc' : '#334155';

  const { xMin, xMax, yMin, yMax, zMin, zMax } = bounds;
  const xSpan = Math.max(1e-13, xMax - xMin);
  const ySpan = Math.max(1e-13, yMax - yMin);
  const isFlat2d = !is3d && view.space === 'cartesian-2d';
  // Strictly coplanar z = 0 in BOTH 2D & 3D eliminates grazing-angle misalignment!
  const gridZ = 0;
  const axisZ = 0;
  const nx = (x: number) => (norm2d ? (x - norm2d.cx) / norm2d.halfH : x);
  const ny = (y: number) => (norm2d ? (y - norm2d.cy) / norm2d.halfH : y);

  const xAxis = computeAdaptiveGridAxis({
    min: xMin,
    max: xMax,
    pixelSpan: viewportW,
    tickUnit: view.tickUnit,
    targetMajorPx: is3d ? 86 : 72,
    includeZero: false,
  });
  const yTickUnit =
    view.tickUnit === 'pi' && view.space !== 'polar'
      ? 'decimal'
      : view.tickUnit;
  const yAxis = computeAdaptiveGridAxis({
    min: yMin,
    max: yMax,
    pixelSpan: viewportH,
    tickUnit: yTickUnit,
    targetMajorPx: is3d ? 86 : 72,
    includeZero: false,
  });

  if (view.showGrid) {
    if (view.space === 'polar') {
      const thetaMin = -Math.PI;
      const thetaMax = Math.PI;
      const maxR = Math.max(
        xAxis.majorStep * 2,
        Math.hypot(xSpan, ySpan) * 0.55,
      );
      const rStep = xAxis.majorStep;
      const rMinorStep = xAxis.minorStep;
      const segs = 96;

      // Minor polar rings
      if (xAxis.minorOpacityFactor > 0.05) {
        for (let idx = 1; idx * rMinorStep <= maxR && idx <= 60; idx += 1) {
          if (idx % xAxis.subdivisions === 0) continue;
          const r = idx * rMinorStep;
          const pts = new Float32Array((segs + 1) * 3);
          for (let i = 0; i <= segs; i += 1) {
            const th = thetaMin + ((thetaMax - thetaMin) * i) / segs;
            pts[i * 3] = th;
            pts[i * 3 + 1] = r;
            pts[i * 3 + 2] = gridZ;
          }
          const mat = createMathHairlineMaterial({
            color: minorGridColor,
            lineWidth: 0.75,
            opacity: (dark ? 0.09 : 0.36) * xAxis.minorOpacityFactor,
            coordSpace: 'polar',
            coordBend: view.bend,
            is3dView: is3d,
            polarDomain: true,
            resolution,
            proximity: 1e6,
          });
          if (isFlat2d) mat.depthTest = false;
          const mesh = new THREE.Mesh(buildHairlineRibbonGeometry(pts), mat);
          mesh.renderOrder = 1;
          mesh.userData.isHairline = true;
          mesh.userData.bendPolar = true;
          group.add(mesh);
        }
      }

      // Major polar concentric circles
      for (let idx = 1; idx * rStep <= maxR && idx <= 30; idx += 1) {
        const r = idx * rStep;
        const pts = new Float32Array((segs + 1) * 3);
        for (let i = 0; i <= segs; i += 1) {
          const th = thetaMin + ((thetaMax - thetaMin) * i) / segs;
          pts[i * 3] = th;
          pts[i * 3 + 1] = r;
          pts[i * 3 + 2] = gridZ;
        }
        const mat = createMathHairlineMaterial({
          color: majorGridColor,
          lineWidth: 1.0,
          opacity: dark ? 0.22 : 0.56,
          coordSpace: 'polar',
          coordBend: view.bend,
          is3dView: is3d,
          polarDomain: true,
          resolution,
          proximity: 1e6,
        });
        if (isFlat2d) mat.depthTest = false;
        const mesh = new THREE.Mesh(buildHairlineRibbonGeometry(pts), mat);
        mesh.renderOrder = 2;
        mesh.userData.isHairline = true;
        mesh.userData.bendPolar = true;
        group.add(mesh);
      }

      // Angular spokes
      for (let k = -6; k <= 6; k += 1) {
        const th = (k * Math.PI) / 6;
        const pts = new Float32Array([th, 0, gridZ, th, maxR, gridZ]);
        const isMajorSpoke = k === 0 || Math.abs(k) === 3 || Math.abs(k) === 6;
        const mat = createMathHairlineMaterial({
          color: isMajorSpoke ? axisColor : majorGridColor,
          lineWidth: isMajorSpoke ? 1.35 : 0.9,
          opacity: dark
            ? isMajorSpoke
              ? 0.72
              : 0.22
            : isMajorSpoke
              ? 0.68
              : 0.48,
          coordSpace: 'polar',
          coordBend: view.bend,
          is3dView: is3d,
          polarDomain: true,
          resolution,
          proximity: 1e6,
        });
        if (isFlat2d) mat.depthTest = false;
        const mesh = new THREE.Mesh(buildHairlineRibbonGeometry(pts), mat);
        mesh.renderOrder = isMajorSpoke ? 3 : 2;
        mesh.userData.isHairline = true;
        mesh.userData.bendPolar = true;
        group.add(mesh);
      }
    } else if (view.space === 'spherical' || view.space === 'stereographic') {
      const sub = 36;
      for (const tx of xAxis.majorTicks) {
        const pts = new Float32Array((sub + 1) * 3);
        for (let i = 0; i <= sub; i += 1) {
          const yy = yMin + ((yMax - yMin) * i) / sub;
          pts[i * 3] = tx.value;
          pts[i * 3 + 1] = yy;
          pts[i * 3 + 2] = gridZ;
        }
        const mesh = new THREE.Mesh(
          buildHairlineRibbonGeometry(pts),
          createMathHairlineMaterial({
            color: majorGridColor,
            lineWidth: 1.0,
            opacity: dark ? 0.22 : 0.52,
            coordSpace: view.space,
            coordBend: view.bend,
            is3dView: is3d,
            resolution,
            proximity: 1e6,
          }),
        );
        mesh.userData.isHairline = true;
        group.add(mesh);
      }
      for (const ty of yAxis.majorTicks) {
        const pts = new Float32Array((sub + 1) * 3);
        for (let i = 0; i <= sub; i += 1) {
          const xx = xMin + ((xMax - xMin) * i) / sub;
          pts[i * 3] = xx;
          pts[i * 3 + 1] = ty.value;
          pts[i * 3 + 2] = gridZ;
        }
        const mesh = new THREE.Mesh(
          buildHairlineRibbonGeometry(pts),
          createMathHairlineMaterial({
            color: majorGridColor,
            lineWidth: 1.0,
            opacity: dark ? 0.22 : 0.52,
            coordSpace: view.space,
            coordBend: view.bend,
            is3dView: is3d,
            resolution,
            proximity: 1e6,
          }),
        );
        mesh.userData.isHairline = true;
        group.add(mesh);
      }
    } else {
      // GeoGebra-Standard Two-Tier Cartesian Grid: 5-Subdivision Minor + Major
      const minorSegs: number[] = [];
      const minorAlpha = Math.max(
        xAxis.minorOpacityFactor,
        yAxis.minorOpacityFactor,
      );
      const nxMin = nx(xMin);
      const nxMax = nx(xMax);
      const nyMin = ny(yMin);
      const nyMax = ny(yMax);
      const gridSubdiv = is3d ? 4 : 1;
      if (minorAlpha > 0.04) {
        for (const mx of xAxis.minorValues) {
          pushSubdividedSegment(
            minorSegs,
            nx(mx),
            nyMin,
            gridZ,
            nx(mx),
            nyMax,
            gridZ,
            gridSubdiv,
          );
        }
        for (const my of yAxis.minorValues) {
          pushSubdividedSegment(
            minorSegs,
            nxMin,
            ny(my),
            gridZ,
            nxMax,
            ny(my),
            gridZ,
            gridSubdiv,
          );
        }
      }
      if (minorSegs.length > 0) {
        const minorMat = createMathHairlineMaterial({
          color: minorGridColor,
          lineWidth: 0.75,
          opacity: (dark ? 0.085 : is3d ? 0.32 : 0.44) * minorAlpha,
          coordSpace: view.space,
          coordBend: view.bend,
          is3dView: is3d,
          resolution,
          proximity: 1e6,
        });
        if (isFlat2d) minorMat.depthTest = false;
        const minorMesh = new THREE.Mesh(
          buildHairlineSegmentsGeometry(new Float32Array(minorSegs)),
          minorMat,
        );
        minorMesh.renderOrder = 1;
        minorMesh.userData.isHairline = true;
        group.add(minorMesh);
      }

      const majorSegs: number[] = [];
      for (const tx of xAxis.majorTicks) {
        pushSubdividedSegment(
          majorSegs,
          nx(tx.value),
          nyMin,
          gridZ,
          nx(tx.value),
          nyMax,
          gridZ,
          gridSubdiv,
        );
      }
      for (const ty of yAxis.majorTicks) {
        pushSubdividedSegment(
          majorSegs,
          nxMin,
          ny(ty.value),
          gridZ,
          nxMax,
          ny(ty.value),
          gridZ,
          gridSubdiv,
        );
      }
      if (majorSegs.length > 0) {
        const majorMat = createMathHairlineMaterial({
          color: majorGridColor,
          lineWidth: 1.0,
          opacity: dark ? 0.21 : is3d ? 0.4 : 0.52,
          coordSpace: view.space,
          coordBend: view.bend,
          is3dView: is3d,
          resolution,
          proximity: 1e6,
        });
        if (isFlat2d) majorMat.depthTest = false;
        const majorMesh = new THREE.Mesh(
          buildHairlineSegmentsGeometry(new Float32Array(majorSegs)),
          majorMat,
        );
        majorMesh.renderOrder = 2;
        majorMesh.userData.isHairline = true;
        group.add(majorMesh);
      }
    }
  }

  if (view.showAxes) {
    const axisSegs: number[] = [];
    const nxMin = nx(xMin);
    const nxMax = nx(xMax);
    const nyMin = ny(yMin);
    const nyMax = ny(yMax);
    const nx0 = nx(0);
    const ny0 = ny(0);
    const axisSubdiv = is3d ? 16 : 1;

    pushSubdividedSegment(
      axisSegs,
      nxMin,
      ny0,
      axisZ,
      nxMax,
      ny0,
      axisZ,
      axisSubdiv,
    );
    pushSubdividedSegment(
      axisSegs,
      nx0,
      nyMin,
      axisZ,
      nx0,
      nyMax,
      axisZ,
      axisSubdiv,
    );
    if (is3d) {
      pushSubdividedSegment(axisSegs, 0, 0, zMin, 0, 0, zMax, axisSubdiv);
    }

    // Crisp GeoGebra perpendicular tick notches along the X and Y axes
    const pxUnitX = (nxMax - nxMin) / Math.max(120, viewportW);
    const pxUnitY = (nyMax - nyMin) / Math.max(120, viewportH);
    const notchY = pxUnitY * 3.5;
    const notchX = pxUnitX * 3.5;
    for (const tx of xAxis.majorTicks) {
      const ntx = nx(tx.value);
      axisSegs.push(ntx, ny0 - notchY, axisZ, ntx, ny0 + notchY, axisZ);
    }
    for (const ty of yAxis.majorTicks) {
      const nty = ny(ty.value);
      axisSegs.push(nx0 - notchX, nty, axisZ, nx0 + notchX, nty, axisZ);
    }

    // Crisp GeoGebra arrowheads at +X right edge & +Y top edge in 2D mode
    if (isFlat2d) {
      const arrowLenX = pxUnitX * 7;
      const arrowWingY = pxUnitY * 3.8;
      const arrowLenY = pxUnitY * 7;
      const arrowWingX = pxUnitX * 3.8;
      // Right-pointing arrow on +X axis
      axisSegs.push(
        nxMax - arrowLenX,
        ny0 + arrowWingY,
        axisZ,
        nxMax,
        ny0,
        axisZ,
        nxMax - arrowLenX,
        ny0 - arrowWingY,
        axisZ,
        nxMax,
        ny0,
        axisZ,
      );
      // Up-pointing arrow on +Y axis
      axisSegs.push(
        nx0 - arrowWingX,
        nyMax - arrowLenY,
        axisZ,
        nx0,
        nyMax,
        axisZ,
        nx0 + arrowWingX,
        nyMax - arrowLenY,
        axisZ,
        nx0,
        nyMax,
        axisZ,
      );
    }

    const axisMat = createMathHairlineMaterial({
      color: axisColor,
      lineWidth: is3d ? 1.15 : 1.45,
      opacity: is3d ? 0.58 : dark ? 0.88 : 0.86,
      coordSpace: 'cartesian-2d',
      coordBend: 0,
      is3dView: is3d,
      resolution,
      proximity: 1e6,
    });
    if (isFlat2d) axisMat.depthTest = false;
    const axisMesh = new THREE.Mesh(
      buildHairlineSegmentsGeometry(new Float32Array(axisSegs)),
      axisMat,
    );
    axisMesh.renderOrder = 3;
    axisMesh.userData.isHairline = true;
    group.add(axisMesh);

    // Origin "0" label cleanly offset at bottom-left of (0, 0) like GeoGebra
    if (xMin <= 0 && xMax >= 0 && yMin <= 0 && yMax >= 0) {
      ticksOut.push({
        id: 'tick-origin',
        label: '0',
        kind: 'tick',
        axisRole: 'origin',
        worldPos: mathToWorld(0, 0, 0, is3d),
      });
    }

    // Major X & Y tick labels positioned directly on axis intersections (pixel-offset in HUD!)
    for (const tx of xAxis.majorTicks) {
      ticksOut.push({
        id: `tx-${tx.label}`,
        label: tx.label,
        kind: 'tick',
        axisRole: 'x',
        worldPos: mathToWorld(tx.value, 0, 0, is3d),
      });
    }
    for (const ty of yAxis.majorTicks) {
      ticksOut.push({
        id: `ty-${ty.label}`,
        label: ty.label,
        kind: 'tick',
        axisRole: 'y',
        worldPos: mathToWorld(0, ty.value, 0, is3d),
      });
    }

    if (is3d) {
      ticksOut.push({
        id: 'ax-x',
        label: view.space === 'polar' && view.bend < 0.35 ? 'θ' : 'X',
        kind: 'axis',
        worldPos: mathToWorld(xMax, 0, 0, true),
      });
      ticksOut.push({
        id: 'ax-y',
        label: view.space === 'polar' && view.bend < 0.35 ? 'r' : 'Y',
        kind: 'axis',
        worldPos: mathToWorld(0, yMax, 0, true),
      });
      ticksOut.push({
        id: 'ax-z',
        label: 'Z',
        kind: 'axis',
        axisRole: 'z',
        worldPos: mathToWorld(0, 0, zMax, true),
      });
    }
  }

  return {
    group,
    majorStepX: xAxis.majorStep,
    minorStepX: xAxis.minorStep,
    stepLabel: xAxis.stepLabel,
    minorStepLabel: formatTickLabel(
      xAxis.minorStep,
      view.tickUnit === 'pi' && xAxis.majorStep >= Math.PI / 24
        ? 'pi'
        : 'decimal',
      xAxis.minorStep,
    ),
  };
}

function normalizeFlatPoints2d(
  pts: Float32Array,
  norm2d: Float64Norm2d,
): Float32Array {
  const out = new Float32Array(pts.length);
  const { cx, cy, halfH } = norm2d;
  for (let i = 0; i < pts.length; i += 3) {
    out[i] = (pts[i]! - cx) / halfH;
    out[i + 1] = (pts[i + 1]! - cy) / halfH;
    out[i + 2] = pts[i + 2]!;
  }
  return out;
}

function buildDynamic2dCurvesGroup(
  evaluatedScene: EvaluatedMathScene,
  view: MathCoordinateView,
  is3d: boolean,
  bounds: AdaptiveViewportBounds,
  viewportW: number,
  resolution: THREE.Vector2,
  norm2d?: Float64Norm2d,
): THREE.Group {
  const group = new THREE.Group();
  const xSpan = Math.max(1e-13, bounds.xMax - bounds.xMin);
  const ySpan = Math.max(1e-13, bounds.yMax - bounds.yMin);
  const baseSamples = Math.max(
    360,
    Math.min(960, Math.round(viewportW * 0.78)),
  );

  for (const item of evaluatedScene.items) {
    const obj = item.object;
    if (!obj.visible || !item.ok) continue;

    // 1. Zoom-adaptive explicit 2D curves y = f(x) + symbolic derivatives (in BOTH 2D & 3D!)
    if (obj.kind === 'explicit-2d' && item.probeFn2d) {
      const isDefaultDomain =
        Math.abs(obj.domain.min + 5) < 1e-6 &&
        Math.abs(obj.domain.max - 5) < 1e-6;
      const sampleMin = isDefaultDomain
        ? bounds.xMin
        : Math.max(obj.domain.min, bounds.xMin);
      const sampleMax = isDefaultDomain
        ? bounds.xMax
        : Math.min(obj.domain.max, bounds.xMax);

      if (sampleMax > sampleMin) {
        const strips = sampleExplicitCurveForViewport(
          item.probeFn2d,
          sampleMin,
          sampleMax,
          ySpan,
          baseSamples,
        );
        for (const strip of strips) {
          if (strip.points.length < 6) continue;
          const pts = norm2d
            ? normalizeFlatPoints2d(strip.points, norm2d)
            : strip.points;
          const mat = createMathHairlineMaterial({
            color: obj.color,
            lineWidth: obj.style.lineWidth,
            opacity: obj.style.opacity,
            stroke: obj.style.stroke,
            reveal: obj.revealProgress ?? 1,
            coordSpace: 'cartesian-2d',
            coordBend: 0,
            is3dView: is3d,
            resolution,
          });
          if (!is3d) mat.depthTest = false;
          const mesh = new THREE.Mesh(
            buildHairlineRibbonGeometry(pts, strip.alphas),
            mat,
          );
          mesh.renderOrder = 5;
          mesh.userData.isHairline = true;
          group.add(mesh);
        }

        if (obj.style.showDerivative && item.derivativeFn2d) {
          const dStrips = sampleExplicitCurveForViewport(
            item.derivativeFn2d,
            sampleMin,
            sampleMax,
            ySpan,
            Math.round(baseSamples * 0.75),
          );
          for (const strip of dStrips) {
            if (strip.points.length < 6) continue;
            const pts = norm2d
              ? normalizeFlatPoints2d(strip.points, norm2d)
              : strip.points;
            const mat = createMathHairlineMaterial({
              color: '#f59e0b',
              lineWidth: Math.max(1.3, obj.style.lineWidth * 0.8),
              opacity: 0.85,
              stroke: 'dashed',
              reveal: obj.revealProgress ?? 1,
              coordSpace: 'cartesian-2d',
              coordBend: 0,
              is3dView: is3d,
              resolution,
            });
            if (!is3d) mat.depthTest = false;
            const mesh = new THREE.Mesh(buildHairlineRibbonGeometry(pts), mat);
            mesh.renderOrder = 5;
            mesh.userData.isHairline = true;
            group.add(mesh);
          }
        }
      }
    }

    // 2. Zoom-adaptive implicit 2D Marching Squares contours F(x, y) = 0
    if (obj.kind === 'implicit-2d' && item.implicitFn2d) {
      const segs = sampleImplicitSegmentsForViewport(
        item.implicitFn2d,
        bounds.xMin,
        bounds.xMax,
        bounds.yMin,
        bounds.yMax,
        xSpan < 1 ? 96 : 84,
      );
      if (segs.length >= 6) {
        const normSegs = norm2d ? normalizeFlatPoints2d(segs, norm2d) : segs;
        const mat = createMathHairlineMaterial({
          color: obj.color,
          lineWidth: obj.style.lineWidth,
          opacity: obj.style.opacity,
          stroke: obj.style.stroke,
          reveal: obj.revealProgress ?? 1,
          coordSpace: view.space,
          coordBend: 0,
          is3dView: is3d,
          resolution,
          proximity: 1e6,
        });
        if (!is3d) mat.depthTest = false;
        const mesh = new THREE.Mesh(
          buildHairlineSegmentsGeometry(normSegs),
          mat,
        );
        mesh.renderOrder = 5;
        mesh.userData.isHairline = true;
        group.add(mesh);
      }
    }
  }

  return group;
}

function buildEvaluatedObjectGroup(
  item: EvaluatedSceneObject,
  view: MathCoordinateView,
  is3d: boolean,
  extent: number,
  dark: boolean,
  resolution: THREE.Vector2,
  pickTargetsOut: THREE.Object3D[],
  dragTargetsOut: THREE.Object3D[],
  verticesOut: HudVertexAnchor[],
  skipDynamic2dCurves = false,
): THREE.Group {
  const group = new THREE.Group();
  const obj = item.object;
  if (!obj.visible || !item.ok) return group;

  const isDynamicExplicit =
    skipDynamic2dCurves &&
    obj.kind === 'explicit-2d' &&
    Boolean(item.probeFn2d);
  const isDynamicImplicit =
    skipDynamic2dCurves &&
    obj.kind === 'implicit-2d' &&
    Boolean(item.implicitFn2d);

  const clipEnabled = view.clipPlane.enabled ? 1.0 : 0.0;
  const clipAxis = clipAxisIndex(view.clipPlane.axis);
  const clipValue = view.clipPlane.value;

  const applyClip = (mat: THREE.ShaderMaterial) => {
    if (mat.uniforms.uClipEnabled)
      mat.uniforms.uClipEnabled.value = clipEnabled;
    if (mat.uniforms.uClipAxis) mat.uniforms.uClipAxis.value = clipAxis;
    if (mat.uniforms.uClipValue) mat.uniforms.uClipValue.value = clipValue;
  };

  // 1. Curve / Polar / Parametric / ODE strips (MathBox hairline ribbons)
  if (!isDynamicExplicit && item.strips && item.strips.length > 0) {
    for (const strip of item.strips) {
      if (strip.points.length < 6) continue;
      const geo = buildHairlineRibbonGeometry(strip.points, strip.alphas);
      const mat = createMathHairlineMaterial({
        color: obj.color,
        lineWidth: obj.style.lineWidth,
        opacity: obj.style.opacity,
        stroke: obj.style.stroke,
        reveal: obj.revealProgress ?? 1,
        coordSpace: view.space,
        coordBend: view.bend,
        is3dView: is3d,
        polarDomain: Boolean(strip.polarDomain),
        resolution,
      });
      applyClip(mat);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.isHairline = true;
      group.add(mesh);
    }

    // ODE leading head particle dot (constant screen-pixel locked!)
    if (item.odeMeta) {
      const [ex, ey, ez] = item.odeMeta.endPoint;
      const headWp = mathToWorld(ex, ey, ez, is3d);
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(1, 12, 12),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(obj.color) }),
      );
      head.position.copy(headWp);
      head.scale.setScalar(Math.max(0.03, extent * 0.006));
      head.renderOrder = 6;
      head.userData.screenScaleDot = {
        posWorld: headWp.clone(),
        targetPx: 3.4,
      } satisfies ScreenScaleDotMeta;
      group.add(head);
    }
  }

  // 2. Implicit Marching Squares segments
  if (!isDynamicImplicit && item.segments && item.segments.length >= 6) {
    const geo = buildHairlineSegmentsGeometry(item.segments);
    const mat = createMathHairlineMaterial({
      color: obj.color,
      lineWidth: obj.style.lineWidth,
      opacity: obj.style.opacity,
      stroke: obj.style.stroke,
      reveal: obj.revealProgress ?? 1,
      coordSpace: view.space,
      coordBend: view.bend,
      is3dView: is3d,
      resolution,
      proximity: 1e6,
    });
    applyClip(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.isHairline = true;
    group.add(mesh);
  }

  // 3. Optional symbolic derivative overlay strip
  if (
    !isDynamicExplicit &&
    item.derivativeStrip &&
    item.derivativeStrip.points.length >= 6
  ) {
    const geo = buildHairlineRibbonGeometry(item.derivativeStrip.points);
    const mat = createMathHairlineMaterial({
      color: '#f59e0b',
      lineWidth: Math.max(1.3, obj.style.lineWidth * 0.8),
      opacity: 0.85,
      stroke: 'dashed',
      reveal: obj.revealProgress ?? 1,
      coordSpace: view.space,
      coordBend: view.bend,
      is3dView: is3d,
      resolution,
    });
    applyClip(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.isHairline = true;
    group.add(mesh);
  }

  // 4. Shaded 2D fill triangles (Definite integral area or inequality region)
  if (item.fillTriangles && item.fillTriangles.length >= 9) {
    const geo = new THREE.BufferGeometry();
    const worldTris = new Float32Array(item.fillTriangles.length);
    for (let i = 0; i < item.fillTriangles.length; i += 3) {
      const w = mathToWorld(
        item.fillTriangles[i]!,
        item.fillTriangles[i + 1]!,
        item.fillTriangles[i + 2]!,
        is3d,
      );
      worldTris[i] = w.x;
      worldTris[i + 1] = w.y;
      worldTris[i + 2] = w.z;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(worldTris, 3));
    group.add(
      new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(obj.color),
          transparent: true,
          opacity:
            obj.kind === 'inequality-2d'
              ? Math.min(0.45, obj.style.opacity)
              : 0.22,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      ),
    );
  }

  // 5. Key points (roots / local extrema — strict constant screen-pixel radius!)
  if (item.keyPoints.length > 0 && !is3d) {
    for (let idx = 0; idx < item.keyPoints.length; idx += 1) {
      const kp = item.keyPoints[idx]!;
      const wp = mathToWorld(kp.x, kp.y, 0, false);
      const dotMat = new THREE.MeshBasicMaterial({
        color: kp.kind === 'root' ? 0x10b981 : 0xf59e0b,
        side: THREE.DoubleSide,
        depthTest: false,
      });
      const dot = new THREE.Mesh(
        sharedThreeGeometryPool.unitCircle(16),
        dotMat,
      );
      dot.position.copy(wp);
      dot.scale.setScalar(Math.max(0.02, extent * 0.005));
      dot.renderOrder = 6;
      dot.userData.screenScaleDot = {
        posWorld: wp.clone(),
        targetPx: 3.2,
      } satisfies ScreenScaleDotMeta;
      group.add(dot);

      const anchorId = `kp-${obj.id}-${idx}`;
      verticesOut.push({
        id: anchorId,
        symbol: kp.kind === 'root' ? '零点' : '极值',
        coordsText: `(${fmtCoord(kp.x)}, ${fmtCoord(kp.y)})`,
        worldPos: wp,
        accentCss: kp.kind === 'root' ? '#10b981' : '#f59e0b',
        alwaysShowWhenZoomed: false,
      });
      const hit = new THREE.Mesh(
        sharedThreeGeometryPool.unitSphere(8),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.position.copy(wp);
      hit.scale.setScalar(Math.max(0.08, extent * 0.02));
      hit.userData.vertexAnchorId = anchorId;
      hit.userData.screenScaleDot = {
        posWorld: wp.clone(),
        targetPx: 13.0,
      } satisfies ScreenScaleDotMeta;
      group.add(hit);
      pickTargetsOut.push(hit);
    }
  }

  // 7. Interactive Vector object (with draggable tip handle)
  if (item.vectorResolved) {
    const { origin, tip, magnitude } = item.vectorResolved;
    group.add(
      createMathAdaptiveArrow({
        origin,
        tip,
        color: obj.color,
        lineWidth: obj.style.lineWidth,
        stroke: obj.style.stroke,
        opacity: obj.style.opacity,
        viewExtent: extent,
        is3dView: is3d,
        coordSpace: view.space,
        coordBend: view.bend,
        resolution,
      }),
    );

    const tipWorld = mathToWorld(tip[0], tip[1], tip[2], is3d);
    const anchorId = `vec-${obj.id}`;
    verticesOut.push({
      id: anchorId,
      symbol: obj.label,
      coordsText: is3d
        ? `(${fmtCoord(tip[0])}, ${fmtCoord(tip[1])}, ${fmtCoord(tip[2])})`
        : `(${fmtCoord(tip[0])}, ${fmtCoord(tip[1])})`,
      detailText: `|v| = ${magnitude.toFixed(2)}`,
      worldPos: tipWorld,
      accentCss: obj.color,
      alwaysShowWhenZoomed: true,
    });

    const pin = new THREE.Mesh(
      sharedThreeGeometryPool.unitSphere(12),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(obj.color),
        depthTest: is3d,
      }),
    );
    pin.position.copy(tipWorld);
    pin.scale.setScalar(Math.max(0.02, extent * 0.005));
    pin.renderOrder = 6;
    pin.userData.screenScaleDot = {
      posWorld: tipWorld.clone(),
      targetPx: 2.8,
    } satisfies ScreenScaleDotMeta;
    group.add(pin);

    const hit = new THREE.Mesh(
      sharedThreeGeometryPool.unitSphere(8),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hit.position.copy(tipWorld);
    hit.scale.setScalar(Math.max(0.1, extent * 0.025));
    hit.userData.vertexAnchorId = anchorId;
    hit.userData.screenScaleDot = {
      posWorld: tipWorld.clone(),
      targetPx: 14.0,
    } satisfies ScreenScaleDotMeta;
    hit.userData.dragHandle = {
      objectId: obj.id,
      role: 'vector-tip',
      is3d: Boolean(obj.vectorData?.is3d || is3d),
      label: obj.label,
      color: obj.color,
    } satisfies DraggableHandleMeta;
    group.add(hit);
    pickTargetsOut.push(hit);
    dragTargetsOut.push(hit);
  }

  // 8. Point or Plane object
  if (item.pointPlaneResolved) {
    const pp = item.pointPlaneResolved;
    if (pp.mode === 'point') {
      const wp = mathToWorld(pp.coords[0], pp.coords[1], pp.coords[2], is3d);
      const dot = new THREE.Mesh(
        sharedThreeGeometryPool.unitSphere(14),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(obj.color),
          depthTest: is3d,
        }),
      );
      dot.position.copy(wp);
      dot.scale.setScalar(Math.max(0.025, extent * 0.006));
      dot.renderOrder = 6;
      dot.userData.screenScaleDot = {
        posWorld: wp.clone(),
        targetPx: 4.0,
      } satisfies ScreenScaleDotMeta;
      group.add(dot);

      const anchorId = `pt-${obj.id}`;
      verticesOut.push({
        id: anchorId,
        symbol: obj.label,
        coordsText: is3d
          ? `(${fmtCoord(pp.coords[0])}, ${fmtCoord(pp.coords[1])}, ${fmtCoord(pp.coords[2])})`
          : `(${fmtCoord(pp.coords[0])}, ${fmtCoord(pp.coords[1])})`,
        worldPos: wp,
        accentCss: obj.color,
        alwaysShowWhenZoomed: true,
      });

      const hit = new THREE.Mesh(
        sharedThreeGeometryPool.unitSphere(8),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.position.copy(wp);
      hit.scale.setScalar(Math.max(0.1, extent * 0.025));
      hit.userData.vertexAnchorId = anchorId;
      hit.userData.screenScaleDot = {
        posWorld: wp.clone(),
        targetPx: 14.0,
      } satisfies ScreenScaleDotMeta;
      hit.userData.dragHandle = {
        objectId: obj.id,
        role: 'point',
        is3d,
        label: obj.label,
        color: obj.color,
      } satisfies DraggableHandleMeta;
      group.add(hit);
      pickTargetsOut.push(hit);
      dragTargetsOut.push(hit);
    } else {
      // Spatial plane ax + by + cz = rhs (reveal=1 -> infinite, reveal<1 -> bounded patch!) + piercing normal
      const [a, b, c] = pp.normal;
      const nLen = Math.hypot(a, b, c);
      if (nLen > 1e-6) {
        const nx = a / nLen;
        const ny = b / nLen;
        const nz = c / nLen;
        const nVec = mathToWorld(nx, ny, nz, true).normalize();
        const scale = pp.rhs / (nLen * nLen);
        const footMath: [number, number, number] = [
          a * scale,
          b * scale,
          c * scale,
        ];
        const footWorld = mathToWorld(
          footMath[0],
          footMath[1],
          footMath[2],
          true,
        );
        const distFromOrigin = Math.abs(pp.rhs) / nLen;
        const reveal = Math.max(0, Math.min(1, obj.revealProgress ?? 1));
        const isBounded = reveal < 0.999;
        const baseFiniteExtent = Math.max(
          10,
          extent * 2.3,
          distFromOrigin * 2.0,
        );

        // 1. Infinite (reveal=1) or Bounded Finite (reveal<1) Plane
        const planeGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
        const planeMat = createInfinitePlaneMaterial({
          color: obj.color,
          opacity: obj.style.opacity,
          dark,
          bounded: isBounded,
        });
        const planeMesh = new THREE.Mesh(planeGeo, planeMat);
        const initSpan = isBounded
          ? Math.max(0.4, Math.pow(reveal, 1.3) * baseFiniteExtent)
          : Math.max(24, extent * 4.5, distFromOrigin * 2.8);
        planeMesh.position.copy(footWorld);
        planeMesh.scale.set(initSpan, initSpan, 1);
        planeMesh.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 0, 1),
          nVec,
        );
        planeMesh.renderOrder = 4;
        planeMesh.userData.infinitePlane = {
          footWorld: footWorld.clone(),
          normalWorld: nVec.clone(),
          distFromOrigin,
          revealProgress: reveal,
          baseFiniteExtent,
        } satisfies InfinitePlaneMeta;
        group.add(planeMesh);

        // 2. Origin-piercing Normal Vector n from (0,0,0) straight through foot P₀ on the plane!
        if (pp.showNormal !== false) {
          const normalColor = '#f59e0b';
          const raySign = pp.rhs >= 0 ? 1 : -1;
          const overshoot = Math.max(1.5, distFromOrigin * 0.28, extent * 0.25);
          const pierceTip: [number, number, number] =
            distFromOrigin > 1e-4
              ? [
                  footMath[0] + raySign * nx * overshoot,
                  footMath[1] + raySign * ny * overshoot,
                  footMath[2] + raySign * nz * overshoot,
                ]
              : [
                  nx * Math.max(2.4, nLen),
                  ny * Math.max(2.4, nLen),
                  nz * Math.max(2.4, nLen),
                ];

          // Main bold piercing arrow from Origin (0,0,0) -> Foot P₀ -> Beyond Plane
          group.add(
            createMathAdaptiveArrow({
              origin: [0, 0, 0],
              tip: pierceTip,
              color: normalColor,
              lineWidth: 2.3,
              opacity: 0.96,
              viewExtent: Math.max(extent, distFromOrigin + overshoot),
              is3dView: true,
              coordSpace: 'cartesian-2d',
              coordBend: 0,
              resolution,
              arrowTargetPx: 11.5,
            }),
          );

          // If d < 0, also draw the positive +n orientation vector from origin so sign is clear
          if (pp.rhs < -1e-4) {
            const posTipLen = Math.max(
              1.8,
              Math.min(distFromOrigin * 0.5, nLen),
            );
            group.add(
              createMathAdaptiveArrow({
                origin: [0, 0, 0],
                tip: [nx * posTipLen, ny * posTipLen, nz * posTipLen],
                color: '#38bdf8',
                lineWidth: 1.7,
                stroke: 'dashed',
                opacity: 0.82,
                viewExtent: extent,
                is3dView: true,
                coordSpace: 'cartesian-2d',
                coordBend: 0,
                resolution,
                arrowTargetPx: 10,
              }),
            );
          }

          // Subtle infinite dashed normal axis extending on both sides of origin & plane
          const guideReach = Math.max(extent * 2.5, distFromOrigin * 1.9 + 6);
          const guideSegs: number[] = [];
          pushSubdividedSegment(
            guideSegs,
            -nx * guideReach,
            -ny * guideReach,
            -nz * guideReach,
            nx * guideReach,
            ny * guideReach,
            nz * guideReach,
            12,
          );
          const guideMesh = new THREE.Mesh(
            buildHairlineSegmentsGeometry(new Float32Array(guideSegs)),
            createMathHairlineMaterial({
              color: normalColor,
              lineWidth: 1.15,
              opacity: 0.42,
              stroke: 'dashed',
              is3dView: true,
              resolution,
              proximity: 1e6,
            }),
          );
          guideMesh.renderOrder = 4;
          guideMesh.userData.isHairline = true;
          group.add(guideMesh);

          // Screen-space constant-pixel 90° right-angle bracket at foot P₀ (NEVER grows giant on zoom!)
          const refAx = Math.abs(nx) < 0.85 ? [1, 0, 0] : [0, 1, 0];
          const ux0 = ny * refAx[2]! - nz * refAx[1]!;
          const uy0 = nz * refAx[0]! - nx * refAx[2]!;
          const uz0 = nx * refAx[1]! - ny * refAx[0]!;
          const uLen = Math.hypot(ux0, uy0, uz0);
          if (uLen > 1e-6) {
            const uWorld = mathToWorld(
              ux0 / uLen,
              uy0 / uLen,
              uz0 / uLen,
              true,
            ).normalize();
            const sDir = distFromOrigin > 1e-4 ? -raySign : 1;
            const yBasis = nVec.clone().multiplyScalar(sDir).normalize();
            const zBasis = new THREE.Vector3()
              .crossVectors(uWorld, yBasis)
              .normalize();
            const basisMat = new THREE.Matrix4().makeBasis(
              uWorld,
              yBasis,
              zBasis,
            );

            const orthoGeo = new THREE.BufferGeometry().setFromPoints([
              new THREE.Vector3(1, 0, 0),
              new THREE.Vector3(1, 1, 0),
              new THREE.Vector3(0, 1, 0),
            ]);
            const orthoLine = new THREE.Line(
              orthoGeo,
              new THREE.LineBasicMaterial({
                color: new THREE.Color(normalColor),
                transparent: true,
                opacity: 0.92,
              }),
            );
            orthoLine.position.copy(footWorld);
            orthoLine.quaternion.setFromRotationMatrix(basisMat);
            const maxOrtho =
              distFromOrigin > 1e-4
                ? Math.min(0.65, distFromOrigin * 0.35)
                : 0.55;
            orthoLine.scale.setScalar(Math.min(maxOrtho, 0.25));
            orthoLine.renderOrder = 5;
            orthoLine.userData.screenScaleOrtho = {
              posWorld: footWorld.clone(),
              targetPx: 12.0,
              maxWorldSize: maxOrtho,
            } satisfies ScreenScaleOrthoMeta;
            group.add(orthoLine);
          }

          // Foot point P₀ piercing marker dot — locked to sleek constant 3.2px radius!
          const footDot = new THREE.Mesh(
            sharedThreeGeometryPool.unitSphere(14),
            new THREE.MeshBasicMaterial({
              color: new THREE.Color(normalColor),
            }),
          );
          footDot.position.copy(footWorld);
          footDot.scale.setScalar(Math.max(0.025, extent * 0.005));
          footDot.renderOrder = 6;
          footDot.userData.screenScaleDot = {
            posWorld: footWorld.clone(),
            targetPx: 3.2,
          } satisfies ScreenScaleDotMeta;
          group.add(footDot);

          const footAnchorId = `plane-foot-${obj.id}`;
          verticesOut.push({
            id: footAnchorId,
            symbol: '法向垂足 P₀',
            coordsText: `(${fmtCoord(footMath[0])}, ${fmtCoord(footMath[1])}, ${fmtCoord(footMath[2])})`,
            detailText: `n=(${fmtCoord(a)},${fmtCoord(b)},${fmtCoord(c)}) · d=${fmtCoord(distFromOrigin)}`,
            worldPos: footWorld,
            accentCss: normalColor,
            alwaysShowWhenZoomed: true,
          });
          const footHit = new THREE.Mesh(
            sharedThreeGeometryPool.unitSphere(8),
            new THREE.MeshBasicMaterial({ visible: false }),
          );
          footHit.position.copy(footWorld);
          footHit.scale.setScalar(Math.max(0.1, extent * 0.025));
          footHit.userData.vertexAnchorId = footAnchorId;
          footHit.userData.screenScaleDot = {
            posWorld: footWorld.clone(),
            targetPx: 13.0,
          } satisfies ScreenScaleDotMeta;
          group.add(footHit);
          pickTargetsOut.push(footHit);

          // Clickable normal tip anchor
          const tipWorld = mathToWorld(
            pierceTip[0],
            pierceTip[1],
            pierceTip[2],
            true,
          );
          const normAnchorId = `plane-norm-${obj.id}`;
          verticesOut.push({
            id: normAnchorId,
            symbol: '法向量 n',
            coordsText: `(${fmtCoord(a)}, ${fmtCoord(b)}, ${fmtCoord(c)})`,
            detailText: `|n| = ${nLen.toFixed(2)}`,
            worldPos: tipWorld,
            accentCss: normalColor,
            alwaysShowWhenZoomed: false,
          });
          const tipHit = new THREE.Mesh(
            sharedThreeGeometryPool.unitSphere(8),
            new THREE.MeshBasicMaterial({ visible: false }),
          );
          tipHit.position.copy(tipWorld);
          tipHit.scale.setScalar(Math.max(0.1, extent * 0.025));
          tipHit.userData.vertexAnchorId = normAnchorId;
          tipHit.userData.screenScaleDot = {
            posWorld: tipWorld.clone(),
            targetPx: 13.0,
          } satisfies ScreenScaleDotMeta;
          group.add(tipHit);
          pickTargetsOut.push(tipHit);
        }
      }
    }
  }

  // 9. Matrix Linear Transform object (2×2 AND full 3×3 Parallelepiped + î', ĵ', k̂'!)
  if (item.matrixResult) {
    const md = obj.matrixData ?? {
      dimension: item.matrixResult.dimension,
      matrix: item.matrixResult.interpolated,
      t: 1,
      showGrid: obj.kind === 'matrix-transform',
      showUnitRegion: true,
      showSvd: false,
      showEigen: true,
    };
    const m = item.matrixResult.interpolated;
    const isMat2d = item.matrixResult.dimension === 2;
    const detColor = item.matrixResult.determinant >= 0 ? 0x06b6d4 : 0xe11d48;
    const detColorHex =
      item.matrixResult.determinant >= 0 ? '#06b6d4' : '#e11d48';

    // Transformed grid lines
    if (md.showGrid) {
      const segs: number[] = [];
      const gBound = isMat2d ? 3 : 1;
      for (let i = -gBound; i <= gBound; i += 1) {
        if (isMat2d) {
          const p0 = matMulVec3(m, [-gBound, i, 0]);
          const p1 = matMulVec3(m, [gBound, i, 0]);
          segs.push(p0[0], p0[1], 0, p1[0], p1[1], 0);
          const q0 = matMulVec3(m, [i, -gBound, 0]);
          const q1 = matMulVec3(m, [i, gBound, 0]);
          segs.push(q0[0], q0[1], 0, q1[0], q1[1], 0);
        } else {
          for (let j = -1; j <= 1; j += 1) {
            const x0 = matMulVec3(m, [-1, i, j]);
            const x1 = matMulVec3(m, [1, i, j]);
            segs.push(x0[0], x0[1], x0[2], x1[0], x1[1], x1[2]);
            const y0 = matMulVec3(m, [i, -1, j]);
            const y1 = matMulVec3(m, [i, 1, j]);
            segs.push(y0[0], y0[1], y0[2], y1[0], y1[1], y1[2]);
            const z0 = matMulVec3(m, [i, j, -1]);
            const z1 = matMulVec3(m, [i, j, 1]);
            segs.push(z0[0], z0[1], z0[2], z1[0], z1[1], z1[2]);
          }
        }
      }
      const gridMat = createMathHairlineMaterial({
        color: obj.color,
        lineWidth: isMat2d ? 1.15 : 1.0,
        opacity: isMat2d ? (dark ? 0.42 : 0.48) : dark ? 0.28 : 0.34,
        coordSpace: 'cartesian-2d',
        coordBend: 0,
        is3dView: is3d,
        resolution,
        proximity: 1e6,
      });
      if (!is3d) gridMat.depthTest = false;
      const gridMesh = new THREE.Mesh(
        buildHairlineSegmentsGeometry(new Float32Array(segs)),
        gridMat,
      );
      gridMesh.renderOrder = 4;
      gridMesh.userData.isHairline = true;
      group.add(gridMesh);
    }

    // Shaded unit parallelogram (2×2) OR full 3D Transformed Parallelepiped (3×3)
    if (md.showUnitRegion && isMat2d) {
      const p0 = mathToWorld(0, 0, 0, is3d);
      const p1 = mathToWorld(m[0][0], m[1][0], 0, is3d);
      const p2 = mathToWorld(m[0][0] + m[0][1], m[1][0] + m[1][1], 0, is3d);
      const p3 = mathToWorld(m[0][1], m[1][1], 0, is3d);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(
          [
            p0.x,
            p0.y,
            p0.z,
            p1.x,
            p1.y,
            p1.z,
            p2.x,
            p2.y,
            p2.z,
            p0.x,
            p0.y,
            p0.z,
            p2.x,
            p2.y,
            p2.z,
            p3.x,
            p3.y,
            p3.z,
          ],
          3,
        ),
      );
      const paraMesh = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({
          color: detColor,
          transparent: true,
          opacity: 0.16,
          side: THREE.DoubleSide,
          depthWrite: false,
          depthTest: is3d,
        }),
      );
      paraMesh.renderOrder = 4;
      group.add(paraMesh);
    } else if (md.showUnitRegion && !isMat2d) {
      // 8 transformed corners of unit cube [0,1]^3 -> Parallelepiped (平行六面体)
      const c0: [number, number, number] = [m[0][0], m[1][0], m[2][0]];
      const c1: [number, number, number] = [m[0][1], m[1][1], m[2][1]];
      const c2: [number, number, number] = [m[0][2], m[1][2], m[2][2]];
      const vMath: Array<[number, number, number]> = [
        [0, 0, 0], // 0
        c0, // 1: i'
        c1, // 2: j'
        [c0[0] + c1[0], c0[1] + c1[1], c0[2] + c1[2]], // 3: i'+j'
        c2, // 4: k'
        [c0[0] + c2[0], c0[1] + c2[1], c0[2] + c2[2]], // 5: i'+k'
        [c1[0] + c2[0], c1[1] + c2[1], c1[2] + c2[2]], // 6: j'+k'
        [c0[0] + c1[0] + c2[0], c0[1] + c1[1] + c2[1], c0[2] + c1[2] + c2[2]], // 7: i'+j'+k'
      ];
      const vW = vMath.map((p) => mathToWorld(p[0], p[1], p[2], true));
      const quads: Array<[number, number, number, number]> = [
        [0, 1, 3, 2], // bottom
        [4, 5, 7, 6], // top
        [0, 1, 5, 4], // front
        [2, 3, 7, 6], // back
        [0, 2, 6, 4], // left
        [1, 3, 7, 5], // right
      ];
      const triVerts: number[] = [];
      for (const [a, b, c, d] of quads) {
        const va = vW[a]!;
        const vb = vW[b]!;
        const vc = vW[c]!;
        const vd = vW[d]!;
        triVerts.push(
          va.x,
          va.y,
          va.z,
          vb.x,
          vb.y,
          vb.z,
          vc.x,
          vc.y,
          vc.z,
          va.x,
          va.y,
          va.z,
          vc.x,
          vc.y,
          vc.z,
          vd.x,
          vd.y,
          vd.z,
        );
      }
      const boxGeo = new THREE.BufferGeometry();
      boxGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(triVerts, 3),
      );
      const boxMesh = new THREE.Mesh(
        boxGeo,
        new THREE.MeshBasicMaterial({
          color: detColor,
          transparent: true,
          opacity: 0.14,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      boxMesh.renderOrder = 4;
      group.add(boxMesh);

      // 12 crisp wireframe edges of the transformed parallelepiped
      const edgeIdxPairs: Array<[number, number]> = [
        [0, 1],
        [0, 2],
        [0, 4],
        [1, 3],
        [1, 5],
        [2, 3],
        [2, 6],
        [4, 5],
        [4, 6],
        [3, 7],
        [5, 7],
        [6, 7],
      ];
      const edgeSegs: number[] = [];
      for (const [ia, ib] of edgeIdxPairs) {
        const pa = vMath[ia]!;
        const pb = vMath[ib]!;
        edgeSegs.push(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2]);
      }
      const wireMesh = new THREE.Mesh(
        buildHairlineSegmentsGeometry(new Float32Array(edgeSegs)),
        createMathHairlineMaterial({
          color: detColorHex,
          lineWidth: 1.35,
          opacity: 0.72,
          is3dView: true,
          resolution,
          proximity: 1e6,
        }),
      );
      wireMesh.renderOrder = 5;
      wireMesh.userData.isHairline = true;
      group.add(wireMesh);

      // Dashed reference original unit cube [0,1]^3 for visual scale comparison
      const uVerts: Array<[number, number, number]> = [
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
        [1, 1, 0],
        [0, 0, 1],
        [1, 0, 1],
        [0, 1, 1],
        [1, 1, 1],
      ];
      const uSegs: number[] = [];
      for (const [ia, ib] of edgeIdxPairs) {
        const pa = uVerts[ia]!;
        const pb = uVerts[ib]!;
        uSegs.push(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2]);
      }
      const refCubeMesh = new THREE.Mesh(
        buildHairlineSegmentsGeometry(new Float32Array(uSegs)),
        createMathHairlineMaterial({
          color: dark ? '#94a3b8' : '#64748b',
          lineWidth: 1.0,
          stroke: 'dashed',
          opacity: 0.45,
          is3dView: true,
          resolution,
          proximity: 1e6,
        }),
      );
      refCubeMesh.renderOrder = 4;
      refCubeMesh.userData.isHairline = true;
      group.add(refCubeMesh);
    }

    // Real Eigenvector Rays (2D & 3D)
    if (md.showEigen && item.matrixResult.eigen.length > 0) {
      const eigenSegs: number[] = [];
      const rayReach = Math.max(3, extent * 1.1);
      for (const ev of item.matrixResult.eigen) {
        if (Math.abs(ev.imag) > 1e-6 || !ev.vector) continue;
        const [vx, vy, vz] = ev.vector;
        const vLen = Math.hypot(vx, vy, isMat2d ? 0 : vz);
        if (vLen < 1e-6) continue;
        const dx = (vx / vLen) * rayReach;
        const dy = (vy / vLen) * rayReach;
        const dz = isMat2d ? 0 : (vz / vLen) * rayReach;
        eigenSegs.push(-dx, -dy, -dz, dx, dy, dz);
      }
      if (eigenSegs.length >= 6) {
        const eigenMat = createMathHairlineMaterial({
          color: '#f59e0b',
          lineWidth: 1.25,
          stroke: 'dashed',
          opacity: 0.62,
          is3dView: is3d,
          resolution,
          proximity: 1e6,
        });
        if (!is3d) eigenMat.depthTest = false;
        const eigenMesh = new THREE.Mesh(
          buildHairlineSegmentsGeometry(new Float32Array(eigenSegs)),
          eigenMat,
        );
        eigenMesh.renderOrder = 4;
        eigenMesh.userData.isHairline = true;
        group.add(eigenMesh);
      }
    }

    // SVD Unit Circle -> Transformed Ellipse (2×2)
    if (md.showSvd && isMat2d) {
      const segs = 72;
      const unitPts = new Float32Array((segs + 1) * 3);
      const ellPts = new Float32Array((segs + 1) * 3);
      for (let s = 0; s <= segs; s += 1) {
        const ang = (2 * Math.PI * s) / segs;
        const cx = Math.cos(ang);
        const cy = Math.sin(ang);
        unitPts[s * 3] = cx;
        unitPts[s * 3 + 1] = cy;
        unitPts[s * 3 + 2] = 0;
        const tv = matMulVec3(m, [cx, cy, 0]);
        ellPts[s * 3] = tv[0];
        ellPts[s * 3 + 1] = tv[1];
        ellPts[s * 3 + 2] = 0;
      }
      const uMat = createMathHairlineMaterial({
        color: dark ? '#94a3b8' : '#64748b',
        lineWidth: 1.2,
        stroke: 'dashed',
        opacity: 0.6,
        is3dView: is3d,
        resolution,
        proximity: 1e6,
      });
      if (!is3d) uMat.depthTest = false;
      const uMesh = new THREE.Mesh(buildHairlineRibbonGeometry(unitPts), uMat);
      uMesh.renderOrder = 4;
      uMesh.userData.isHairline = true;

      const eMat = createMathHairlineMaterial({
        color: '#f59e0b',
        lineWidth: 1.8,
        opacity: 0.92,
        is3dView: is3d,
        resolution,
        proximity: 1e6,
      });
      if (!is3d) eMat.depthTest = false;
      const eMesh = new THREE.Mesh(buildHairlineRibbonGeometry(ellPts), eMat);
      eMesh.renderOrder = 5;
      eMesh.userData.isHairline = true;
      group.add(uMesh, eMesh);
    }

    // Basis vectors î', ĵ', (and k̂' in 3×3!) + screen-locked drag & click handles!
    const col0: [number, number, number] = [
      m[0][0],
      m[1][0],
      isMat2d ? 0 : m[2][0],
    ];
    const col1: [number, number, number] = [
      m[0][1],
      m[1][1],
      isMat2d ? 0 : m[2][1],
    ];
    const basisSpecs: Array<{
      role: 'matrix-col0' | 'matrix-col1' | 'matrix-col2';
      sym: string;
      tip: [number, number, number];
      color: string;
    }> = [
      { role: 'matrix-col0', sym: "î'", tip: col0, color: '#e11d48' },
      { role: 'matrix-col1', sym: "ĵ'", tip: col1, color: '#10b981' },
    ];
    if (!isMat2d) {
      basisSpecs.push({
        role: 'matrix-col2',
        sym: "k̂'",
        tip: [m[0][2], m[1][2], m[2][2]],
        color: '#3b82f6',
      });
    }

    for (const spec of basisSpecs) {
      group.add(
        createMathAdaptiveArrow({
          origin: [0, 0, 0],
          tip: spec.tip,
          color: spec.color,
          lineWidth: 2.3,
          viewExtent: extent,
          is3dView: is3d,
          coordSpace: 'cartesian-2d',
          coordBend: 0,
          resolution,
        }),
      );
      const wp = mathToWorld(spec.tip[0], spec.tip[1], spec.tip[2], is3d);
      const anchorId = `${obj.id}-${spec.role}`;
      verticesOut.push({
        id: anchorId,
        symbol: spec.sym,
        coordsText: isMat2d
          ? `(${fmtCoord(spec.tip[0])}, ${fmtCoord(spec.tip[1])})`
          : `(${fmtCoord(spec.tip[0])}, ${fmtCoord(spec.tip[1])}, ${fmtCoord(spec.tip[2])})`,
        worldPos: wp,
        accentCss: spec.color,
        alwaysShowWhenZoomed: true,
      });
      const hit = new THREE.Mesh(
        new THREE.SphereGeometry(1, 8, 8),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.position.copy(wp);
      hit.scale.setScalar(Math.max(0.1, extent * 0.03));
      hit.userData.vertexAnchorId = anchorId;
      hit.userData.screenScaleDot = {
        posWorld: wp.clone(),
        targetPx: 14.0,
      } satisfies ScreenScaleDotMeta;
      hit.userData.dragHandle = {
        objectId: obj.id,
        role: spec.role,
        is3d: !isMat2d,
        label: spec.sym,
        color: spec.color,
      } satisfies DraggableHandleMeta;
      group.add(hit);
      pickTargetsOut.push(hit);
      dragTargetsOut.push(hit);
    }
  }

  // 10. 3D Vector Field object
  if (item.vectorFieldResult && item.vectorFieldResult.ok) {
    const vf = item.vectorFieldResult;
    const maxMag = Math.max(1e-5, vf.maxMagnitude);
    const segs: number[] = [];
    for (const arrow of vf.arrows) {
      if (arrow.magnitude < 1e-4) continue;
      const norm = Math.min(1, arrow.magnitude / maxMag);
      const len = 0.22 + norm * 0.52;
      const vx = (arrow.vector[0] / arrow.magnitude) * len;
      const vy = (arrow.vector[1] / arrow.magnitude) * len;
      const vz = (arrow.vector[2] / arrow.magnitude) * len;
      segs.push(
        arrow.origin[0],
        arrow.origin[1],
        arrow.origin[2],
        arrow.origin[0] + vx,
        arrow.origin[1] + vy,
        arrow.origin[2] + vz,
      );
    }
    if (segs.length >= 6) {
      const mesh = new THREE.Mesh(
        buildHairlineSegmentsGeometry(new Float32Array(segs)),
        createMathHairlineMaterial({
          color: obj.color,
          lineWidth: 1.5,
          opacity: 0.78,
          is3dView: true,
          resolution,
          proximity: 1e6,
        }),
      );
      mesh.userData.isHairline = true;
      group.add(mesh);
    }
    // Batch all vector-field streamlines into a single GPU hairline draw call
    const streamSegs: number[] = [];
    for (const stream of vf.streamlines) {
      if (stream.length < 2) continue;
      for (let i = 0; i < stream.length - 1; i += 1) {
        const a = stream[i]!;
        const b = stream[i + 1]!;
        streamSegs.push(a[0], a[1], a[2], b[0], b[1], b[2]);
      }
    }
    if (streamSegs.length >= 6) {
      const smesh = new THREE.Mesh(
        buildHairlineSegmentsGeometry(new Float32Array(streamSegs)),
        createMathHairlineMaterial({
          color: '#f59e0b',
          lineWidth: 1.8,
          opacity: 0.9,
          is3dView: true,
          resolution,
          proximity: 1e6,
        }),
      );
      smesh.userData.isHairline = true;
      group.add(smesh);
    }
  }

  return group;
}

export function MathSceneGraphViewport({
  theme,
  view,
  evaluatedScene,
  toolMode,
  cameraKeyframe,
  cameraCaptureRef,
  onDragHandle,
  toolbarSlot,
}: MathSceneGraphViewportProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const hudTicksRef = useRef<HTMLDivElement | null>(null);
  const hudVerticesRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [ticks, setTicks] = useState<HudAxisTick[]>([]);
  const [vertices, setVertices] = useState<HudVertexAnchor[]>([]);
  const [pinnedVertexId, setPinnedVertexId] = useState<string | null>(null);
  const [hoveredVertexId, setHoveredVertexId] = useState<string | null>(null);
  const [probeHit, setProbeHit] = useState<MathProbeHit | null>(null);
  const [probeScreen, setProbeScreen] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [activeDragLabel, setActiveDragLabel] = useState<string | null>(null);
  const [activeCamPreset, setActiveCamPreset] = useState<
    'iso' | 'top' | 'front' | null
  >(null);
  const [scaleReadout, setScaleReadout] = useState<{
    major: string;
    minor: string;
  }>({ major: '1', minor: '0.2' });

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const phase = useWorkspacePhase('math');
  const invalidateRef = useRef<(() => void) | null>(null);
  // Props, projected labels and selection may change without moving the camera.
  useEffect(() => {
    invalidateRef.current?.();
  });
  const released = phase === 'suspended' || phase === 'evicted';
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const worldScaleGroupRef = useRef<THREE.Group | null>(null);
  const gridGroupRef = useRef<THREE.Group | null>(null);
  const dynamicCurvesGroupRef = useRef<THREE.Group | null>(null);
  const contentGroupRef = useRef<THREE.Group | null>(null);
  const surfaceLayerRef = useRef<SurfaceLayer | null>(null);
  const framing = useMemo(
    () =>
      view.space.startsWith('cartesian')
        ? surfaceBounds(evaluatedScene.items)
        : null,
    [evaluatedScene.items, view.space],
  );
  const framingRef = useRef(framing);
  framingRef.current = framing;
  const previousFramingRef = useRef<typeof framing>(null);
  const fitPresetRef = useRef<SurfacePreset | null>(null);
  const scaleGizmoHitsRef = useRef<THREE.Object3D[]>([]);
  const gizmoSyncRef = useRef<((q: THREE.Quaternion) => void) | null>(null);
  const [gizmoMode, setGizmoMode] = useState<GizmoInteractMode>('rotate');
  const [axisScale, setAxisScale] =
    useState<AxisStretchScale>(DEFAULT_AXIS_STRETCH);
  const gizmoModeRef = useRef<GizmoInteractMode>('rotate');
  const axisScaleRef = useRef<AxisStretchScale>(DEFAULT_AXIS_STRETCH);
  gizmoModeRef.current = gizmoMode;
  axisScaleRef.current = axisScale;
  const resolutionRef = useRef(new THREE.Vector2(1024, 768));
  const lastGridKeyRef = useRef<string>('');
  const gridAnchorRef = useRef<Float64Norm2d | null>(null);
  const curveAnchorRef = useRef<Float64Norm2d | null>(null);
  const lastMajorStepRef = useRef<number>(1);
  const cam2dRef = useRef<{
    cx: number;
    cy: number;
    halfH: number;
    targetCx: number;
    targetCy: number;
    targetHalfH: number;
    animating: boolean;
  }>({
    cx: 0,
    cy: 0,
    halfH: 5.2,
    targetCx: 0,
    targetCy: 0,
    targetHalfH: 5.2,
    animating: false,
  });
  const lastCurveSampleRef = useRef<{
    xMin: number;
    xMax: number;
    yMin: number;
    yMax: number;
    xSpan: number;
    sceneObj: EvaluatedMathScene | null;
    viewSpace: string;
    is3d: boolean;
  } | null>(null);
  const darkRef = useRef<boolean>(theme !== 'light');

  const pickTargetsRef = useRef<THREE.Object3D[]>([]);
  const dragTargetsRef = useRef<THREE.Object3D[]>([]);
  const ticksRef = useRef<HudAxisTick[]>([]);
  const verticesRef = useRef<HudVertexAnchor[]>([]);
  const pinnedRef = useRef<string | null>(null);
  const hoveredRef = useRef<string | null>(null);
  const probeActiveRef = useRef<boolean>(false);
  const toolModeRef = useRef<MathViewportToolMode>(toolMode);
  const evalSceneRef = useRef<EvaluatedMathScene>(evaluatedScene);
  const onDragRef = useRef(onDragHandle);
  const viewRef = useRef(view);
  const desiredCamPosRef = useRef<THREE.Vector3 | null>(null);
  const desiredCamTargetRef = useRef<THREE.Vector3 | null>(null);
  const lastIs3dRef = useRef<boolean | null>(null);

  const dark = theme !== 'light';
  const is3d = evaluatedScene.is3d;
  const extent = evaluatedScene.recommendedExtent;

  darkRef.current = dark;
  ticksRef.current = ticks;
  verticesRef.current = vertices;
  pinnedRef.current = pinnedVertexId;
  hoveredRef.current = hoveredVertexId;
  probeActiveRef.current = probeHit !== null;
  toolModeRef.current = toolMode;

  useEffect(() => {
    if (toolMode !== 'probe') {
      setProbeHit(null);
      setProbeScreen(null);
    }
  }, [toolMode]);
  evalSceneRef.current = evaluatedScene;
  onDragRef.current = onDragHandle;
  viewRef.current = view;

  // Expose live camera capture callback for StoryDeck keyframe recording
  useEffect(() => {
    if (!cameraCaptureRef) return;
    cameraCaptureRef.current = () => {
      const cam = cameraRef.current;
      const ctrl = controlsRef.current;
      if (!cam || !ctrl) return null;
      return {
        position: [
          Number(cam.position.x.toFixed(2)),
          Number(cam.position.y.toFixed(2)),
          Number(cam.position.z.toFixed(2)),
        ],
        target: [
          Number(ctrl.target.x.toFixed(2)),
          Number(ctrl.target.y.toFixed(2)),
          Number(ctrl.target.z.toFixed(2)),
        ],
      };
    };
    return () => {
      cameraCaptureRef.current = null;
    };
  }, [cameraCaptureRef]);

  // Trigger smooth camera glide when StoryDeck keyframe changes
  useEffect(() => {
    if (!cameraKeyframe) return;
    invalidateRef.current?.();
    fitPresetRef.current = null;
    desiredCamPosRef.current = new THREE.Vector3(...cameraKeyframe.position);
    desiredCamTargetRef.current = new THREE.Vector3(...cameraKeyframe.target);
  }, [cameraKeyframe]);

  // Persistent WebGL2 renderer & interaction handlers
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

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h);
    resolutionRef.current.set(w * dpr, h * dpr);
    host.replaceChildren(renderer.domElement);

    const threeScene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      FIXED_2D_FOV_DEG,
      w / h,
      0.01,
      2000,
    );
    camera.position.set(0, 0, FIXED_2D_CAM_Z);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.0005;
    controls.maxDistance = 500000;
    controls.screenSpacePanning = true;

    const handleControlStart = () => {
      fitPresetRef.current = null;
      desiredCamPosRef.current = null;
      desiredCamTargetRef.current = null;
      setActiveCamPreset(null);
    };
    controls.addEventListener('start', handleControlStart);

    const ambient = new THREE.AmbientLight(0xffffff, 0.72);
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.85);
    keyLight.position.set(8, 12, 9);
    threeScene.add(ambient, keyLight);

    const worldScaleGroup = new THREE.Group();
    const gridGroup = new THREE.Group();
    const dynamicCurvesGroup = new THREE.Group();
    const contentGroup = new THREE.Group();
    const surfaces = new SurfaceLayer();
    surfaceLayerRef.current = surfaces;
    worldScaleGroup.add(gridGroup, dynamicCurvesGroup, contentGroup, surfaces);
    threeScene.add(worldScaleGroup);

    // In-scene 3D Blender X/Y/Z Scale Gizmo (shown when gizmoMode === 'stretch' in 3D)
    const { group: scaleGizmoGroup, hitTargets: scaleGizmoHits } =
      buildInSceneScaleGizmo('z-up');
    scaleGizmoGroup.visible = false;
    threeScene.add(scaleGizmoGroup);

    rendererRef.current = renderer;
    sceneRef.current = threeScene;
    cameraRef.current = camera;
    controlsRef.current = controls;
    worldScaleGroupRef.current = worldScaleGroup;
    gridGroupRef.current = gridGroup;
    dynamicCurvesGroupRef.current = dynamicCurvesGroup;
    contentGroupRef.current = contentGroup;
    scaleGizmoHitsRef.current = scaleGizmoHits;

    // Raycaster for Vertex Click/Hover, Direct Handle Dragging, 3D Axis Stretch Gizmo, and Math Probe
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const intersectPt = new THREE.Vector3();
    const scaledAnchorScratch = new THREE.Vector3();
    const projScratch = { x: 0, y: 0, visible: false };
    let downPt: { x: number; y: number } | null = null;
    let activeDrag: DraggableHandleMeta | null = null;
    let activeAxisStretch: {
      axis: GizmoAxisKey;
      screenDirX: number;
      screenDirY: number;
      startX: number;
      startY: number;
      startScale: number;
      pointerId: number;
    } | null = null;
    let pan2dLast: { x: number; y: number; pointerId: number } | null = null;

    const isFloat642dMode = () =>
      !evalSceneRef.current.is3d && viewRef.current.space === 'cartesian-2d';

    const updateNdc = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      return rect;
    };

    const onWheel = (ev: WheelEvent) => {
      if (!isFloat642dMode()) return;
      ev.preventDefault();
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const ndcX = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      const aspect = rect.width / rect.height;
      const c2 = cam2dRef.current;
      const wx = c2.cx + ndcX * aspect * c2.halfH;
      const wy = c2.cy + ndcY * c2.halfH;
      const zoomFactor = Math.exp(
        Math.max(-0.45, Math.min(0.45, ev.deltaY * 0.00135)),
      );
      const nextHalfH = Math.max(
        FLOAT64_MIN_HALF_H,
        Math.min(FLOAT64_MAX_HALF_H, c2.halfH * zoomFactor),
      );
      c2.cx = wx - ndcX * aspect * nextHalfH;
      c2.cy = wy - ndcY * nextHalfH;
      c2.halfH = nextHalfH;
      c2.animating = false;
      setActiveCamPreset(null);
    };

    const onContextMenu = (ev: MouseEvent) => {
      if (isFloat642dMode()) ev.preventDefault();
    };

    const onPointerDown = (ev: PointerEvent) => {
      downPt = { x: ev.clientX, y: ev.clientY };
      const rect = updateNdc(ev);
      if (!rect) return;
      raycaster.setFromCamera(pointerNdc, camera);

      // In-Scene 3D Blender Axis Stretch Gizmo Drag (takes precedence in 3D stretch mode)
      if (
        ev.button === 0 &&
        evalSceneRef.current.is3d &&
        gizmoModeRef.current === 'stretch' &&
        scaleGizmoHitsRef.current.length > 0
      ) {
        const gHits = raycaster.intersectObjects(
          scaleGizmoHitsRef.current,
          false,
        );
        const gMeta = gHits[0]?.object.userData.scaleGizmoHandle as
          InSceneScaleGizmoHandleMeta | undefined;
        if (gMeta) {
          const originScreen = { x: 0, y: 0, visible: false };
          const tipScreen = { x: 0, y: 0, visible: false };
          projectToScreen(
            new THREE.Vector3(0, 0, 0),
            camera,
            rect.width,
            rect.height,
            originScreen,
          );
          projectToScreen(
            gMeta.worldDir.clone(),
            camera,
            rect.width,
            rect.height,
            tipScreen,
          );
          const sdx = tipScreen.x - originScreen.x;
          const sdy = tipScreen.y - originScreen.y;
          const sLen = Math.hypot(sdx, sdy) || 1;
          const startScale = axisScaleRef.current[gMeta.axis];
          activeAxisStretch = {
            axis: gMeta.axis,
            screenDirX: sdx / sLen,
            screenDirY: sdy / sLen,
            startX: ev.clientX,
            startY: ev.clientY,
            startScale,
            pointerId: ev.pointerId,
          };
          controls.enabled = false;
          setActiveDragLabel(
            `拉伸 ${gMeta.axis.toUpperCase()} 轴 (${startScale.toFixed(2)}×)`,
          );
          try {
            renderer.domElement.setPointerCapture(ev.pointerId);
          } catch {
            // ignore
          }
          return;
        }
      }

      // Direct Manipulation Drag Mode (takes precedence over pan on left button)
      if (
        ev.button === 0 &&
        toolModeRef.current === 'drag' &&
        dragTargetsRef.current.length > 0
      ) {
        const hits = raycaster.intersectObjects(dragTargetsRef.current, false);
        const meta = hits[0]?.object.userData.dragHandle as
          DraggableHandleMeta | undefined;
        if (meta && hits[0]) {
          activeDrag = meta;
          controls.enabled = false;
          setActiveDragLabel(meta.label);
          if (evalSceneRef.current.is3d) {
            const camDir = new THREE.Vector3();
            camera.getWorldDirection(camDir);
            dragPlane.setFromNormalAndCoplanarPoint(
              camDir.negate(),
              hits[0].object.position,
            );
          } else {
            dragPlane.set(new THREE.Vector3(0, 0, 1), 0);
          }
          try {
            renderer.domElement.setPointerCapture(ev.pointerId);
          } catch {
            // ignore
          }
          return;
        }
      }

      // Float64 2D infinite pan on left or right drag
      if (isFloat642dMode() && (ev.button === 0 || ev.button === 2)) {
        pan2dLast = { x: ev.clientX, y: ev.clientY, pointerId: ev.pointerId };
        cam2dRef.current.animating = false;
        setActiveCamPreset(null);
        try {
          renderer.domElement.setPointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      // OrbitControls owns camera motion. Pure surfaces have no CPU pick targets.
      if (
        framingRef.current &&
        !activeAxisStretch &&
        !activeDrag &&
        gizmoModeRef.current === 'rotate' &&
        !probeActiveRef.current
      )
        return;
      const rect = updateNdc(ev);
      if (!rect) return;
      const in2dFloat = isFloat642dMode();

      if (pan2dLast && pan2dLast.pointerId === ev.pointerId && in2dFloat) {
        const dxPx = ev.clientX - pan2dLast.x;
        const dyPx = ev.clientY - pan2dLast.y;
        pan2dLast = { x: ev.clientX, y: ev.clientY, pointerId: ev.pointerId };
        const c2 = cam2dRef.current;
        const unitsPerPx = (2 * c2.halfH) / Math.max(1, rect.height);
        c2.cx -= dxPx * unitsPerPx;
        c2.cy += dyPx * unitsPerPx;
        renderer.domElement.style.cursor = 'grabbing';
        return;
      }

      if (activeAxisStretch && activeAxisStretch.pointerId === ev.pointerId) {
        const dx = ev.clientX - activeAxisStretch.startX;
        const dy = ev.clientY - activeAxisStretch.startY;
        const projPx =
          dx * activeAxisStretch.screenDirX + dy * activeAxisStretch.screenDirY;
        const nextVal = clampAxisStretch(
          activeAxisStretch.startScale * Math.exp(projPx * 0.0085),
          activeAxisStretch.startScale,
        );
        const nextScale: AxisStretchScale = {
          ...axisScaleRef.current,
          [activeAxisStretch.axis]: nextVal,
        };
        axisScaleRef.current = nextScale;
        setAxisScale(nextScale);
        setActiveDragLabel(
          `拉伸 ${activeAxisStretch.axis.toUpperCase()} 轴 (${nextVal.toFixed(2)}×)`,
        );
        renderer.domElement.style.cursor = 'ew-resize';
        return;
      }

      raycaster.setFromCamera(pointerNdc, camera);

      if (activeDrag) {
        if (in2dFloat) {
          const c2 = cam2dRef.current;
          const aspect = rect.width / Math.max(1, rect.height);
          let mx = c2.cx + pointerNdc.x * aspect * c2.halfH;
          let my = c2.cy + pointerNdc.y * c2.halfH;
          if (ev.shiftKey) {
            const snap = Math.max(1e-10, lastMajorStepRef.current * 0.5);
            mx = Math.round(mx / snap) * snap;
            my = Math.round(my / snap) * snap;
          } else {
            mx = Number(mx.toFixed(4));
            my = Number(my.toFixed(4));
          }
          onDragRef.current?.({
            objectId: activeDrag.objectId,
            role: activeDrag.role,
            coords: [mx, my, 0],
          });
          return;
        }
        if (raycaster.ray.intersectPlane(dragPlane, intersectPt)) {
          if (evalSceneRef.current.is3d) {
            intersectPt.set(
              intersectPt.x / Math.max(0.05, worldScaleGroup.scale.x),
              intersectPt.y / Math.max(0.05, worldScaleGroup.scale.y),
              intersectPt.z / Math.max(0.05, worldScaleGroup.scale.z),
            );
          }
          let [mx, my, mz] = worldToMath(
            intersectPt,
            evalSceneRef.current.is3d,
          );
          if (!activeDrag.is3d) mz = 0;
          if (ev.shiftKey) {
            mx = Math.round(mx * 2) / 2;
            my = Math.round(my * 2) / 2;
            mz = Math.round(mz * 2) / 2;
          } else {
            mx = Number(mx.toFixed(2));
            my = Number(my.toFixed(2));
            mz = Number(mz.toFixed(2));
          }
          onDragRef.current?.({
            objectId: activeDrag.objectId,
            role: activeDrag.role,
            coords: [mx, my, mz],
          });
        }
        return;
      }

      // Probe mode: snap to roots/extrema/intersections or curve + tangent slope
      if (toolModeRef.current === 'probe' && !evalSceneRef.current.is3d) {
        if (in2dFloat) {
          const c2 = cam2dRef.current;
          const aspect = rect.width / Math.max(1, rect.height);
          const mx = c2.cx + pointerNdc.x * aspect * c2.halfH;
          const my = c2.cy + pointerNdc.y * c2.halfH;
          const snapR = Math.max(1e-11, c2.halfH * 0.045);
          const hit = evaluateSceneProbe(evalSceneRef.current, mx, my, snapR);
          setProbeHit(hit);
          if (hit) {
            const sx =
              rect.width * 0.5 +
              ((hit.worldX - c2.cx) / c2.halfH) * (rect.height * 0.5);
            const sy =
              rect.height * 0.5 -
              ((hit.worldY - c2.cy) / c2.halfH) * (rect.height * 0.5);
            setProbeScreen({ x: sx, y: sy });
          } else {
            setProbeScreen(null);
          }
          renderer.domElement.style.cursor = 'crosshair';
          return;
        }
        const z0 = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
        if (raycaster.ray.intersectPlane(z0, intersectPt)) {
          const snapR = Math.max(
            1e-4,
            camera.position.distanceTo(controls.target) * 0.025,
          );
          const hit = evaluateSceneProbe(
            evalSceneRef.current,
            intersectPt.x,
            intersectPt.y,
            snapR,
          );
          setProbeHit(hit);
          if (hit) {
            projectToScreen(
              new THREE.Vector3(hit.worldX, hit.worldY, 0),
              camera,
              rect.width,
              rect.height,
              projScratch,
            );
            setProbeScreen(
              projScratch.visible
                ? { x: projScratch.x, y: projScratch.y }
                : null,
            );
          } else {
            setProbeScreen(null);
          }
        }
        renderer.domElement.style.cursor = 'crosshair';
        return;
      }

      if (probeActiveRef.current) {
        setProbeHit(null);
        setProbeScreen(null);
      }

      // In-scene Blender scale gizmo hover cursor hint
      if (
        evalSceneRef.current.is3d &&
        gizmoModeRef.current === 'stretch' &&
        scaleGizmoHitsRef.current.length > 0
      ) {
        const gHits = raycaster.intersectObjects(
          scaleGizmoHitsRef.current,
          false,
        );
        if (gHits.length > 0) {
          renderer.domElement.style.cursor = 'grab';
          return;
        }
      }

      // Vertex pin hover check
      const targets =
        toolModeRef.current === 'drag'
          ? dragTargetsRef.current
          : pickTargetsRef.current;
      if (targets.length === 0) {
        renderer.domElement.style.cursor = '';
        return;
      }
      const hits = raycaster.intersectObjects(targets, false);
      const hitId =
        (hits[0]?.object.userData.vertexAnchorId as string | undefined) ?? null;
      if (hitId !== hoveredRef.current) setHoveredVertexId(hitId);
      renderer.domElement.style.cursor = hitId
        ? toolModeRef.current === 'drag'
          ? 'grab'
          : 'pointer'
        : '';
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (activeAxisStretch && activeAxisStretch.pointerId === ev.pointerId) {
        activeAxisStretch = null;
        controls.enabled = !isFloat642dMode();
        setActiveDragLabel(null);
        renderer.domElement.style.cursor = '';
        try {
          if (renderer.domElement.hasPointerCapture(ev.pointerId)) {
            renderer.domElement.releasePointerCapture(ev.pointerId);
          }
        } catch {
          // ignore
        }
        return;
      }

      if (pan2dLast && pan2dLast.pointerId === ev.pointerId) {
        pan2dLast = null;
        renderer.domElement.style.cursor = '';
        try {
          if (renderer.domElement.hasPointerCapture(ev.pointerId)) {
            renderer.domElement.releasePointerCapture(ev.pointerId);
          }
        } catch {
          // ignore
        }
      }

      if (activeDrag) {
        activeDrag = null;
        controls.enabled = !isFloat642dMode();
        setActiveDragLabel(null);
        try {
          if (renderer.domElement.hasPointerCapture(ev.pointerId)) {
            renderer.domElement.releasePointerCapture(ev.pointerId);
          }
        } catch {
          // ignore
        }
        return;
      }

      if (!downPt) return;
      const moved = Math.hypot(ev.clientX - downPt.x, ev.clientY - downPt.y);
      downPt = null;
      if (moved > 5) return;
      const rect = updateNdc(ev);
      if (!rect) return;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(pickTargetsRef.current, false);
      const hitId =
        (hits[0]?.object.userData.vertexAnchorId as string | undefined) ?? null;
      setPinnedVertexId((prev) =>
        hitId ? (prev === hitId ? null : hitId) : null,
      );
    };

    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    renderer.domElement.addEventListener('contextmenu', onContextMenu);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const computeLiveBounds = (
      vw: number,
      vh: number,
      curIs3d: boolean,
      in2dFloat: boolean,
    ): AdaptiveViewportBounds => {
      const aspect = Math.max(0.25, vw / Math.max(1, vh));
      if (in2dFloat) {
        const c2 = cam2dRef.current;
        const halfH = c2.halfH;
        const halfW = halfH * aspect;
        return {
          xMin: c2.cx - halfW,
          xMax: c2.cx + halfW,
          yMin: c2.cy - halfH,
          yMax: c2.cy + halfH,
          zMin: -4,
          zMax: 4,
        };
      }
      const camDist = Math.max(
        0.0005,
        camera.position.distanceTo(controls.target),
      );
      const halfH =
        camDist * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
      const halfW = halfH * aspect;
      if (!curIs3d) {
        return {
          xMin: controls.target.x - halfW,
          xMax: controls.target.x + halfW,
          yMin: controls.target.y - halfH,
          yMax: controls.target.y + halfH,
          zMin: -4,
          zMax: 4,
        };
      }
      // Generous 3D horizon span so grids and curves expand seamlessly across the 3D plane!
      const span = Math.max(1e-5, halfH * 2.35);
      const scale = axisScaleRef.current;
      return {
        xMin: (controls.target.x - span) / scale.x,
        xMax: (controls.target.x + span) / scale.x,
        yMin: (-controls.target.z - span) / scale.y,
        yMax: (-controls.target.z + span) / scale.y,
        zMin: (controls.target.y - span * 0.75) / scale.z,
        zMax: (controls.target.y + span * 0.75) / scale.z,
      };
    };

    const syncDynamicViewportLayers = (
      vw: number,
      vh: number,
      in2dFloat: boolean,
    ) => {
      const curScene = evalSceneRef.current;
      const curView = viewRef.current;
      const curDark = darkRef.current;
      const curIs3d = curScene.is3d;
      const bounds = computeLiveBounds(vw, vh, curIs3d, in2dFloat);
      const xSpan = Math.max(1e-13, bounds.xMax - bounds.xMin);
      const ySpan = Math.max(1e-13, bounds.yMax - bounds.yMin);

      // 1. GeoGebra-style multi-scale grid & tick cascade (supports 1E-11 -> 1E+11!)
      const step = Math.max(
        1e-14,
        gridMajorStep(xSpan, vw, curView.tickUnit, curIs3d ? 86 : 72),
      );
      lastMajorStepRef.current = step;
      const padX = curIs3d ? 0 : xSpan * 0.08;
      const padY = curIs3d ? 0 : ySpan * 0.08;
      const qX0 = Math.floor((bounds.xMin - padX) / step);
      const qX1 = Math.ceil((bounds.xMax + padX) / step);
      const qY0 = Math.floor((bounds.yMin - padY) / step);
      const qY1 = Math.ceil((bounds.yMax + padY) / step);
      // Quantize depth in displayed units. A small automatic Z scale must not
      // force a new grid for every sub-pixel zoom increment.
      const depthStep =
        (step * axisScaleRef.current.x) / axisScaleRef.current.z;
      const depthKey = curIs3d
        ? `${axisScaleRef.current.z}:${Math.floor(bounds.zMin / depthStep)}:${Math.ceil(bounds.zMax / depthStep)}`
        : '';
      const gridKey = `${depthKey}:${in2dFloat ? 'f64' : 'p3d'}:${curView.space}:${curView.tickUnit}:${curView.showGrid}:${curView.showAxes}:${curIs3d}:${curDark}:${step.toExponential(3)}:${qX0}:${qX1}:${qY0}:${qY1}:${Math.round(vw / 40)}:${Math.round(vh / 40)}`;

      if (gridKey !== lastGridKeyRef.current) {
        lastGridKeyRef.current = gridKey;
        disposeObject3D(gridGroup);
        gridGroup.clear();
        const nextTicks: HudAxisTick[] = [];
        const paddedBounds: AdaptiveViewportBounds = curIs3d
          ? bounds
          : {
              xMin: bounds.xMin - padX,
              xMax: bounds.xMax + padX,
              yMin: bounds.yMin - padY,
              yMax: bounds.yMax + padY,
              zMin: bounds.zMin,
              zMax: bounds.zMax,
            };
        const norm2d: Float64Norm2d | undefined = in2dFloat
          ? {
              cx: cam2dRef.current.cx,
              cy: cam2dRef.current.cy,
              halfH: cam2dRef.current.halfH,
            }
          : undefined;
        const built = buildCoordinateGridGroup(
          curView,
          curIs3d,
          paddedBounds,
          vw,
          vh,
          curDark,
          resolutionRef.current,
          nextTicks,
          norm2d,
        );
        gridGroup.add(built.group);
        gridAnchorRef.current = norm2d ?? null;
        gridGroup.position.set(0, 0, 0);
        gridGroup.scale.setScalar(1);
        ticksRef.current = nextTicks;
        setTicks(nextTicks);
        setScaleReadout((prev) =>
          prev.major === built.stepLabel && prev.minor === built.minorStepLabel
            ? prev
            : { major: built.stepLabel, minor: built.minorStepLabel },
        );
      } else if (in2dFloat && gridAnchorRef.current) {
        const a = gridAnchorRef.current;
        const c2 = cam2dRef.current;
        gridGroup.scale.setScalar(a.halfH / c2.halfH);
        gridGroup.position.set(
          (a.cx - c2.cx) / c2.halfH,
          (a.cy - c2.cy) / c2.halfH,
          0,
        );
      } else {
        gridGroup.position.set(0, 0, 0);
        gridGroup.scale.setScalar(1);
      }

      // 2. Live viewport-adaptive curve resampling in BOTH 2D & 3D Cartesian modes!
      const useDynamicCurves =
        curView.space === 'cartesian-2d' || curView.space === 'cartesian-3d';
      if (!useDynamicCurves || framingRef.current) {
        if (dynamicCurvesGroup.children.length > 0) {
          disposeObject3D(dynamicCurvesGroup);
          dynamicCurvesGroup.clear();
          lastCurveSampleRef.current = null;
          curveAnchorRef.current = null;
        }
        return;
      }

      const prevSample = lastCurveSampleRef.current;
      const needsResample =
        !prevSample ||
        prevSample.sceneObj !== curScene ||
        prevSample.viewSpace !== curView.space ||
        prevSample.is3d !== curIs3d ||
        Math.abs(Math.log(xSpan / Math.max(1e-14, prevSample.xSpan))) > 0.08 ||
        bounds.xMin < prevSample.xMin + xSpan * 0.05 ||
        bounds.xMax > prevSample.xMax - xSpan * 0.05 ||
        bounds.yMin < prevSample.yMin + ySpan * 0.05 ||
        bounds.yMax > prevSample.yMax - ySpan * 0.05;

      if (needsResample) {
        const marginX = xSpan * 0.24;
        const marginY = ySpan * 0.24;
        const sampleBounds: AdaptiveViewportBounds = {
          xMin: bounds.xMin - marginX,
          xMax: bounds.xMax + marginX,
          yMin: bounds.yMin - marginY,
          yMax: bounds.yMax + marginY,
          zMin: bounds.zMin,
          zMax: bounds.zMax,
        };
        const norm2d: Float64Norm2d | undefined = in2dFloat
          ? {
              cx: cam2dRef.current.cx,
              cy: cam2dRef.current.cy,
              halfH: cam2dRef.current.halfH,
            }
          : undefined;
        disposeObject3D(dynamicCurvesGroup);
        dynamicCurvesGroup.clear();
        dynamicCurvesGroup.add(
          buildDynamic2dCurvesGroup(
            curScene,
            curView,
            curIs3d,
            sampleBounds,
            vw,
            resolutionRef.current,
            norm2d,
          ),
        );
        curveAnchorRef.current = norm2d ?? null;
        dynamicCurvesGroup.position.set(0, 0, 0);
        dynamicCurvesGroup.scale.setScalar(1);
        lastCurveSampleRef.current = {
          xMin: sampleBounds.xMin,
          xMax: sampleBounds.xMax,
          yMin: sampleBounds.yMin,
          yMax: sampleBounds.yMax,
          xSpan,
          sceneObj: curScene,
          viewSpace: curView.space,
          is3d: curIs3d,
        };
      } else if (in2dFloat && curveAnchorRef.current) {
        const a = curveAnchorRef.current;
        const c2 = cam2dRef.current;
        dynamicCurvesGroup.scale.setScalar(a.halfH / c2.halfH);
        dynamicCurvesGroup.position.set(
          (a.cx - c2.cx) / c2.halfH,
          (a.cy - c2.cy) / c2.halfH,
          0,
        );
      } else {
        dynamicCurvesGroup.position.set(0, 0, 0);
        dynamicCurvesGroup.scale.setScalar(1);
      }
    };

    const tanHalfFov = Math.tan(
      THREE.MathUtils.degToRad(FIXED_2D_FOV_DEG * 0.5),
    );
    const planeTmpVec = new THREE.Vector3();
    const labelPositions: number[] = [];

    const animate = () => {
      const in2dFloat = isFloat642dMode();
      const vw = host.clientWidth;
      const vh = host.clientHeight;
      let camDist = FIXED_2D_CAM_Z;

      if (in2dFloat) {
        controls.enabled = false;
        const c2 = cam2dRef.current;
        if (c2.animating) {
          c2.cx += (c2.targetCx - c2.cx) * 0.16;
          c2.cy += (c2.targetCy - c2.cy) * 0.16;
          const logCur = Math.log(c2.halfH);
          const logTgt = Math.log(c2.targetHalfH);
          const nextLog = logCur + (logTgt - logCur) * 0.16;
          c2.halfH = Math.exp(nextLog);
          if (
            Math.abs(logTgt - nextLog) < 0.002 &&
            Math.hypot(c2.targetCx - c2.cx, c2.targetCy - c2.cy) <
              c2.halfH * 0.002
          ) {
            c2.cx = c2.targetCx;
            c2.cy = c2.targetCy;
            c2.halfH = c2.targetHalfH;
            c2.animating = false;
          }
        }
        // Park Three.js camera in its optimal Float32 sweet spot!
        camera.position.set(0, 0, FIXED_2D_CAM_Z);
        camera.lookAt(0, 0, 0);
        if (
          Math.abs(camera.near - 0.1) > 0.02 ||
          Math.abs(camera.far - 100) > 5
        ) {
          camera.near = 0.1;
          camera.far = 100;
          camera.updateProjectionMatrix();
        }
        contentGroup.scale.setScalar(1 / c2.halfH);
        contentGroup.position.set(-c2.cx / c2.halfH, -c2.cy / c2.halfH, 0);
        camDist = c2.halfH * 2.15;
      } else {
        if (!activeDrag) controls.enabled = true;
        contentGroup.position.set(0, 0, 0);
        contentGroup.scale.setScalar(1);
        if (desiredCamPosRef.current) {
          camera.position.lerp(desiredCamPosRef.current, 0.14);
          const tol = Math.max(
            1e-5,
            camera.position.distanceTo(controls.target) * 0.0025,
          );
          if (camera.position.distanceTo(desiredCamPosRef.current) < tol) {
            camera.position.copy(desiredCamPosRef.current);
            desiredCamPosRef.current = null;
          }
        }
        if (desiredCamTargetRef.current) {
          controls.target.lerp(desiredCamTargetRef.current, 0.14);
          const tol = Math.max(
            1e-5,
            camera.position.distanceTo(controls.target) * 0.0025,
          );
          if (controls.target.distanceTo(desiredCamTargetRef.current) < tol) {
            controls.target.copy(desiredCamTargetRef.current);
            desiredCamTargetRef.current = null;
          }
        }
        controls.update();

        // Dynamic camera near/far planes for deep 3D zoom without clipping
        camDist = Math.max(0.0005, camera.position.distanceTo(controls.target));
        const targetNear = Math.max(1e-5, camDist * 0.0025);
        const targetFar = Math.max(2000, camDist * 320);
        if (
          Math.abs(camera.near - targetNear) > camera.near * 0.18 ||
          Math.abs(camera.far - targetFar) > camera.far * 0.25
        ) {
          camera.near = targetNear;
          camera.far = targetFar;
          camera.updateProjectionMatrix();
        }
      }

      if (vw > 0 && vh > 0) {
        syncDynamicViewportLayers(vw, vh, in2dFloat);

        // Lock arrowheads, dots, right-angle brackets to constant CSS pixels + update planes!
        const safeVh = Math.max(120, vh);
        const curHalfH2d = cam2dRef.current.halfH;

        contentGroup.traverse((child) => {
          const arrowMeta = child.userData.screenScaleArrow as
            ScreenScaleArrowMeta | undefined;
          if (arrowMeta) {
            if (in2dFloat) {
              const mathPerPx = (2 * curHalfH2d) / safeVh;
              const desiredMathLen = Math.min(
                arrowMeta.shaftLen * arrowMeta.maxShaftFrac,
                arrowMeta.targetPx * mathPerPx,
              );
              child.scale.setScalar(Math.max(1e-12, desiredMathLen));
            } else {
              const tipDepth = Math.max(
                camera.near * 2,
                camera.position.distanceTo(arrowMeta.tipWorld),
              );
              const worldPerPx = (2 * tipDepth * tanHalfFov) / safeVh;
              const desiredWorldLen = Math.min(
                arrowMeta.shaftLen * arrowMeta.maxShaftFrac,
                arrowMeta.targetPx * worldPerPx,
              );
              child.scale.setScalar(Math.max(1e-6, desiredWorldLen));
            }
            return;
          }

          const dotMeta = child.userData.screenScaleDot as
            ScreenScaleDotMeta | undefined;
          if (dotMeta) {
            if (in2dFloat) {
              const mathPerPx = (2 * curHalfH2d) / safeVh;
              child.scale.setScalar(
                Math.max(1e-12, dotMeta.targetPx * mathPerPx),
              );
            } else {
              const dotDepth = Math.max(
                camera.near * 2,
                camera.position.distanceTo(dotMeta.posWorld),
              );
              const worldPerPx = (2 * dotDepth * tanHalfFov) / safeVh;
              child.scale.setScalar(
                Math.max(1e-6, dotMeta.targetPx * worldPerPx),
              );
            }
            return;
          }

          const orthoMeta = child.userData.screenScaleOrtho as
            ScreenScaleOrthoMeta | undefined;
          if (orthoMeta) {
            const orthoDepth = Math.max(
              camera.near * 2,
              camera.position.distanceTo(orthoMeta.posWorld),
            );
            const worldPerPx = (2 * orthoDepth * tanHalfFov) / safeVh;
            const desiredLen = Math.min(
              orthoMeta.maxWorldSize,
              orthoMeta.targetPx * worldPerPx,
            );
            child.scale.setScalar(Math.max(1e-5, desiredLen));
            return;
          }

          const planeMeta = child.userData.infinitePlane as
            InfinitePlaneMeta | undefined;
          if (planeMeta) {
            const rev = planeMeta.revealProgress;
            const mesh = child as THREE.Mesh;
            if (rev <= 0.001) {
              child.visible = false;
              return;
            }
            child.visible = true;
            if (rev >= 0.999) {
              // reveal === 1 -> Infinite plane anchored to live camera target projection!
              planeTmpVec.copy(controls.target).sub(planeMeta.footWorld);
              const signedDist = planeTmpVec.dot(planeMeta.normalWorld);
              child.position
                .copy(controls.target)
                .addScaledVector(planeMeta.normalWorld, -signedDist);
              const planeSpan = Math.max(
                24,
                camDist * 5.8,
                planeMeta.distFromOrigin * 2.8,
              );
              child.scale.set(planeSpan, planeSpan, 1);
              if (mesh.material instanceof THREE.ShaderMaterial) {
                if (mesh.material.uniforms.uBounded) {
                  mesh.material.uniforms.uBounded.value = 0.0;
                }
                if (mesh.material.uniforms.uGridScale) {
                  mesh.material.uniforms.uGridScale.value = Math.max(
                    4,
                    planeSpan / Math.max(1e-6, lastMajorStepRef.current * 2),
                  );
                }
              }
            } else {
              // reveal < 1 -> Finite bounded patch centered at foot P₀ with visible border!
              child.position.copy(planeMeta.footWorld);
              const finiteSpan = Math.max(
                0.35,
                Math.pow(rev, 1.3) * planeMeta.baseFiniteExtent,
              );
              child.scale.set(finiteSpan, finiteSpan, 1);
              if (mesh.material instanceof THREE.ShaderMaterial) {
                if (mesh.material.uniforms.uBounded) {
                  mesh.material.uniforms.uBounded.value = 1.0;
                }
                if (mesh.material.uniforms.uGridScale) {
                  mesh.material.uniforms.uGridScale.value = Math.max(
                    2,
                    finiteSpan / Math.max(1e-6, lastMajorStepRef.current),
                  );
                }
              }
            }
            return;
          }
        });
      }

      // Apply live Blender X/Y/Z axis stretch scale and sync 3D gizmo + orientation sphere
      if (evalSceneRef.current.is3d) {
        const [sx, sy, sz] = axisStretchToWorldScale(
          axisScaleRef.current,
          'z-up',
        );
        worldScaleGroup.scale.set(sx, sy, sz);
        const showScaleGizmo = gizmoModeRef.current === 'stretch';
        scaleGizmoGroup.visible = showScaleGizmo;
        if (showScaleGizmo) {
          scaleGizmoGroup.position.set(0, 0, 0);
          scaleGizmoGroup.scale.setScalar(Math.max(0.12, camDist * 0.145));
        }
        gizmoSyncRef.current?.(camera.quaternion);
      } else {
        worldScaleGroup.scale.set(1, 1, 1);
        scaleGizmoGroup.visible = false;
      }

      renderer.render(threeScene, camera);

      // 60fps direct-DOM screen-space HUD projection (Float64 exact in 2D, perspective in 3D)
      if (vw > 0 && vh > 0) {
        const zoomRevealDist = Math.max(
          5.5,
          evalSceneRef.current.recommendedExtent * 1.15,
        );
        const isZoomedIn = camDist <= zoomRevealDist;
        const curIs3d = evalSceneRef.current.is3d;
        const c2 = cam2dRef.current;

        const projectAnchor = (wp: THREE.Vector3) => {
          if (in2dFloat) {
            projScratch.x = vw * 0.5 + ((wp.x - c2.cx) / c2.halfH) * (vh * 0.5);
            projScratch.y = vh * 0.5 - ((wp.y - c2.cy) / c2.halfH) * (vh * 0.5);
            projScratch.visible =
              Number.isFinite(projScratch.x) && Number.isFinite(projScratch.y);
          } else {
            scaledAnchorScratch.copy(wp).multiply(worldScaleGroup.scale);
            projectToScreen(scaledAnchorScratch, camera, vw, vh, projScratch);
          }
        };

        const tickLayer = hudTicksRef.current;
        if (tickLayer) {
          labelPositions.length = 0;
          const children = tickLayer.children;
          const list = ticksRef.current;
          for (let i = 0; i < list.length && i < children.length; i += 1) {
            const el = children[i] as HTMLElement;
            const tick = list[i]!;
            projectAnchor(tick.worldPos);
            if (!projScratch.visible) {
              el.style.opacity = '0';
              continue;
            }
            if (!curIs3d && tick.axisRole === 'x') {
              if (projScratch.x < 24 || projScratch.x > vw - 22) {
                el.style.opacity = '0';
                continue;
              }
              const clampedY = Math.max(
                22,
                Math.min(vh - 18, projScratch.y + 13),
              );
              el.style.opacity = '0.86';
              el.style.transform = `translate3d(${projScratch.x.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(-50%, -50%)`;
            } else if (!curIs3d && tick.axisRole === 'y') {
              if (projScratch.y < 20 || projScratch.y > vh - 20) {
                el.style.opacity = '0';
                continue;
              }
              const clampedX = Math.max(
                48,
                Math.min(vw - 14, projScratch.x - 8),
              );
              el.style.opacity = '0.86';
              el.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${projScratch.y.toFixed(1)}px, 0) translate(-100%, -50%)`;
            } else if (!curIs3d && tick.axisRole === 'origin') {
              const inBounds =
                projScratch.x > 18 &&
                projScratch.x < vw - 14 &&
                projScratch.y > 16 &&
                projScratch.y < vh - 22;
              if (!inBounds) {
                el.style.opacity = '0';
              } else {
                el.style.opacity = '0.86';
                el.style.transform = `translate3d(${(projScratch.x - 8).toFixed(1)}px, ${(projScratch.y + 13).toFixed(1)}px, 0) translate(-100%, -50%)`;
              }
            } else {
              const inBounds =
                projScratch.x > 16 &&
                projScratch.x < vw - 16 &&
                projScratch.y > 16 &&
                projScratch.y < vh - 16;
              const x = projScratch.x + (tick.axisRole === 'y' ? -10 : 0);
              const y = projScratch.y + (tick.axisRole === 'x' ? 12 : 0);
              let visible = inBounds;
              if (visible && curIs3d) {
                // Off-axis tick labels can collapse onto one point in a front or top view.
                for (let k = 0; k < labelPositions.length; k += 2) {
                  if (
                    Math.abs(labelPositions[k] - x) < 30 &&
                    Math.abs(labelPositions[k + 1] - y) < 16
                  ) {
                    visible = false;
                    break;
                  }
                }
                if (visible) labelPositions.push(x, y);
              }
              if (!visible) {
                el.style.opacity = '0';
              } else {
                el.style.opacity = tick.kind === 'axis' ? '0.96' : '0.84';
                el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
              }
            }
          }
        }

        const vLayer = hudVerticesRef.current;
        if (vLayer) {
          const children = vLayer.children;
          const list = verticesRef.current;
          const pinned = pinnedRef.current;
          const hovered = hoveredRef.current;
          for (let i = 0; i < list.length && i < children.length; i += 1) {
            const el = children[i] as HTMLElement;
            const anchor = list[i]!;
            const shouldShow =
              anchor.id === pinned ||
              anchor.id === hovered ||
              (isZoomedIn && anchor.alwaysShowWhenZoomed);
            if (!shouldShow) {
              el.style.opacity = '0';
              el.style.pointerEvents = 'none';
              continue;
            }
            projectAnchor(anchor.worldPos);
            if (!projScratch.visible) {
              el.style.opacity = '0';
              el.style.pointerEvents = 'none';
            } else {
              el.style.opacity = '1';
              el.style.pointerEvents = anchor.id === pinned ? 'auto' : 'none';
              el.style.transform = `translate3d(${projScratch.x.toFixed(1)}px, ${projScratch.y.toFixed(1)}px, 0)`;
            }
          }
        }
      }
      return in2dFloat
        ? cam2dRef.current.animating
        : Boolean(desiredCamPosRef.current || desiredCamTargetRef.current);
    };
    // Hover state changes already invalidate through React. A passive pointer
    // crossing a stationary surface does not require another full GPU pass.
    const loop = bindViewport(host, animate, { invalidateOnHover: false });
    invalidateRef.current = loop.invalidate;
    controls.addEventListener('change', loop.invalidate);
    const ro = new ResizeObserver(() => {
      const rw = Math.max(1, host.clientWidth);
      const rh = Math.max(1, host.clientHeight);
      const curDpr = renderer.getPixelRatio();
      // ResizeObserver also fires on mount. Resizing an unchanged canvas clears
      // its drawing buffer and would force a redundant grid upload.
      if (
        rw * curDpr === resolutionRef.current.x &&
        rh * curDpr === resolutionRef.current.y
      )
        return;
      loop.invalidate();
      camera.aspect = rw / rh;
      if (framingRef.current && fitPresetRef.current) {
        const pose = fitSurface(
          framingRef.current,
          axisScaleRef.current,
          camera,
          fitPresetRef.current,
        );
        desiredCamPosRef.current = pose.position;
        desiredCamTargetRef.current = pose.target;
      }
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh);
      resolutionRef.current.set(rw * curDpr, rh * curDpr);
      const syncUniformRes = (grp: THREE.Object3D) => {
        grp.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (
            mesh.userData.isHairline &&
            mesh.material instanceof THREE.ShaderMaterial
          ) {
            mesh.material.uniforms.uResolution.value.copy(
              resolutionRef.current,
            );
          }
        });
      };
      syncUniformRes(gridGroup);
      syncUniformRes(dynamicCurvesGroup);
      syncUniformRes(contentGroup);
      lastGridKeyRef.current = '';
      lastCurveSampleRef.current = null;
    });
    ro.observe(host);

    return () => {
      controls.removeEventListener('change', loop.invalidate);
      invalidateRef.current = null;
      loop.dispose();
      ro.disconnect();
      controls.removeEventListener('start', handleControlStart);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      disposeObject3D(gridGroup);
      disposeObject3D(dynamicCurvesGroup);
      disposeObject3D(contentGroup);
      surfaces.dispose();
      surfaceLayerRef.current = null;
      lastIs3dRef.current = null;
      previousFramingRef.current = null;
      lastGridKeyRef.current = '';
      disposeObject3D(scaleGizmoGroup);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      worldScaleGroupRef.current = null;
      gridGroupRef.current = null;
      dynamicCurvesGroupRef.current = null;
      contentGroupRef.current = null;
      scaleGizmoHitsRef.current = [];
    };
  }, [released]);

  // Fast-path uniform update for Bend & ClipPlane (ZERO geometry rebuild!)
  useEffect(() => {
    const groups = [
      gridGroupRef.current,
      dynamicCurvesGroupRef.current,
      contentGroupRef.current,
      surfaceLayerRef.current,
    ];
    const mode = coordSpaceToMode(view.space);
    const clipEnabled = view.clipPlane.enabled ? 1.0 : 0.0;
    const clipAxis = clipAxisIndex(view.clipPlane.axis);
    const clipVal = view.clipPlane.value;
    for (const grp of groups) {
      if (!grp) continue;
      grp.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.material instanceof THREE.ShaderMaterial) {
          const u = mesh.material.uniforms;
          if (u.uCoordBend) u.uCoordBend.value = view.bend;
          if (
            u.uCoordMode &&
            (mesh.userData.bendPolar ||
              mesh.userData.isBentSurface ||
              mesh.userData.isHairline)
          ) {
            if (mesh.userData.bendPolar) {
              u.uCoordMode.value = 1;
            } else if (mode !== 1 || u.uPolarDomain?.value > 0.5) {
              u.uCoordMode.value = mode;
            }
          }
          if (u.uClipEnabled) u.uClipEnabled.value = clipEnabled;
          if (u.uClipAxis) u.uClipAxis.value = clipAxis;
          if (u.uClipValue) u.uClipValue.value = clipVal;
        }
      });
    }
  }, [
    released,
    view.bend,
    view.space,
    view.clipPlane.enabled,
    view.clipPlane.axis,
    view.clipPlane.value,
  ]);

  // Keep 2D left-drag panning natural like GeoGebra, while 3D rotates on left-drag
  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    if (is3d) {
      controls.enableRotate = true;
      controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    } else {
      controls.enableRotate = false;
      controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
    }
  }, [is3d]);

  // Rebuild static/3D scene graph objects and invalidate dynamic grid/curves when inputs change
  const gridSignature = useMemo(
    () =>
      `${view.space}:${view.tickUnit}:${view.showGrid}:${view.showAxes}:${is3d}:${Math.round(extent)}:${dark}`,
    [
      view.space,
      view.tickUnit,
      view.showGrid,
      view.showAxes,
      is3d,
      extent,
      dark,
    ],
  );

  useEffect(() => {
    const contentGroup = contentGroupRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!contentGroup || !camera || !controls) return;

    disposeObject3D(contentGroup);
    contentGroup.clear();
    surfaceLayerRef.current?.sync(evaluatedScene.items, viewRef.current, dark);

    const nextVertices: HudVertexAnchor[] = [];
    const nextPickTargets: THREE.Object3D[] = [];
    const nextDragTargets: THREE.Object3D[] = [];
    // Dynamic viewport-adaptive resampling runs in BOTH 2D & 3D Cartesian modes!
    const useDynamicCurves =
      viewRef.current.space === 'cartesian-2d' ||
      viewRef.current.space === 'cartesian-3d';

    // All evaluated MathSceneObjects (Cartesian explicit/implicit curves are resampled dynamically!)
    for (const item of evaluatedScene.items) {
      if (item.surface) continue;
      contentGroup.add(
        buildEvaluatedObjectGroup(
          item,
          viewRef.current,
          is3d,
          extent,
          dark,
          resolutionRef.current,
          nextPickTargets,
          nextDragTargets,
          nextVertices,
          useDynamicCurves,
        ),
      );
    }

    // Multi-curve pairwise intersection markers (2D — strict constant screen-pixel ring!)
    if (!is3d && evaluatedScene.intersections.length > 0) {
      evaluatedScene.intersections.forEach((ix, idx) => {
        const wp = mathToWorld(ix.x, ix.y, 0, false);
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.52, 1.0, 18),
          new THREE.MeshBasicMaterial({
            color: 0xf59e0b,
            side: THREE.DoubleSide,
            depthTest: false,
          }),
        );
        ring.position.copy(wp);
        ring.scale.setScalar(Math.max(0.025, extent * 0.007));
        ring.renderOrder = 6;
        ring.userData.screenScaleDot = {
          posWorld: wp.clone(),
          targetPx: 4.2,
        } satisfies ScreenScaleDotMeta;
        contentGroup.add(ring);
        const anchorId = `ix-${idx}`;
        nextVertices.push({
          id: anchorId,
          symbol: '交点',
          coordsText: `(${fmtCoord(ix.x)}, ${fmtCoord(ix.y)})`,
          worldPos: wp,
          accentCss: '#f59e0b',
          alwaysShowWhenZoomed: false,
        });
        const hit = new THREE.Mesh(
          new THREE.SphereGeometry(1, 8, 8),
          new THREE.MeshBasicMaterial({ visible: false }),
        );
        hit.position.copy(wp);
        hit.scale.setScalar(Math.max(0.08, extent * 0.02));
        hit.userData.vertexAnchorId = anchorId;
        hit.userData.screenScaleDot = {
          posWorld: wp.clone(),
          targetPx: 13.0,
        } satisfies ScreenScaleDotMeta;
        contentGroup.add(hit);
        nextPickTargets.push(hit);
      });
    }

    pickTargetsRef.current = nextPickTargets;
    dragTargetsRef.current = nextDragTargets;
    setVertices((prev) =>
      !prev.length && !nextVertices.length ? prev : nextVertices,
    );

    lastCurveSampleRef.current = null;

    const previous = previousFramingRef.current;
    const surfaceChanged = previous?.key !== framing?.key;
    previousFramingRef.current = framing;
    const modeChanged = lastIs3dRef.current !== is3d;
    lastIs3dRef.current = is3d;
    if (cameraKeyframe) return;
    // Keep parameter playback on the same scale. Only back out if a taller
    // surface outgrows the fitted view. Never override a manual pan or zoom.
    if (
      !surfaceChanged &&
      framing &&
      previous &&
      fitPresetRef.current &&
      !framing.bounds.equals(previous.bounds)
    ) {
      const pose = fitSurface(
        framing,
        axisScaleRef.current,
        camera,
        fitPresetRef.current,
      );
      const distance = camera.position.distanceTo(controls.target);
      if (
        pose.position.distanceTo(pose.target) +
          controls.target.distanceTo(pose.target) >
        distance * 1.06
      ) {
        camera.position.copy(pose.position);
        controls.target.copy(pose.target);
        desiredCamPosRef.current = null;
        desiredCamTargetRef.current = null;
        controls.update();
      }
    }
    if (surfaceChanged || modeChanged) {
      const orientation = previous ? fitPresetRef.current : 'iso';
      fitPresetRef.current = null;
      if (surfaceChanged) {
        const scale = {
          ...DEFAULT_AXIS_STRETCH,
          z: framing?.zScale ?? 1,
        };
        setAxisScale(scale);
        axisScaleRef.current = scale;
        if (framing) {
          const pose = fitSurface(framing, scale, camera, orientation ?? 'iso');
          if (!orientation) {
            // Keep a hand-rotated viewing direction while scrubbing the radius.
            const distance = pose.position.distanceTo(pose.target);
            pose.position
              .subVectors(camera.position, controls.target)
              .setLength(distance)
              .add(pose.target);
          }
          fitPresetRef.current = orientation;
          setActiveCamPreset(orientation);
          desiredCamPosRef.current = null;
          desiredCamTargetRef.current = null;
          camera.position.copy(pose.position);
          controls.target.copy(pose.target);
          controls.update();
          invalidateRef.current?.();
          return;
        }
      }
      if (is3d) {
        controls.enableRotate = true;
        controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
        invalidateRef.current?.();
        desiredCamPosRef.current = new THREE.Vector3(
          extent * 1.25,
          extent * 0.95,
          extent * 1.35,
        );
        desiredCamTargetRef.current = new THREE.Vector3(0, 0, 0);
      } else {
        controls.enableRotate = false;
        controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
        const c2 = cam2dRef.current;
        c2.cx = 0;
        c2.cy = 0;
        c2.halfH = Math.max(1, extent * 0.85);
        c2.animating = false;
        invalidateRef.current?.();
        desiredCamPosRef.current = new THREE.Vector3(0, 0, extent * 2.15);
        desiredCamTargetRef.current = new THREE.Vector3(0, 0, 0);
      }
    }
  }, [
    evaluatedScene,
    gridSignature,
    is3d,
    extent,
    dark,
    released,
    framing,
    cameraKeyframe,
  ]);

  const zoomViewportBy = (factor: number) => {
    if (!is3d && view.space === 'cartesian-2d') {
      const c2 = cam2dRef.current;
      const baseHalfH = c2.animating ? c2.targetHalfH : c2.halfH;
      c2.targetCx = c2.cx;
      c2.targetCy = c2.cy;
      c2.targetHalfH = Math.max(
        FLOAT64_MIN_HALF_H,
        Math.min(FLOAT64_MAX_HALF_H, baseHalfH * factor),
      );
      c2.animating = true;
      invalidateRef.current?.();
      return;
    }
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    fitPresetRef.current = null;
    const offset = camera.position.clone().sub(controls.target);
    const curDist = offset.length();
    if (curDist <= 1e-8) return;
    const nextDist = Math.max(0.0005, Math.min(500000, curDist * factor));
    offset.multiplyScalar(nextDist / curDist);
    desiredCamTargetRef.current = controls.target.clone();
    invalidateRef.current?.();
    desiredCamPosRef.current = controls.target.clone().add(offset);
  };

  const setCameraPreset = (
    preset: SurfacePreset | 'reset',
    stretch?: AxisStretchScale,
  ) => {
    const camera = cameraRef.current;
    if (framing && camera) {
      const orientation = preset === 'reset' ? 'iso' : preset;
      const scale =
        stretch ??
        (preset === 'reset'
          ? { ...DEFAULT_AXIS_STRETCH, z: framing.zScale }
          : axisScale);
      setAxisScale(scale);
      axisScaleRef.current = scale;
      fitPresetRef.current = orientation;
      setActiveCamPreset(orientation);
      const pose = fitSurface(framing, scale, camera, orientation);
      desiredCamPosRef.current = pose.position;
      desiredCamTargetRef.current = pose.target;
      invalidateRef.current?.();
      return;
    }
    if (!is3d && view.space === 'cartesian-2d') {
      const c2 = cam2dRef.current;
      c2.targetCx = 0;
      c2.targetCy = 0;
      c2.targetHalfH = Math.max(1, extent * 0.85);
      c2.animating = true;
      invalidateRef.current?.();
      setActiveCamPreset('front');
      return;
    }
    const controls = controlsRef.current;
    if (!controls) return;
    desiredCamTargetRef.current = new THREE.Vector3(0, 0, 0);
    if (preset === 'reset') {
      setActiveCamPreset(is3d ? 'iso' : 'front');
      setAxisScale(DEFAULT_AXIS_STRETCH);
    } else {
      setActiveCamPreset(preset);
    }
    if (!is3d || preset === 'front') {
      invalidateRef.current?.();
      desiredCamPosRef.current = new THREE.Vector3(0, 0, extent * 2.15);
    } else if (preset === 'top') {
      invalidateRef.current?.();
      desiredCamPosRef.current = new THREE.Vector3(0.01, extent * 2.1, 0.01);
    } else {
      invalidateRef.current?.();
      desiredCamPosRef.current = new THREE.Vector3(
        extent * 1.25,
        extent * 0.95,
        extent * 1.35,
      );
    }
  };

  const handleGizmoOrbitDelta = (deltaX: number, deltaY: number) => {
    fitPresetRef.current = null;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls || !is3d) return;
    desiredCamPosRef.current = null;
    desiredCamTargetRef.current = null;
    setActiveCamPreset(null);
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
    fitPresetRef.current = null;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls || !is3d) return;
    setActiveCamPreset(null);
    desiredCamTargetRef.current = controls.target.clone();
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
      <div className="math-viewport-error">
        <strong>渲染视口初始化失败</strong>
        <p>{webglError}</p>
      </div>
    );
  }

  return (
    <div className="math-three-viewport">
      <div ref={hostRef} className="math-three-canvas-host" />

      {/* Screen-space HUD Layer (Crisp MathBox Ticks + Click/Zoom-LOD Vertex Callouts) */}
      <div className="math-three-hud-layer" aria-hidden="true">
        <div
          ref={hudTicksRef}
          className={
            framing ? 'math-three-hud-ticks is-surface' : 'math-three-hud-ticks'
          }
        >
          {ticks.map((t) => (
            <span
              key={t.id}
              className={`math-three-hud-tick${t.kind === 'axis' ? ' is-axis' : ''}`}
            >
              {t.label}
            </span>
          ))}
        </div>
        <div ref={hudVerticesRef} className="math-three-hud-vertices">
          {vertices.map((v) => {
            const isPinned = pinnedVertexId === v.id;
            return (
              <div
                key={v.id}
                className={`math-three-hud-callout${isPinned ? ' is-pinned' : ''}`}
              >
                <span
                  className="math-three-hud-pin-dot"
                  style={{ backgroundColor: v.accentCss }}
                />
                <span className="math-three-hud-pin-sym">{v.symbol}</span>
                <span className="math-three-hud-pin-coords">
                  {v.coordsText}
                </span>
                {v.detailText && (
                  <span className="math-three-hud-pin-detail">
                    {v.detailText}
                  </span>
                )}
                {isPinned && (
                  <button
                    type="button"
                    className="math-three-hud-close"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPinnedVertexId(null);
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Live Mathematical Probe Readout Reticle */}
        {probeHit && probeScreen && (
          <div
            className="math-probe-callout"
            style={{
              transform: `translate3d(${probeScreen.x.toFixed(1)}px, ${probeScreen.y.toFixed(1)}px, 0)`,
            }}
          >
            <span
              className="math-probe-reticle"
              style={{ borderColor: probeHit.color }}
            />
            <div className="math-probe-card">
              <strong style={{ color: probeHit.color }}>
                {probeHit.label}
              </strong>
              {probeHit.sublabel && <span>{probeHit.sublabel}</span>}
            </div>
          </div>
        )}
      </div>

      {/* Top Overlay: Camera Presets + Custom Toolbar Slot */}
      <StageTools>
        <ToolBank label="视角" kind="camera">
          <div className="math-vp-group" role="group" aria-label="视角预设">
            {is3d && (
              <>
                <button
                  type="button"
                  className={`math-vp-btn${activeCamPreset === 'iso' ? ' is-active' : ''}`}
                  title="等轴测三维视角"
                  onClick={() => setCameraPreset('iso')}
                >
                  等轴
                </button>
                <button
                  type="button"
                  className={`math-vp-btn${activeCamPreset === 'top' ? ' is-active' : ''}`}
                  title="正上方俯视视角"
                  onClick={() => setCameraPreset('top')}
                >
                  俯视
                </button>
              </>
            )}
            <button
              type="button"
              className={`math-vp-btn${activeCamPreset === 'front' ? ' is-active' : ''}`}
              title="正视平面视角"
              onClick={() => setCameraPreset('front')}
            >
              正视
            </button>
            <button
              type="button"
              className="math-vp-btn"
              title="重置相机位置与缩放"
              onClick={() => setCameraPreset('reset')}
            >
              复位
            </button>
            {framing && (framing.zScale < 1 || axisScale.z !== 1) && (
              <button
                type="button"
                className="math-vp-btn"
                title={
                  axisScale.z === 1
                    ? '均衡曲面高度，保留原始数值'
                    : '恢复三轴等比例显示'
                }
                onClick={() =>
                  setCameraPreset(activeCamPreset ?? 'iso', {
                    ...DEFAULT_AXIS_STRETCH,
                    z: axisScale.z === 1 ? framing.zScale : 1,
                  })
                }
              >
                Z ×{axisScale.z}
              </button>
            )}
          </div>
        </ToolBank>
        {toolbarSlot}
      </StageTools>

      {/* Blender-Style 3D Orientation Sphere & X/Y/Z Axis Stretch Gizmo */}
      {is3d && (
        <BlenderViewportGizmo
          dark={dark}
          convention="z-up"
          mode={gizmoMode}
          onChangeMode={setGizmoMode}
          axisScale={axisScale}
          onChangeAxisScale={setAxisScale}
          onResetAxisScale={() =>
            framing
              ? setCameraPreset(activeCamPreset ?? 'iso', DEFAULT_AXIS_STRETCH)
              : setAxisScale(DEFAULT_AXIS_STRETCH)
          }
          onOrbitDelta={handleGizmoOrbitDelta}
          onSnapAxis={handleGizmoSnapAxis}
          syncRef={gizmoSyncRef}
        />
      )}

      {/* GeoGebra-style Floating Bottom-Right Zoom & Reset Controls */}
      <div
        className="math-geo-zoom-stack"
        role="group"
        aria-label="画布缩放控制"
      >
        <button
          type="button"
          className="math-geo-zoom-btn"
          title="回归默认视图"
          aria-label="回归默认视图"
          onClick={() => setCameraPreset('reset')}
        >
          <svg
            viewBox="0 0 18 18"
            width={14}
            height={14}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 8.5 9 3.5l6 5" />
            <path d="M5 7.5V14h8V7.5" />
          </svg>
        </button>
        <button
          type="button"
          className="math-geo-zoom-btn"
          title="放大视角（自动切换更细刻度与高密采样）"
          aria-label="放大"
          onClick={() => zoomViewportBy(0.62)}
        >
          +
        </button>
        <button
          type="button"
          className="math-geo-zoom-btn"
          title="缩小视角（自动切换更大刻度）"
          aria-label="缩小"
          onClick={() => zoomViewportBy(1.6)}
        >
          −
        </button>
      </div>

      {/* Active Interaction Hint + Live Adaptive Grid Scale Badge */}
      <div className="math-three-hint">
        {framing?.single && framing.bounds.min.y < framing.bounds.max.y && (
          <span className="math-surface-legend" title="曲面原始高度范围">
            Z {Number(framing.bounds.min.y.toPrecision(5))}
            <span aria-hidden="true" />
            {Number(framing.bounds.max.y.toPrecision(5))}
          </span>
        )}
        <span
          className="math-scale-pill"
          title="当前坐标系主刻度与 5 等分细刻度"
        >
          主格 {scaleReadout.major} · 细格 {scaleReadout.minor}
        </span>
        <span>
          {activeDragLabel
            ? `正在拖拽「${activeDragLabel}」· 按住 Shift 吸附 0.5 网格`
            : toolMode === 'drag'
              ? '拖拽模式：直接拖曳向量末端、基向量或控制点'
              : toolMode === 'probe'
                ? '探针模式：悬停曲线实时读出坐标、切线斜率与零点'
                : is3d
                  ? '左键旋转 · 右键平移 · 滚轮缩放'
                  : '左/右键拖拽平移 · 滚轮缩放自动切换刻度与采样'}
        </span>
      </div>
    </div>
  );
}
