import * as THREE from 'three';
import type { EvaluatedSceneObject } from '../scene-graph/math-scene-evaluator';
import type { MathCoordinateView } from '../scene-graph/math-scene-types';
import {
  coordSpaceToMode,
  createBentSurfaceShaderMaterial,
} from './mathbox-glsl-primitives';
import type { SurfaceGrid } from './surface-kernel';

type SurfaceMesh = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

function geometryFor(grid: SurfaceGrid) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(grid.positions, 3),
  );
  geometry.setAttribute('normal', new THREE.BufferAttribute(grid.normals, 3));
  geometry.setIndex(new THREE.BufferAttribute(grid.indices, 1));
  return geometry;
}

function updateGrid(mesh: SurfaceMesh, grid: SurfaceGrid) {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const index = geometry.getIndex();
  if (
    !(position instanceof THREE.BufferAttribute) ||
    !(normal instanceof THREE.BufferAttribute) ||
    !index ||
    index.count !== grid.indices.length ||
    position.array.length !== grid.positions.length
  ) {
    geometry.dispose();
    mesh.geometry = geometryFor(grid);
    return;
  }
  // Keep the GL allocations on parameter changes, without mutating shared cached grids.
  position.array = grid.positions;
  normal.array = grid.normals;
  position.needsUpdate = true;
  normal.needsUpdate = true;
  if (index.array !== grid.indices) {
    index.array = grid.indices;
    index.needsUpdate = true;
  }
  geometry.boundingSphere = null;
}

/** The lifetime of a surface on the GPU is independent of the rest of the object list. */
export class SurfaceLayer extends THREE.Group {
  private readonly entries = new Map<
    string,
    { grid: SurfaceGrid; mesh: SurfaceMesh }
  >();

  sync(
    items: readonly EvaluatedSceneObject[],
    view: MathCoordinateView,
    dark: boolean,
  ) {
    const removed = new Set(this.entries.keys());
    for (const { ok, object, surface } of items) {
      if (!ok || !object.visible || !surface) continue;
      const { id, style } = object;
      removed.delete(id);
      let entry = this.entries.get(id);
      if (!entry) {
        const mesh = new THREE.Mesh(
          geometryFor(surface),
          createBentSurfaceShaderMaterial(),
        );
        // Positions are in math space. Bending and the Z-up transform happen in the shader.
        mesh.frustumCulled = false;
        mesh.userData.isBentSurface = true;
        entry = { grid: surface, mesh };
        this.entries.set(id, entry);
        this.add(mesh);
      } else if (entry.grid !== surface) {
        updateGrid(entry.mesh, surface);
        entry.grid = surface;
      }
      const mat = entry.mesh.material;
      const u = mat.uniforms;
      const { xMin, xMax, yMin, yMax, zMin, zMax } = surface;
      u.uDomain.value.set(xMin, yMin, xMax - xMin, yMax - yMin);
      u.uZMin.value = zMin;
      u.uZMax.value = zMax;
      u.uTint.value.set(object.color).convertLinearToSRGB();
      u.uDark.value = Number(dark);
      u.uShowContours.value = Number(
        style.showContours !== false && !style.wireframe,
      );
      u.uShowGrid.value = Number(
        style.showSurfaceGrid === true && !style.wireframe,
      );
      u.uOpacity.value = style.opacity;
      u.uCoordMode.value = coordSpaceToMode(view.space);
      u.uCoordBend.value = view.bend;
      u.uClipEnabled.value = Number(view.clipPlane.enabled);
      u.uClipAxis.value = 'xyz'.indexOf(view.clipPlane.axis);
      u.uClipValue.value = view.clipPlane.value;
      mat.wireframe = Boolean(style.wireframe);
      mat.transparent = style.opacity < 1;
    }
    for (const id of removed) this.release(id);
  }

  private release(id: string) {
    const { mesh } = this.entries.get(id)!;
    this.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
    this.entries.delete(id);
  }

  dispose() {
    for (const id of this.entries.keys()) this.release(id);
  }
}

export type SurfacePreset = 'iso' | 'top' | 'front';

/** Clipping is in unscaled math units, even when the Z display scale changes. */
export function surfaceClipRange(
  items: readonly EvaluatedSceneObject[],
  axis: 'x' | 'y' | 'z',
) {
  let min = Infinity,
    max = -Infinity;
  for (const item of items) {
    if (!item.ok || !item.object.visible) continue;
    const grid = item.surface;
    if (!grid) {
      min = Math.min(min, -4);
      max = Math.max(max, 4);
      continue;
    }
    min = Math.min(min, grid[`${axis}Min`]);
    max = Math.max(max, grid[`${axis}Max`]);
  }
  if (!Number.isFinite(min)) return { min: -4, max: 4 };
  if (min === max) return { min: min - 1, max: max + 1 };
  return { min, max };
}

export function surfaceBounds(items: readonly EvaluatedSceneObject[]) {
  const bounds = new THREE.Box3();
  const ids: Array<[string, string, number, number, number, number, boolean]> =
    [];
  let disk = true;
  for (const item of items) {
    if (!item.ok || !item.object.visible) continue;
    // Preserve the common coordinate scale of mixed scenes and vector diagrams.
    if (!item.surface) return null;
    const { xMin, xMax, yMin, yMax, zMin, zMax } = item.surface;
    bounds.expandByPoint(new THREE.Vector3(xMin, zMin, -yMax));
    bounds.expandByPoint(new THREE.Vector3(xMax, zMax, -yMin));
    disk = disk && item.surface.disk;
    ids.push([
      item.object.id,
      item.object.raw,
      xMin,
      xMax,
      yMin,
      yMax,
      item.surface.disk,
    ]);
  }
  if (!ids.length) return null;
  const size = bounds.getSize(new THREE.Vector3());
  // Leave a line of sight to the bottom of a bowl from the initial orbit.
  const targetHeight = (disk ? 0.54 : 0.66) * Math.max(size.x, size.z);
  const zScale = size.y > 0 ? Math.min(1, targetHeight / size.y) : 1;
  return {
    key: JSON.stringify(ids),
    bounds,
    disk,
    zScale: Number(zScale.toPrecision(3)),
    single: ids.length === 1,
  };
}

/** Fit a rotation-invariant sphere, with room for the toolbar on the shorter axis. */
export function fitSurface(
  { bounds, disk }: { bounds: THREE.Box3; disk: boolean },
  scale: { x: number; y: number; z: number },
  camera: THREE.PerspectiveCamera,
  preset: SurfacePreset,
) {
  const stretch = new THREE.Vector3(scale.x, scale.z, scale.y);
  const target = bounds.getCenter(new THREE.Vector3()).multiply(stretch);
  const half = bounds
    .getSize(new THREE.Vector3())
    .multiply(stretch)
    .multiplyScalar(0.5);
  const eye = (
    preset === 'top'
      ? new THREE.Vector3(0, 1, 0.0001)
      : preset === 'front'
        ? new THREE.Vector3(0, 0, 1)
        : new THREE.Vector3(1.05, 1.88, 1.55)
  ).normalize();
  // A disk fits its circumscribed cylinder, without empty square corners.
  const radius = disk
    ? Math.hypot(Math.max(half.x, half.z), half.y)
    : half.length();
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV()) / 2);
  const halfAngle = Math.atan(tan * Math.min(1, camera.aspect) * 0.86);
  const distance = Math.max(0.001, radius / Math.sin(halfAngle));
  return { target, position: eye.multiplyScalar(distance).add(target) };
}
