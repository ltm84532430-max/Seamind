import { describe, expect, it } from 'vitest';
import * as T from 'three';
import {
  buildInstitutionalCage,
  computeCageGeometrySpec,
  formatCageTick,
  generateAxisTicks,
  resolveCageOrientation,
} from '../src/math/engines/surface-cage';
import {
  clipLineToCageXY,
  computeDiagonalClearanceDistance,
  computeSliceTelemetry,
  computeSliceWallStandoff,
  computeWallBasis,
  pickPointFromWallUvX,
  sampleToWallU,
  type EmbeddedSliceSpec,
} from '../src/math/engines/surface-embedded-slice';
import {
  createInstitutionalSurfaceMaterial,
  updateSurfaceShaderUniforms,
} from '../src/math/engines/surface-shader';
import {
  surfaceStyleGLSL,
  surfaceLegend,
} from '../src/math/engines/surface-style';
import { createBentSurfaceShaderMaterial } from '../src/math/engines/mathbox-glsl-primitives';
import type { SectionPoint } from '../src/math/solvers/surface-analysis';

describe('Institutional 3D Coordinate Cage (surface-cage)', () => {
  it('generates clean 1-2-5 major ticks and leaves breathing clearance around the 3D surface', () => {
    const bounds = new T.Box3(
      new T.Vector3(-3, -3, -5),
      new T.Vector3(3, 3, 1),
    );
    const cage = computeCageGeometrySpec(bounds, (p) => new T.Vector3(...p));
    // Cage must have explicit breathing padding beyond raw surface data bounds on all 3 axes
    expect(cage.cageMin[0]).toBeLessThan(bounds.min.x);
    expect(cage.cageMax[0]).toBeGreaterThan(bounds.max.x);
    expect(cage.cageMin[1]).toBeLessThan(bounds.min.y);
    expect(cage.cageMax[1]).toBeGreaterThan(bounds.max.y);
    expect(cage.cageMin[2]).toBeLessThan(bounds.min.z);
    expect(cage.cageMax[2]).toBeGreaterThan(bounds.max.z);

    const ticks = generateAxisTicks(-3, 3, 76);
    expect(ticks.major).toContain(0);
    expect(ticks.minor.length).toBeGreaterThan(0);
    expect(formatCageTick(-0)).toBe('0');
    expect(formatCageTick(-2.5)).toBe('-2.5');
  });

  it('keeps distinct labels for small changes on offset axes and tiny nonzero probes', () => {
    const { major, step } = generateAxisTicks(10001, 10008);
    expect(new Set(major.map((n) => formatCageTick(n, step))).size).toBe(
      major.length,
    );
    expect(formatCageTick(1.2e-12)).toBe('1.2e-12');
  });

  it('marks positive ends even when the camera flips below a constant surface', () => {
    const project = (p: [number, number, number]) => new T.Vector3(...p);
    const cage = computeCageGeometrySpec(
      new T.Box3(new T.Vector3(-5, -5, 3), new T.Vector3(5, 5, 3)),
      project,
    );
    expect(cage.plotMax.z - cage.plotMin.z).toBeGreaterThan(0.1);
    for (const s of [-1, 1]) {
      const { anchors } = buildInstitutionalCage(
        cage,
        resolveCageOrientation([s, -s, s]),
        project,
        false,
      );
      for (const axis of ['x', 'y', 'z'] as const) {
        const label = anchors.find((a) => a.id === 'axis-' + axis)!;
        expect(label.worldPos[axis]).toBeGreaterThan(cage.plotMax[axis]);
        expect(label.colorCss).toBeTruthy();
      }
    }
  });

  it('auto-flips back walls to the far sides of the bounding box across all 4 camera quadrants', () => {
    const q1 = resolveCageOrientation([3.5, -5.3, 5.2]);
    expect(q1.backX).toBe(-1);
    expect(q1.backY).toBe(1);
    expect(q1.floorZ).toBe(-1);
    expect([q1.zCornerX, q1.zCornerY]).toEqual([-1, -1]);

    const q3 = resolveCageOrientation([-3.5, 5.3, 5.2]);
    expect(q3.backX).toBe(1);
    expect(q3.backY).toBe(-1);
    expect(q3.floorZ).toBe(-1);
    expect([q3.zCornerX, q3.zCornerY]).toEqual([1, 1]);

    const under = resolveCageOrientation([3, -4, -5]);
    expect(under.floorZ).toBe(1);
  });
});

describe('Shared surface shading', () => {
  it('uses the object viewport palette, lighting and adaptive contours with analysis clipping', () => {
    const mat = createInstitutionalSurfaceMaterial(
      -5,
      5,
      { xStep: 2, yStep: 2, zStep: 2 },
      true,
      true,
    );
    expect(mat.clipping).toBe(true);
    const main = createBentSurfaceShaderMaterial();
    for (const material of [main, mat]) {
      expect(material.fragmentShader).toContain(surfaceStyleGLSL);
      expect(material.fragmentShader).toContain('color = shadeSurface(');
    }
    main.dispose();
    expect(surfaceLegend()).toMatch(
      /linear-gradient\(to right, (#[0-9a-f]{6}, ){3}#[0-9a-f]{6}\)/,
    );
    expect(surfaceLegend('#ff0000', true)).toMatch(/^#[0-9a-f]{6}$/);
    expect(mat.fragmentShader).toContain('fwidth(');
    expect(mat.fragmentShader).toContain('#include <clipping_planes_fragment>');
    expect(mat.uniforms.uIsDark.value).toBe(1);

    updateSurfaceShaderUniforms(
      mat,
      -2,
      8,
      { xStep: 1, yStep: 1, zStep: 2 },
      false,
      false,
    );
    expect(mat.uniforms.uIsDark.value).toBe(0);
    expect(mat.uniforms.uZMin.value).toBe(-2);
    expect(mat.uniforms.uZMax.value).toBe(8);
    expect((mat.uniforms.uStep.value as T.Vector3).x).toBe(1);
    mat.dispose();
  });
});

describe('Gap-Separated Pure-Vector 2D-in-3D Slice Engine (surface-embedded-slice)', () => {
  const bounds = new T.Box3(new T.Vector3(-3, -3, -5), new T.Vector3(3, 3, 1));
  const project = (p: [number, number, number]) => new T.Vector3(...p);
  const cage = computeCageGeometrySpec(bounds, project);

  const makeSliceAlongY = (): EmbeddedSliceSpec => {
    const points: SectionPoint[] = [];
    for (let i = 0; i <= 60; i++) {
      const y = -3 + (6 * i) / 60;
      const z = -0.22 * y * y;
      points.push({
        t: y - -0.84,
        point: [0, y, z],
        slope: -0.44 * y,
        gap: false,
      });
    }
    return {
      axis: 1,
      angleDeg: 90,
      probe: [0, -0.84, -0.22 * 0.84 * 0.84],
      points,
      color: '#1fb88a',
      valueLabel: '沿 y · x₀ = 0',
      slopeLabel: 'fᵧ',
      mode: 'fusion',
    };
  };

  it('maintains a strictly positive architectural standoff gap clearing every cage corner at every angle', () => {
    expect(computeSliceWallStandoff(cage, 0)).toBeGreaterThan(0.5);
    expect(computeSliceWallStandoff(cage, 1)).toBeGreaterThan(0.5);
    const diagGap = computeSliceWallStandoff(cage, 2);
    expect(diagGap).toBeGreaterThan(0.5);

    const center = new T.Vector3()
      .addVectors(cage.plotMin, cage.plotMax)
      .multiplyScalar(0.5);
    const cornersXY = [
      [cage.plotMin.x, cage.plotMin.y],
      [cage.plotMax.x, cage.plotMin.y],
      [cage.plotMax.x, cage.plotMax.y],
      [cage.plotMin.x, cage.plotMax.y],
    ];

    for (const deg of [0, 37, 45, 90, 135, 181, 240, 315]) {
      const rad = (deg * Math.PI) / 180;
      const outNormal: [number, number, number] = [
        Math.cos(rad),
        Math.sin(rad),
        0,
      ];
      const clearDist = computeDiagonalClearanceDistance(cage, outNormal);
      let maxCornerProj = -Infinity;
      for (const [cx, cy] of cornersXY) {
        const proj =
          (cx - center.x) * outNormal[0] + (cy - center.y) * outNormal[1];
        if (proj > maxCornerProj) maxCornerProj = proj;
      }
      // Detached 2D plane is strictly beyond the furthest corner by exactly `diagGap`
      expect(clearDist - maxCornerProj).toBeCloseTo(diagGap, 5);
    }
  });

  it('keeps wall basis right-handed and preserves exact 1:1 coordinate <-> UV round-trip across the gap', () => {
    const slice = makeSliceAlongY();
    const tRange: [number, number] = [
      slice.points[0].t,
      slice.points[slice.points.length - 1].t,
    ];

    for (const normal of [
      [1, 0, 0] as [number, number, number],
      [-1, 0, 0] as [number, number, number],
    ]) {
      const basis = computeWallBasis(normal);
      const cross = new T.Vector3().crossVectors(basis.right, basis.up);
      expect(cross.distanceTo(basis.normal)).toBeLessThan(1e-6);

      const targetSample = slice.points[42];
      const u = sampleToWallU(targetSample, slice, cage, basis.right, tRange);
      expect(u).not.toBeNull();
      const picked = pickPointFromWallUvX(u!, slice, cage, basis.right);
      expect(picked).not.toBeNull();
      expect(picked![1]).toBeCloseTo(targetSample.point![1], 5);
      expect(picked![2]).toBeCloseTo(targetSample.point![2], 5);
    }
  });

  it('clips diagonal θ° slice lines cleanly inside padded cage bounds with accurate UV picking', () => {
    const angleDeg = 45;
    const rad = (angleDeg * Math.PI) / 180;
    const clipped = clipLineToCageXY(0, -3, Math.cos(rad), Math.sin(rad), cage);
    expect(clipped).not.toBeNull();
    for (const pt of [clipped!.start, clipped!.end]) {
      expect(pt[0]).toBeGreaterThanOrEqual(cage.cageMin[0] - 1e-6);
      expect(pt[0]).toBeLessThanOrEqual(cage.cageMax[0] + 1e-6);
      expect(pt[1]).toBeGreaterThanOrEqual(cage.cageMin[1] - 1e-6);
      expect(pt[1]).toBeLessThanOrEqual(cage.cageMax[1] + 1e-6);
    }

    const points: SectionPoint[] = [];
    for (let i = 0; i <= 40; i++) {
      const t = clipped!.tMin + ((clipped!.tMax - clipped!.tMin) * i) / 40;
      const x = t * Math.cos(rad);
      const y = -3 + t * Math.sin(rad);
      points.push({
        t,
        point: [x, y, x * x - y * y],
        slope: 2 * t,
        gap: false,
      });
    }
    const diagSlice: EmbeddedSliceSpec = {
      axis: 2,
      angleDeg,
      probe: [0, -3, -9],
      points,
      color: '#90a4be',
      valueLabel: '方向 45°',
      slopeLabel: 'Dᵤf',
      mode: 'fusion',
    };
    const basis = computeWallBasis([-Math.sin(rad), Math.cos(rad), 0]);
    const tRange: [number, number] = [clipped!.tMin, clipped!.tMax];
    const sample = points[25];
    const u = sampleToWallU(sample, diagSlice, cage, basis.right, tRange)!;
    const picked = pickPointFromWallUvX(
      u,
      diagSlice,
      cage,
      basis.right,
      tRange,
    )!;
    expect(picked[0]).toBeCloseTo(sample.point![0], 5);
    expect(picked[1]).toBeCloseTo(sample.point![1], 5);
  });

  it('computes Bloomberg telemetry readouts and detects stationary points cleanly', () => {
    const slice = makeSliceAlongY();
    const tel = computeSliceTelemetry(slice);
    expect(tel).not.toBeNull();
    expect(tel!.valueRange![0]).toBeLessThan(tel!.valueRange![1]);
    expect(tel!.slopeRange![0]).toBeLessThan(0);
    expect(tel!.slopeRange![1]).toBeGreaterThan(0);
    expect(tel!.stationary).toBe(false);

    const atVertex: EmbeddedSliceSpec = {
      ...slice,
      probe: [0, 0, 0],
      points: [{ t: 0, point: [0, 0, 0], slope: 0.005, gap: false }],
    };
    expect(computeSliceTelemetry(atVertex)!.stationary).toBe(true);
  });
});
