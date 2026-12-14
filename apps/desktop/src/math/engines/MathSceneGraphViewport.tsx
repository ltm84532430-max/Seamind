import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Theme } from '../../app/app-storage';
import { matMulVec3 } from '../solvers/math-solvers';
import {
  evaluateSceneProbe,
  type EvaluatedMathScene,
  type EvaluatedSceneObject,
  type MathProbeHit,
} from '../scene-graph/math-scene-evaluator';
import { generateFormattedAxisTicks } from '../scene-graph/math-ticks';
import type {
  MathCoordinateView,
  MathViewportToolMode,
} from '../scene-graph/math-scene-types';
import {
  buildHairlineRibbonGeometry,
  buildHairlineSegmentsGeometry,
  coordSpaceToMode,
  createBentSurfaceShaderMaterial,
  createMathAdaptiveArrow,
  createMathHairlineMaterial,
} from './mathbox-glsl-primitives';
import {
  projectToScreen,
  type HudAxisTick,
  type HudVertexAnchor,
} from './three-hud-labels';

export interface SceneDragHandleUpdate {
  objectId: string;
  role: 'vector-tip' | 'point' | 'matrix-col0' | 'matrix-col1';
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
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => m.dispose());
      } else {
        mesh.material.dispose();
      }
    }
  });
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

function fmtCoord(v: number): string {
  const r = Math.round(v * 100) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

function buildCoordinateGridGroup(
  view: MathCoordinateView,
  is3d: boolean,
  extent: number,
  dark: boolean,
  resolution: THREE.Vector2,
  ticksOut: HudAxisTick[],
): THREE.Group {
  const group = new THREE.Group();
  const gridColor = dark ? '#334155' : '#cbd5e1';
  const axisColor = dark ? '#64748b' : '#94a3b8';

  const xMin = Math.min(-extent, view.range[0][0]);
  const xMax = Math.max(extent, view.range[0][1]);
  const yMin = Math.min(-extent, view.range[1][0]);
  const yMax = Math.max(extent, view.range[1][1]);

  const xTicks = generateFormattedAxisTicks({
    min: xMin,
    max: xMax,
    tickUnit: view.tickUnit,
    targetCount: 10,
    includeZero: false,
  });
  const yTicks = generateFormattedAxisTicks({
    min: yMin,
    max: yMax,
    tickUnit:
      view.tickUnit === 'pi' && view.space !== 'polar'
        ? 'decimal'
        : view.tickUnit,
    targetCount: 10,
    includeZero: false,
  });

  if (view.showGrid) {
    if (view.space === 'polar') {
      // Polar-bendable grid: curves in (theta, r) space so Bend 0->1 smoothly bends the whole grid!
      const thetaMin = -Math.PI;
      const thetaMax = Math.PI;
      const maxR = Math.max(3, Math.ceil(extent * 0.85));
      const rStep = maxR <= 5 ? 1 : maxR <= 12 ? 2 : 4;

      // Concentric circles (horizontal lines at bend=0, circles at bend=1)
      const segs = 72;
      for (let r = rStep; r <= maxR; r += rStep) {
        const pts = new Float32Array((segs + 1) * 3);
        for (let i = 0; i <= segs; i += 1) {
          const th = thetaMin + ((thetaMax - thetaMin) * i) / segs;
          pts[i * 3] = th;
          pts[i * 3 + 1] = r;
          pts[i * 3 + 2] = -0.02;
        }
        const geo = buildHairlineRibbonGeometry(pts);
        const mat = createMathHairlineMaterial({
          color: gridColor,
          lineWidth: 1.0,
          opacity: dark ? 0.42 : 0.65,
          coordSpace: 'polar',
          coordBend: view.bend,
          is3dView: is3d,
          polarDomain: true,
          resolution,
          proximity: 1e6,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.userData.isHairline = true;
        mesh.userData.bendPolar = true;
        group.add(mesh);
      }

      // Angular spokes (vertical lines at bend=0, rays at bend=1)
      for (let k = -6; k <= 6; k += 1) {
        const th = (k * Math.PI) / 6;
        const pts = new Float32Array([th, 0, -0.02, th, maxR, -0.02]);
        const geo = buildHairlineRibbonGeometry(pts);
        const mat = createMathHairlineMaterial({
          color:
            k === 0 || Math.abs(k) === 3 || Math.abs(k) === 6
              ? axisColor
              : gridColor,
          lineWidth: k === 0 || Math.abs(k) === 3 ? 1.25 : 0.9,
          opacity: dark ? 0.38 : 0.55,
          coordSpace: 'polar',
          coordBend: view.bend,
          is3dView: is3d,
          polarDomain: true,
          resolution,
          proximity: 1e6,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.userData.isHairline = true;
        mesh.userData.bendPolar = true;
        group.add(mesh);
      }
    } else {
      // Standard Cartesian (or bendable Spherical / Stereographic) grid
      const segPairs: number[] = [];
      for (const tx of xTicks) {
        if (view.space === 'spherical' || view.space === 'stereographic') {
          const sub = 36;
          const pts = new Float32Array((sub + 1) * 3);
          for (let i = 0; i <= sub; i += 1) {
            const yy = yMin + ((yMax - yMin) * i) / sub;
            pts[i * 3] = tx.value;
            pts[i * 3 + 1] = yy;
            pts[i * 3 + 2] = -0.02;
          }
          const mesh = new THREE.Mesh(
            buildHairlineRibbonGeometry(pts),
            createMathHairlineMaterial({
              color: gridColor,
              lineWidth: 1.0,
              opacity: dark ? 0.36 : 0.52,
              coordSpace: view.space,
              coordBend: view.bend,
              is3dView: is3d,
              resolution,
              proximity: 1e6,
            }),
          );
          mesh.userData.isHairline = true;
          group.add(mesh);
        } else {
          segPairs.push(tx.value, yMin, -0.02, tx.value, yMax, -0.02);
        }
      }
      for (const ty of yTicks) {
        if (view.space === 'spherical' || view.space === 'stereographic') {
          const sub = 36;
          const pts = new Float32Array((sub + 1) * 3);
          for (let i = 0; i <= sub; i += 1) {
            const xx = xMin + ((xMax - xMin) * i) / sub;
            pts[i * 3] = xx;
            pts[i * 3 + 1] = ty.value;
            pts[i * 3 + 2] = -0.02;
          }
          const mesh = new THREE.Mesh(
            buildHairlineRibbonGeometry(pts),
            createMathHairlineMaterial({
              color: gridColor,
              lineWidth: 1.0,
              opacity: dark ? 0.36 : 0.52,
              coordSpace: view.space,
              coordBend: view.bend,
              is3dView: is3d,
              resolution,
              proximity: 1e6,
            }),
          );
          mesh.userData.isHairline = true;
          group.add(mesh);
        } else {
          segPairs.push(xMin, ty.value, -0.02, xMax, ty.value, -0.02);
        }
      }
      if (segPairs.length > 0) {
        const mesh = new THREE.Mesh(
          buildHairlineSegmentsGeometry(new Float32Array(segPairs)),
          createMathHairlineMaterial({
            color: gridColor,
            lineWidth: 1.0,
            opacity: dark ? 0.38 : 0.58,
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
    }
  }

  if (view.showAxes) {
    const axisSegs: number[] = [
      xMin,
      0,
      -0.01,
      xMax,
      0,
      -0.01,
      0,
      yMin,
      -0.01,
      0,
      yMax,
      -0.01,
    ];
    if (is3d) {
      const zMin = Math.min(-extent * 0.7, view.range[2][0]);
      const zMax = Math.max(extent * 0.7, view.range[2][1]);
      axisSegs.push(0, 0, zMin, 0, 0, zMax);
    }
    const axisMesh = new THREE.Mesh(
      buildHairlineSegmentsGeometry(new Float32Array(axisSegs)),
      createMathHairlineMaterial({
        color: axisColor,
        lineWidth: 1.4,
        opacity: dark ? 0.78 : 0.88,
        coordSpace: 'cartesian-2d',
        coordBend: 0,
        is3dView: is3d,
        resolution,
        proximity: 1e6,
      }),
    );
    axisMesh.userData.isHairline = true;
    group.add(axisMesh);

    // Emit formatted ticks (MathBox ticks.js — decimal / π / log)
    const tickOffset = Math.max(0.22, extent * 0.045);
    for (const tx of xTicks) {
      if (Math.abs(tx.value) > extent * 1.02) continue;
      ticksOut.push({
        id: `tx-${tx.label}`,
        label: tx.label,
        kind: 'tick',
        worldPos: mathToWorld(tx.value, -tickOffset, 0, is3d),
      });
    }
    for (const ty of yTicks) {
      if (Math.abs(ty.value) > extent * 1.02) continue;
      ticksOut.push({
        id: `ty-${ty.label}`,
        label: ty.label,
        kind: 'tick',
        worldPos: mathToWorld(-tickOffset * 1.15, ty.value, 0, is3d),
      });
    }
    ticksOut.push({
      id: 'ax-x',
      label: view.space === 'polar' && view.bend < 0.35 ? 'θ' : 'X',
      kind: 'axis',
      worldPos: mathToWorld(xMax + tickOffset * 0.4, 0, 0, is3d),
    });
    ticksOut.push({
      id: 'ax-y',
      label: view.space === 'polar' && view.bend < 0.35 ? 'r' : 'Y',
      kind: 'axis',
      worldPos: mathToWorld(0, yMax + tickOffset * 0.4, 0, is3d),
    });
    if (is3d) {
      ticksOut.push({
        id: 'ax-z',
        label: 'Z',
        kind: 'axis',
        worldPos: mathToWorld(
          0,
          0,
          Math.max(extent * 0.7, view.range[2][1]) + tickOffset * 0.4,
          true,
        ),
      });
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
): THREE.Group {
  const group = new THREE.Group();
  const obj = item.object;
  if (!obj.visible || !item.ok) return group;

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
  if (item.strips && item.strips.length > 0) {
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

    // ODE leading head particle dot
    if (item.odeMeta) {
      const [ex, ey, ez] = item.odeMeta.endPoint;
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(Math.max(0.035, extent * 0.008), 12, 12),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(obj.color) }),
      );
      head.position.copy(mathToWorld(ex, ey, ez, is3d));
      group.add(head);
    }
  }

  // 2. Implicit Marching Squares segments
  if (item.segments && item.segments.length >= 6) {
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
  if (item.derivativeStrip && item.derivativeStrip.points.length >= 6) {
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

  // 5. Key points (roots / local extrema)
  if (item.keyPoints.length > 0 && !is3d) {
    const dotR = Math.max(0.032, extent * 0.009);
    for (let idx = 0; idx < item.keyPoints.length; idx += 1) {
      const kp = item.keyPoints[idx]!;
      const wp = mathToWorld(kp.x, kp.y, 0.03, false);
      const dot = new THREE.Mesh(
        new THREE.CircleGeometry(dotR, 14),
        new THREE.MeshBasicMaterial({
          color: kp.kind === 'root' ? 0x10b981 : 0xf59e0b,
          side: THREE.DoubleSide,
        }),
      );
      dot.position.copy(wp);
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
        new THREE.SphereGeometry(Math.max(dotR * 3.5, extent * 0.03), 8, 8),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.position.copy(wp);
      hit.userData.vertexAnchorId = anchorId;
      group.add(hit);
      pickTargetsOut.push(hit);
    }
  }

  // 6. 3D Surface mesh with MathBox bend + fwidth contours + clipping
  if (item.surface) {
    const { nx, ny, positions, rawZ, zMin, zMax } = item.surface;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aRawZ', new THREE.BufferAttribute(rawZ, 1));
    const indices: number[] = [];
    for (let r = 0; r < ny - 1; r += 1) {
      for (let c = 0; c < nx - 1; c += 1) {
        const a = r * nx + c;
        const b = a + 1;
        const d = (r + 1) * nx + c;
        const e = d + 1;
        indices.push(a, b, e, a, e, d);
      }
    }
    geo.setIndex(indices);
    const mat = createBentSurfaceShaderMaterial({
      zMin,
      zMax,
      dark,
      showContours: obj.style.showContours !== false,
      opacity: obj.style.opacity,
      wireframe: Boolean(obj.style.wireframe),
      coordSpace: view.space,
      coordBend: view.bend,
      clipEnabled: view.clipPlane.enabled,
      clipAxis,
      clipValue,
      tintHex: obj.color,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.isBentSurface = true;
    group.add(mesh);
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

    const pinR = Math.max(0.025, extent * 0.0085);
    const pin = new THREE.Mesh(
      new THREE.SphereGeometry(pinR, 12, 12),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(obj.color) }),
    );
    pin.position.copy(tipWorld);
    group.add(pin);

    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(pinR * 4.5, extent * 0.045), 8, 8),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hit.position.copy(tipWorld);
    hit.userData.vertexAnchorId = anchorId;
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
      const r = Math.max(0.04, extent * 0.011);
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(r, 14, 14),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(obj.color) }),
      );
      dot.position.copy(wp);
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
        new THREE.SphereGeometry(Math.max(r * 4.2, extent * 0.045), 8, 8),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.position.copy(wp);
      hit.userData.vertexAnchorId = anchorId;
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
      // Plane ax + by + cz = rhs
      const [a, b, c] = pp.normal;
      const nLen = Math.hypot(a, b, c);
      if (nLen > 1e-6) {
        const nVec = mathToWorld(a, b, c, true).normalize();
        const scale = pp.rhs / (nLen * nLen);
        const center = mathToWorld(a * scale, b * scale, c * scale, true);
        const planeSize = Math.max(5.5, extent * 1.45);
        const planeGeo = new THREE.PlaneGeometry(planeSize, planeSize, 1, 1);
        const planeMesh = new THREE.Mesh(
          planeGeo,
          new THREE.MeshStandardMaterial({
            color: new THREE.Color(obj.color),
            transparent: true,
            opacity: Math.min(0.45, obj.style.opacity * 0.45),
            roughness: 0.65,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        planeMesh.position.copy(center);
        planeMesh.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 0, 1),
          nVec,
        );
        group.add(planeMesh);
      }
    }
  }

  // 9. Matrix Linear Transform object (with draggable basis arrows!)
  if (item.matrixResult && obj.matrixData) {
    const md = obj.matrixData;
    const m = item.matrixResult.interpolated;
    const isMat2d = md.dimension === 2;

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
      const gridMesh = new THREE.Mesh(
        buildHairlineSegmentsGeometry(new Float32Array(segs)),
        createMathHairlineMaterial({
          color: obj.color,
          lineWidth: 1.15,
          opacity: dark ? 0.42 : 0.48,
          coordSpace: 'cartesian-2d',
          coordBend: 0,
          is3dView: is3d,
          resolution,
          proximity: 1e6,
        }),
      );
      gridMesh.userData.isHairline = true;
      group.add(gridMesh);
    }

    // Shaded unit parallelogram
    if (md.showUnitRegion && isMat2d) {
      const p0 = mathToWorld(0, 0, 0.005, is3d);
      const p1 = mathToWorld(m[0][0], m[1][0], 0.005, is3d);
      const p2 = mathToWorld(m[0][0] + m[0][1], m[1][0] + m[1][1], 0.005, is3d);
      const p3 = mathToWorld(m[0][1], m[1][1], 0.005, is3d);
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
      group.add(
        new THREE.Mesh(
          geo,
          new THREE.MeshBasicMaterial({
            color: item.matrixResult.determinant >= 0 ? 0x06b6d4 : 0xe11d48,
            transparent: true,
            opacity: 0.16,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        ),
      );
    }

    // SVD Unit Circle -> Transformed Ellipse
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
        unitPts[s * 3 + 2] = 0.01;
        const tv = matMulVec3(m, [cx, cy, 0]);
        ellPts[s * 3] = tv[0];
        ellPts[s * 3 + 1] = tv[1];
        ellPts[s * 3 + 2] = 0.015;
      }
      const uMesh = new THREE.Mesh(
        buildHairlineRibbonGeometry(unitPts),
        createMathHairlineMaterial({
          color: dark ? '#94a3b8' : '#64748b',
          lineWidth: 1.2,
          stroke: 'dashed',
          opacity: 0.6,
          is3dView: is3d,
          resolution,
          proximity: 1e6,
        }),
      );
      uMesh.userData.isHairline = true;
      const eMesh = new THREE.Mesh(
        buildHairlineRibbonGeometry(ellPts),
        createMathHairlineMaterial({
          color: '#f59e0b',
          lineWidth: 1.8,
          opacity: 0.92,
          is3dView: is3d,
          resolution,
          proximity: 1e6,
        }),
      );
      eMesh.userData.isHairline = true;
      group.add(uMesh, eMesh);
    }

    // Basis vectors î', ĵ', (k̂') + direct drag handles!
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
    group.add(
      createMathAdaptiveArrow({
        origin: [0, 0, 0],
        tip: col0,
        color: '#e11d48',
        lineWidth: 2.3,
        viewExtent: extent,
        is3dView: is3d,
        coordSpace: 'cartesian-2d',
        coordBend: 0,
        resolution,
      }),
      createMathAdaptiveArrow({
        origin: [0, 0, 0],
        tip: col1,
        color: '#10b981',
        lineWidth: 2.3,
        viewExtent: extent,
        is3dView: is3d,
        coordSpace: 'cartesian-2d',
        coordBend: 0,
        resolution,
      }),
    );

    const basisSpecs: Array<{
      role: 'matrix-col0' | 'matrix-col1';
      sym: string;
      tip: [number, number, number];
      color: string;
    }> = [
      { role: 'matrix-col0', sym: "î'", tip: col0, color: '#e11d48' },
      { role: 'matrix-col1', sym: "ĵ'", tip: col1, color: '#10b981' },
    ];
    for (const spec of basisSpecs) {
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
        new THREE.SphereGeometry(Math.max(0.12, extent * 0.042), 8, 8),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.position.copy(wp);
      hit.userData.vertexAnchorId = anchorId;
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

    if (!isMat2d) {
      const col2: [number, number, number] = [m[0][2], m[1][2], m[2][2]];
      group.add(
        createMathAdaptiveArrow({
          origin: [0, 0, 0],
          tip: col2,
          color: '#3b82f6',
          lineWidth: 2.3,
          viewExtent: extent,
          is3dView: is3d,
          coordSpace: 'cartesian-2d',
          coordBend: 0,
          resolution,
        }),
      );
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
    for (const stream of vf.streamlines) {
      if (stream.length < 2) continue;
      const flat = new Float32Array(stream.length * 3);
      for (let i = 0; i < stream.length; i += 1) {
        flat[i * 3] = stream[i]![0];
        flat[i * 3 + 1] = stream[i]![1];
        flat[i * 3 + 2] = stream[i]![2];
      }
      const smesh = new THREE.Mesh(
        buildHairlineRibbonGeometry(flat),
        createMathHairlineMaterial({
          color: '#f59e0b',
          lineWidth: 1.8,
          opacity: 0.9,
          is3dView: true,
          resolution,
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

  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const contentGroupRef = useRef<THREE.Group | null>(null);
  const resolutionRef = useRef(new THREE.Vector2(1024, 768));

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
    desiredCamPosRef.current = new THREE.Vector3(...cameraKeyframe.position);
    desiredCamTargetRef.current = new THREE.Vector3(...cameraKeyframe.target);
  }, [cameraKeyframe]);

  // Persistent WebGL2 renderer & interaction handlers
  useEffect(() => {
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
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 1000);
    camera.position.set(0, 0, 11.5);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.8;
    controls.maxDistance = 260;

    const handleControlStart = () => {
      desiredCamPosRef.current = null;
      desiredCamTargetRef.current = null;
      setActiveCamPreset(null);
    };
    controls.addEventListener('start', handleControlStart);

    const ambient = new THREE.AmbientLight(0xffffff, 0.72);
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.85);
    keyLight.position.set(8, 12, 9);
    threeScene.add(ambient, keyLight);

    const contentGroup = new THREE.Group();
    threeScene.add(contentGroup);

    rendererRef.current = renderer;
    sceneRef.current = threeScene;
    cameraRef.current = camera;
    controlsRef.current = controls;
    contentGroupRef.current = contentGroup;

    // Raycaster for Vertex Click/Hover, Direct Handle Dragging, and Math Probe
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const intersectPt = new THREE.Vector3();
    const projScratch = { x: 0, y: 0, visible: false };
    let downPt: { x: number; y: number } | null = null;
    let activeDrag: DraggableHandleMeta | null = null;

    const updateNdc = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      return rect;
    };

    const onPointerDown = (ev: PointerEvent) => {
      downPt = { x: ev.clientX, y: ev.clientY };
      if (ev.button !== 0) return;
      const rect = updateNdc(ev);
      if (!rect) return;
      raycaster.setFromCamera(pointerNdc, camera);

      // Direct Manipulation Drag Mode (also works whenever directly clicking a drag handle in drag mode)
      if (toolModeRef.current === 'drag' && dragTargetsRef.current.length > 0) {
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
        }
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      const rect = updateNdc(ev);
      if (!rect) return;
      raycaster.setFromCamera(pointerNdc, camera);

      if (activeDrag) {
        if (raycaster.ray.intersectPlane(dragPlane, intersectPt)) {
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
        const z0 = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
        if (raycaster.ray.intersectPlane(z0, intersectPt)) {
          const snapR = Math.max(0.14, camera.position.length() * 0.028);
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
      if (activeDrag) {
        activeDrag = null;
        controls.enabled = true;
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

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    let rafId = 0;
    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      if (desiredCamPosRef.current) {
        camera.position.lerp(desiredCamPosRef.current, 0.12);
        if (camera.position.distanceTo(desiredCamPosRef.current) < 0.03) {
          camera.position.copy(desiredCamPosRef.current);
          desiredCamPosRef.current = null;
        }
      }
      if (desiredCamTargetRef.current) {
        controls.target.lerp(desiredCamTargetRef.current, 0.12);
        if (controls.target.distanceTo(desiredCamTargetRef.current) < 0.02) {
          controls.target.copy(desiredCamTargetRef.current);
          desiredCamTargetRef.current = null;
        }
      }
      controls.update();
      renderer.render(threeScene, camera);

      // 60fps direct-DOM screen-space HUD projection (ticks + click/zoom-LOD vertex callouts)
      const vw = host.clientWidth;
      const vh = host.clientHeight;
      if (vw > 0 && vh > 0) {
        const camDist = camera.position.distanceTo(controls.target);
        const zoomRevealDist = Math.max(
          5.5,
          evalSceneRef.current.recommendedExtent * 1.15,
        );
        const isZoomedIn = camDist <= zoomRevealDist;

        const tickLayer = hudTicksRef.current;
        if (tickLayer) {
          const children = tickLayer.children;
          const list = ticksRef.current;
          for (let i = 0; i < list.length && i < children.length; i += 1) {
            const el = children[i] as HTMLElement;
            projectToScreen(list[i]!.worldPos, camera, vw, vh, projScratch);
            const inBounds =
              projScratch.visible &&
              projScratch.x > 16 &&
              projScratch.x < vw - 16 &&
              projScratch.y > 16 &&
              projScratch.y < vh - 16;
            if (!inBounds) {
              el.style.opacity = '0';
            } else {
              el.style.opacity = list[i]!.kind === 'axis' ? '0.92' : '0.68';
              el.style.transform = `translate3d(${projScratch.x.toFixed(1)}px, ${projScratch.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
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
            projectToScreen(anchor.worldPos, camera, vw, vh, projScratch);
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
    };
    animate();

    const ro = new ResizeObserver(() => {
      const rw = Math.max(1, host.clientWidth);
      const rh = Math.max(1, host.clientHeight);
      const curDpr = renderer.getPixelRatio();
      camera.aspect = rw / rh;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh);
      resolutionRef.current.set(rw * curDpr, rh * curDpr);
      contentGroup.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (
          mesh.userData.isHairline &&
          mesh.material instanceof THREE.ShaderMaterial
        ) {
          mesh.material.uniforms.uResolution.value.copy(resolutionRef.current);
        }
      });
    });
    ro.observe(host);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.removeEventListener('start', handleControlStart);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      disposeObject3D(contentGroup);
      renderer.dispose();
      renderer.domElement.remove();
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      contentGroupRef.current = null;
    };
  }, []);

  // Fast-path uniform update for Bend & ClipPlane (ZERO geometry rebuild!)
  useEffect(() => {
    const contentGroup = contentGroupRef.current;
    if (!contentGroup) return;
    const mode = coordSpaceToMode(view.space);
    const clipEnabled = view.clipPlane.enabled ? 1.0 : 0.0;
    const clipAxis = clipAxisIndex(view.clipPlane.axis);
    const clipVal = view.clipPlane.value;
    contentGroup.traverse((child) => {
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
  }, [
    view.bend,
    view.space,
    view.clipPlane.enabled,
    view.clipPlane.axis,
    view.clipPlane.value,
  ]);

  // Rebuild scene graph objects when evaluated data or theme/space structure changes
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

    const nextTicks: HudAxisTick[] = [];
    const nextVertices: HudVertexAnchor[] = [];
    const nextPickTargets: THREE.Object3D[] = [];
    const nextDragTargets: THREE.Object3D[] = [];

    // 1. Coordinate Grid + Smart Ticks (MathBox ticks.js)
    contentGroup.add(
      buildCoordinateGridGroup(
        viewRef.current,
        is3d,
        extent,
        dark,
        resolutionRef.current,
        nextTicks,
      ),
    );

    // 2. All evaluated MathSceneObjects
    for (const item of evaluatedScene.items) {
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
        ),
      );
    }

    // 3. Multi-curve pairwise intersection markers (2D)
    if (!is3d && evaluatedScene.intersections.length > 0) {
      const r = Math.max(0.036, extent * 0.01);
      evaluatedScene.intersections.forEach((ix, idx) => {
        const wp = mathToWorld(ix.x, ix.y, 0.04, false);
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(r * 0.55, r * 1.15, 16),
          new THREE.MeshBasicMaterial({
            color: 0xf59e0b,
            side: THREE.DoubleSide,
          }),
        );
        ring.position.copy(wp);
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
          new THREE.SphereGeometry(Math.max(r * 3.8, extent * 0.032), 8, 8),
          new THREE.MeshBasicMaterial({ visible: false }),
        );
        hit.position.copy(wp);
        hit.userData.vertexAnchorId = anchorId;
        contentGroup.add(hit);
        nextPickTargets.push(hit);
      });
    }

    pickTargetsRef.current = nextPickTargets;
    dragTargetsRef.current = nextDragTargets;
    setTicks(nextTicks);
    setVertices(nextVertices);

    // Auto-orient camera cleanly when toggling between 2D and 3D mode
    if (lastIs3dRef.current !== is3d) {
      lastIs3dRef.current = is3d;
      if (is3d) {
        controls.enableRotate = true;
        desiredCamPosRef.current = new THREE.Vector3(
          extent * 1.25,
          extent * 0.95,
          extent * 1.35,
        );
        desiredCamTargetRef.current = new THREE.Vector3(0, 0, 0);
      } else {
        controls.enableRotate = false;
        desiredCamPosRef.current = new THREE.Vector3(0, 0, extent * 2.15);
        desiredCamTargetRef.current = new THREE.Vector3(0, 0, 0);
      }
    }
  }, [evaluatedScene, gridSignature, is3d, extent, dark]);

  const setCameraPreset = (preset: 'iso' | 'top' | 'front' | 'reset') => {
    const controls = controlsRef.current;
    if (!controls) return;
    desiredCamTargetRef.current = new THREE.Vector3(0, 0, 0);
    if (preset === 'reset') {
      setActiveCamPreset(is3d ? 'iso' : 'front');
    } else {
      setActiveCamPreset(preset);
    }
    if (!is3d || preset === 'front') {
      desiredCamPosRef.current = new THREE.Vector3(0, 0, extent * 2.15);
    } else if (preset === 'top') {
      desiredCamPosRef.current = new THREE.Vector3(0.01, extent * 2.1, 0.01);
    } else {
      desiredCamPosRef.current = new THREE.Vector3(
        extent * 1.25,
        extent * 0.95,
        extent * 1.35,
      );
    }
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
        <div ref={hudTicksRef} className="math-three-hud-ticks">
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
      <div className="math-three-overlay-top math-scene-overlay-top">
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
        </div>
        {toolbarSlot}
      </div>

      {/* Active Interaction Hint */}
      <div className="math-three-hint">
        {activeDragLabel
          ? `正在拖拽「${activeDragLabel}」· 按住 Shift 吸附 0.5 网格`
          : toolMode === 'drag'
            ? '拖拽模式：直接拖曳画布中的向量末端、基向量或控制点（Shift 吸附网格）'
            : toolMode === 'probe'
              ? '探针模式：悬停曲线实时读出坐标、切线斜率，自动磁吸零点 / 极值 / 交点'
              : is3d
                ? '左键旋转 · 右键平移 · 滚轮缩放 · 点击顶点查看坐标'
                : '右键拖拽平移 · 滚轮缩放 · 点击零点/顶点查看坐标'}
      </div>
    </div>
  );
}
