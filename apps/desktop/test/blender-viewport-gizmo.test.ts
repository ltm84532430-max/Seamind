import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  axisStretchToWorldScale,
  buildInSceneScaleGizmo,
  clampAxisStretch,
  computeOrbitDeltaPosition,
  computeSnapCameraPosition,
  DEFAULT_AXIS_STRETCH,
  isAxisStretched,
  mathAxisToWorldVec,
  MAX_AXIS_STRETCH,
  MIN_AXIS_STRETCH,
  type InSceneScaleGizmoHandleMeta,
} from '../src/math/engines/BlenderViewportGizmo';

describe('BlenderViewportGizmo 3D math & gizmo builders', () => {
  it('maps mathematical Z-up axes and non-uniform stretch factors accurately into Three.js world space', () => {
    expect(mathAxisToWorldVec('+x', 'z-up').toArray()).toEqual([1, 0, 0]);
    expect(mathAxisToWorldVec('+y', 'z-up').toArray()).toEqual([0, 0, -1]);
    expect(mathAxisToWorldVec('+z', 'z-up').toArray()).toEqual([0, 1, 0]);
    expect(mathAxisToWorldVec('-z', 'z-up').toArray()).toEqual([0, -1, 0]);

    expect(axisStretchToWorldScale({ x: 2, y: 3, z: 0.5 }, 'z-up')).toEqual([
      2, 0.5, 3,
    ]);
    expect(axisStretchToWorldScale({ x: 2, y: 3, z: 0.5 }, 'y-up')).toEqual([
      2, 3, 0.5,
    ]);
  });

  it('snaps camera onto clicked axis, flips when already aligned, and guards polar singularity', () => {
    const target = new THREE.Vector3(1, 2, -1);
    const start = new THREE.Vector3(6, 7, 4);
    const dist = start.distanceTo(target);

    // Snap to +X preserves exact orbit radius
    const snapX = computeSnapCameraPosition(start, target, '+x', 'z-up');
    expect(snapX.distanceTo(target)).toBeCloseTo(dist, 5);
    expect(snapX.clone().sub(target).normalize().x).toBeCloseTo(1, 5);

    // Clicking +X again while already aligned flips cleanly to -X (Blender behavior)
    const flippedX = computeSnapCameraPosition(snapX, target, '+x', 'z-up');
    expect(flippedX.distanceTo(target)).toBeCloseTo(dist, 5);
    expect(flippedX.clone().sub(target).normalize().x).toBeCloseTo(-1, 5);

    // Snapping to +Z avoids exact gimbal pole (non-zero horizontal epsilon)
    const snapZ = computeSnapCameraPosition(start, target, '+z', 'z-up');
    const zDir = snapZ.clone().sub(target).normalize();
    expect(zDir.y).toBeGreaterThan(0.999);
    expect(Math.hypot(zDir.x, zDir.z)).toBeGreaterThan(0);
  });

  it('orbits camera smoothly around target while preserving distance and clamping poles', () => {
    const target = new THREE.Vector3(0, 0, 0);
    const start = new THREE.Vector3(6, 4, 6);
    const baseDist = start.distanceTo(target);

    const orbited = computeOrbitDeltaPosition(start, target, 45, -25);
    expect(orbited.distanceTo(target)).toBeCloseTo(baseDist, 4);
    expect(orbited.x).not.toBeCloseTo(start.x, 2);

    // Extreme vertical drag clamps safely away from polar gimbal lock
    const extremeTop = computeOrbitDeltaPosition(start, target, 0, 10000);
    const sph = new THREE.Spherical().setFromVector3(extremeTop);
    expect(sph.phi).toBeGreaterThanOrEqual(0.039);
    expect(sph.phi).toBeLessThanOrEqual(Math.PI - 0.039);
  });

  it('clamps axis stretch ratios and detects stretched state', () => {
    expect(isAxisStretched(DEFAULT_AXIS_STRETCH)).toBe(false);
    expect(isAxisStretched({ x: 1.5, y: 1, z: 1 })).toBe(true);
    expect(clampAxisStretch(0.001)).toBe(MIN_AXIS_STRETCH);
    expect(clampAxisStretch(999)).toBe(MAX_AXIS_STRETCH);
    expect(clampAxisStretch(Number.NaN)).toBe(1);
  });

  it('builds in-scene 3D scale gizmo with X, Y, Z pickable handles', () => {
    const { group, hitTargets } = buildInSceneScaleGizmo('z-up');
    expect(group.children.length).toBeGreaterThan(0);
    expect(hitTargets).toHaveLength(3);
    const axes = hitTargets.map(
      (obj) =>
        (obj.userData.scaleGizmoHandle as InSceneScaleGizmoHandleMeta).axis,
    );
    expect(axes).toEqual(['x', 'y', 'z']);
  });
});
