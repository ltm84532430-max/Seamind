/**
 * Shared Three.js Draw-Call Batching, Geometry Pooling & Safe Disposal Utilities
 *
 * Reduces Three.js WebGL draw calls across Math Studio and Surface Analysis
 * viewports by merging per-line/per-streamline/per-marker objects into
 * vertex-colored LineSegments, shader-dashed RGBA LineSegments, InstancedMesh
 * marker batches, and shared pooled unit geometries that survive scene rebuilds.
 */

import * as THREE from 'three';

export const SHARED_GEOMETRY_FLAG = 'sharedGeometry';

export function markSharedGeometry<T extends THREE.BufferGeometry>(geo: T): T {
  geo.userData[SHARED_GEOMETRY_FLAG] = true;
  return geo;
}

export function isSharedGeometry(
  geo: THREE.BufferGeometry | null | undefined,
): boolean {
  return Boolean(geo?.userData?.[SHARED_GEOMETRY_FLAG]);
}

/**
 * Safely disposes an Object3D subtree while skipping shared pooled geometries
 * and cached shared textures.
 */
export function disposeObject3DSafe(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Sprite) {
      const mat = child.material;
      if (mat.map && !mat.userData?.sharedCachedTexture) {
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
      if (child instanceof THREE.InstancedMesh) {
        child.dispose();
      }
      if (child.geometry && !isSharedGeometry(child.geometry)) {
        child.geometry.dispose();
      }
      const mat = child.material;
      if (Array.isArray(mat)) {
        for (const m of mat) {
          if (
            'map' in m &&
            m.map instanceof THREE.Texture &&
            !m.userData?.sharedCachedTexture
          ) {
            m.map.dispose();
          }
          m.dispose();
        }
      } else if (mat) {
        if (
          'map' in mat &&
          mat.map instanceof THREE.Texture &&
          !mat.userData?.sharedCachedTexture
        ) {
          mat.map.dispose();
        }
        mat.dispose();
      }
    }
  });
}

// ---------------------------------------------------------------------------
// 1. Shared Unit Geometry Pool (eliminates redundant BufferGeometry allocations)
// ---------------------------------------------------------------------------

class ThreeUnitGeometryPool {
  private readonly cache = new Map<string, THREE.BufferGeometry>();

  private getOrCreate<T extends THREE.BufferGeometry>(
    key: string,
    factory: () => T,
  ): T {
    const existing = this.cache.get(key);
    if (existing) return existing as T;
    const created = markSharedGeometry(factory());
    this.cache.set(key, created);
    return created;
  }

  unitSphere(segments = 14): THREE.SphereGeometry {
    return this.getOrCreate(
      `sphere:${segments}`,
      () => new THREE.SphereGeometry(1, segments, segments),
    );
  }

  unitCircle(segments = 16): THREE.CircleGeometry {
    return this.getOrCreate(
      `circle:${segments}`,
      () => new THREE.CircleGeometry(1, segments),
    );
  }

  unitRing(inner = 0.013, outer = 0.022, segments = 24): THREE.RingGeometry {
    return this.getOrCreate(
      `ring:${inner}:${outer}:${segments}`,
      () => new THREE.RingGeometry(inner, outer, segments),
    );
  }

  unitCylinder(radius = 0.007, segments = 6): THREE.CylinderGeometry {
    return this.getOrCreate(`cyl:${radius}:${segments}`, () => {
      const geo = new THREE.CylinderGeometry(radius, radius, 1, segments);
      geo.translate(0, 0.5, 0);
      return geo;
    });
  }

  unitCone(radius = 0.018, segments = 8): THREE.ConeGeometry {
    return this.getOrCreate(`cone:${radius}:${segments}`, () => {
      const geo = new THREE.ConeGeometry(radius, 1, segments);
      geo.translate(0, 0.5, 0);
      return geo;
    });
  }

  size(): number {
    return this.cache.size;
  }
}

export const sharedThreeGeometryPool = new ThreeUnitGeometryPool();

// ---------------------------------------------------------------------------
// 2. Merged Vertex-Colored LineSegments (N polylines -> 1 draw call)
// ---------------------------------------------------------------------------

export interface ColoredPolylineInput {
  points: readonly THREE.Vector3[];
  color: THREE.ColorRepresentation;
}

export interface MergedLineSegmentsOptions {
  opacity?: number;
  transparent?: boolean;
  depthWrite?: boolean;
  renderOrder?: number;
}

export function buildMergedVertexColorLineSegments(
  polylines: readonly ColoredPolylineInput[],
  options: MergedLineSegmentsOptions = {},
): THREE.LineSegments | null {
  let segmentCount = 0;
  for (const poly of polylines) {
    if (poly.points.length >= 2) {
      segmentCount += poly.points.length - 1;
    }
  }
  if (segmentCount === 0) return null;

  const positions = new Float32Array(segmentCount * 6);
  const colors = new Float32Array(segmentCount * 6);
  const tmpColor = new THREE.Color();
  let offset = 0;

  for (const poly of polylines) {
    const pts = poly.points;
    if (pts.length < 2) continue;
    tmpColor.set(poly.color);
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      positions[offset] = a.x;
      positions[offset + 1] = a.y;
      positions[offset + 2] = a.z;
      positions[offset + 3] = b.x;
      positions[offset + 4] = b.y;
      positions[offset + 5] = b.z;

      colors[offset] = tmpColor.r;
      colors[offset + 1] = tmpColor.g;
      colors[offset + 2] = tmpColor.b;
      colors[offset + 3] = tmpColor.r;
      colors[offset + 4] = tmpColor.g;
      colors[offset + 5] = tmpColor.b;
      offset += 6;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const opacity = options.opacity ?? 1;
  const mat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: options.transparent ?? opacity < 0.999,
    opacity,
    depthWrite: options.depthWrite ?? opacity >= 0.999,
  });
  const lines = new THREE.LineSegments(geo, mat);
  if (options.renderOrder !== undefined) {
    lines.renderOrder = options.renderOrder;
  }
  return lines;
}

// ---------------------------------------------------------------------------
// 3. Batched Dashed RGBA LineSegments Shader (N dashed lines -> 1 draw call)
// ---------------------------------------------------------------------------

export interface DashedSegmentInput {
  a: THREE.Vector3;
  b: THREE.Vector3;
  color: THREE.ColorRepresentation;
  opacity: number;
  dashSize?: number;
  gapRatio?: number;
}

const BATCHED_DASHED_VS = /* glsl */ `
#include <common>
#include <clipping_planes_pars_vertex>

attribute vec4 aColor;
attribute float aLineDist;
attribute vec2 aDashMeta; // (dashSize, period)

varying vec4 vColor;
varying float vLineDist;
varying vec2 vDashMeta;

void main() {
  vColor = aColor;
  vLineDist = aLineDist;
  vDashMeta = aDashMeta;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <clipping_planes_vertex>
}
`;

const BATCHED_DASHED_FS = /* glsl */ `
#include <common>
#include <clipping_planes_pars_fragment>

varying vec4 vColor;
varying float vLineDist;
varying vec2 vDashMeta;

void main() {
  #include <clipping_planes_fragment>
  float dashSize = max(vDashMeta.x, 1e-5);
  float period = max(vDashMeta.y, dashSize);
  if (mod(vLineDist, period) > dashSize) discard;
  gl_FragColor = vColor;
}
`;

export function buildMergedDashedLineSegments(
  segments: readonly DashedSegmentInput[],
  options: { renderOrder?: number } = {},
): THREE.LineSegments | null {
  if (segments.length === 0) return null;

  const vertCount = segments.length * 2;
  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 4);
  const dists = new Float32Array(vertCount);
  const dashMeta = new Float32Array(vertCount * 2);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    tmpColor.set(seg.color);
    const len = seg.a.distanceTo(seg.b);
    const dash = seg.dashSize ?? 0.03;
    const gap = dash * (seg.gapRatio ?? 0.72);
    const period = dash + gap;

    const pOff = i * 6;
    positions[pOff] = seg.a.x;
    positions[pOff + 1] = seg.a.y;
    positions[pOff + 2] = seg.a.z;
    positions[pOff + 3] = seg.b.x;
    positions[pOff + 4] = seg.b.y;
    positions[pOff + 5] = seg.b.z;

    const cOff = i * 8;
    colors[cOff] = tmpColor.r;
    colors[cOff + 1] = tmpColor.g;
    colors[cOff + 2] = tmpColor.b;
    colors[cOff + 3] = seg.opacity;
    colors[cOff + 4] = tmpColor.r;
    colors[cOff + 5] = tmpColor.g;
    colors[cOff + 6] = tmpColor.b;
    colors[cOff + 7] = seg.opacity;

    const dOff = i * 2;
    dists[dOff] = 0;
    dists[dOff + 1] = len;

    const mOff = i * 4;
    dashMeta[mOff] = dash;
    dashMeta[mOff + 1] = period;
    dashMeta[mOff + 2] = dash;
    dashMeta[mOff + 3] = period;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 4));
  geo.setAttribute('aLineDist', new THREE.BufferAttribute(dists, 1));
  geo.setAttribute('aDashMeta', new THREE.BufferAttribute(dashMeta, 2));

  const mat = new THREE.ShaderMaterial({
    vertexShader: BATCHED_DASHED_VS,
    fragmentShader: BATCHED_DASHED_FS,
    transparent: true,
    depthWrite: false,
    clipping: true,
  });

  const lines = new THREE.LineSegments(geo, mat);
  if (options.renderOrder !== undefined) {
    lines.renderOrder = options.renderOrder;
  }
  return lines;
}

// ---------------------------------------------------------------------------
// 4. Instanced Marker Sphere Batch (N optimizer/point spheres -> 1 draw call)
// ---------------------------------------------------------------------------

export interface InstancedMarkerInput {
  position: THREE.Vector3;
  radius: number;
  color: THREE.ColorRepresentation;
}

export function buildInstancedMarkerBatch(
  markers: readonly InstancedMarkerInput[],
  options: { segments?: number; roughness?: number; metalness?: number } = {},
): THREE.InstancedMesh | null {
  if (markers.length === 0) return null;
  const geo = sharedThreeGeometryPool.unitSphere(options.segments ?? 16);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: options.roughness ?? 0.25,
    metalness: options.metalness ?? 0.08,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, markers.length);
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();

  for (let i = 0; i < markers.length; i += 1) {
    const m = markers[i]!;
    dummy.position.copy(m.position);
    dummy.scale.setScalar(m.radius);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    col.set(m.color);
    mesh.setColorAt(i, col);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

// ---------------------------------------------------------------------------
// 5. Render Telemetry Snapshot
// ---------------------------------------------------------------------------

export interface ThreeRenderTelemetry {
  calls: number;
  triangles: number;
  lines: number;
  points: number;
  geometries: number;
  textures: number;
}

export function collectThreeRenderTelemetry(
  renderer: Pick<THREE.WebGLRenderer, 'info'>,
): ThreeRenderTelemetry {
  return {
    calls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    lines: renderer.info.render.lines,
    points: renderer.info.render.points,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
  };
}
