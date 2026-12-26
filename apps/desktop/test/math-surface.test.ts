import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  MAX_SURFACE_SAMPLES,
  sampleSurface,
} from '../src/math/engines/surface-kernel';
import {
  SurfaceLayer,
  surfaceBounds,
  surfaceClipRange,
  fitSurface,
} from '../src/math/engines/surface-layer';
import { evaluateMathScene } from '../src/math/scene-graph/math-scene-evaluator';
import {
  createDefaultCoordinateView,
  createSceneObjectByKind,
} from '../src/math/scene-graph/math-scene-types';
import {
  resolveSurfaceDomain,
  setSurfaceBoundary,
} from '../src/math/scene-graph/surface-domain';
import {
  generatePythonForSceneObjects,
  generateManimCeScript,
} from '../src/math/solvers/python-codegen';

const domain = { min: -5, max: 5, min2: -3.5, max2: 3.5, samples: 72 };
const view = createDefaultCoordinateView('cartesian-3d');
function scene(raw = 'z=x^2+y^2', samples = 72) {
  const object = createSceneObjectByKind('surface-3d', 0, {
    id: 'surface-test',
    raw,
    domain: { ...domain, samples },
  });
  return evaluateMathScene([object], [], view).items;
}

describe('height field geometry', () => {
  it('creates a centered disk with a level, unbroken rim and correct gradients', () => {
    const object = createSceneObjectByKind('surface-3d', 0, {
      raw: 'z=x^2+y^2',
    });
    const grid = evaluateMathScene([object], [], view).items[0].surface!;
    expect([grid.xMin, grid.xMax, grid.yMin, grid.yMax]).toEqual([
      -5, 5, -5, 5,
    ]);
    expect(grid.zMin).toBe(0);
    expect(grid.zMax).toBeCloseTo(25, 10);
    const n = grid.nx;
    expect(grid.indices.length).toBe(6 * (n - 1) ** 2);
    for (let k = 0; k < n; k++) {
      for (const i of [k, k * n, k * n + n - 1, n * (n - 1) + k]) {
        expect(grid.positions[i * 3 + 2]).toBeCloseTo(25, 5);
      }
    }
    const p = (Math.floor(n / 3) * n + Math.floor(n / 4)) * 3;
    for (const axis of [0, 1]) {
      expect(-grid.normals[p + axis] / grid.normals[p + 2]).toBeCloseTo(
        2 * grid.positions[p + axis],
        2,
      );
    }
    const square = sampleSurface(
      'x^2+y^2',
      setSurfaceBoundary(object.domain, 'square'),
      {},
    );
    expect(square.zMax).toBe(50);
    expect(square.indices).toBe(grid.indices);
    expect(generatePythonForSceneObjects('test', [object], view, [])).toContain(
      'X * np.sqrt(1 - 0.5 * (Y / 5)**2)',
    );
    expect(generateManimCeScript('test', [object], view)).toContain(
      'u * np.sqrt(1 - 0.5 * (v / 5)**2)',
    );
  });

  it('upgrades only old defaults and can restore saved manual bounds', () => {
    expect(resolveSurfaceDomain(domain)).toMatchObject({
      surfaceBoundary: 'disk',
      min2: -5,
      max2: 5,
    });
    const custom = { min: -13, max: 15, min2: -13, max2: 9.5, samples: 191 };
    expect(resolveSurfaceDomain(custom)).toMatchObject({
      ...custom,
      surfaceBoundary: 'custom',
    });
    const disk = setSurfaceBoundary(custom, 'disk');
    expect(resolveSurfaceDomain(disk)).toMatchObject({
      min: -15,
      max: 15,
      min2: -15,
      max2: 15,
      samples: 192,
    });
    const square = setSurfaceBoundary(disk, 'square', 6);
    expect(setSurfaceBoundary(square, 'custom')).toMatchObject(custom);
  });

  it('retains real heights, central gradients and all indices without a cap', () => {
    const grid = sampleSurface('x^2+y^2', domain, {});
    expect([grid.zMin, grid.zMax]).toEqual([0, 37.25]);
    expect(grid.positions[2]).toBe(37.25);
    expect(grid.indices.length).toBe(72 * 72 * 6);
    const i = (grid.nx * 18 + 54) * 3;
    expect(-grid.normals[i] / grid.normals[i + 2]).toBeCloseTo(5, 5);
    expect(-grid.normals[i + 1] / grid.normals[i + 2]).toBeCloseTo(-3.5, 5);
    const reflected = sampleSurface(
      '-(x^2+y^2)',
      { ...domain, min: 5, max: -5 },
      {},
    );
    expect(reflected.zMin).toBe(-37.25);
    expect(reflected.indices).toBe(grid.indices);
    expect(scene()[0].readout).toContain('37.25');
  });

  it('keeps undefined vertices out of the draw call and reports invalid surfaces', () => {
    const grid = sampleSurface('sqrt(x)', domain, {});
    expect(grid.indices.length).toBe(72 * 36 * 6);
    expect(grid.indices.every((i) => grid.positions[i * 3] >= 0)).toBe(true);
    expect(grid.normals.every(Number.isFinite)).toBe(true);
    expect(grid.positions.every(Number.isFinite)).toBe(true);
    expect(scene('z = sqrt(-1)')[0].ok).toBe(false);
    expect(() => sampleSurface('x+y', { ...domain, max: -5 }, {})).toThrow();
  });

  it.each([0, 0.01, -0.06])('does not bridge a pole at x=%s', (a) => {
    const grid = sampleSurface('1/(x-a)', domain, { a });
    for (let i = 0; i < grid.indices.length; i += 3) {
      const x = grid.positions[grid.indices[i] * 3];
      const y = grid.positions[grid.indices[i + 1] * 3];
      const z = grid.positions[grid.indices[i + 2] * 3];
      if (Math.min(x, y, z) < a && Math.max(x, y, z) > a)
        throw new Error('triangle spans pole');
    }
  });

  it('bounds the sample count and invalidates only on relevant changes', () => {
    const max = { ...domain, samples: 10000 };
    const grid = sampleSurface('a*x+y', max, { a: 1 });
    expect(grid.nx).toBe(MAX_SURFACE_SAMPLES + 1);
    expect(grid.indices.every((i) => i < grid.nx * grid.ny)).toBe(true);
    expect(sampleSurface('a*x+y', max, { a: 1, b: 10 })).toBe(grid);
    const next = sampleSurface('a*x+y', max, { a: 2 });
    expect(next.zMax).toBe(13.5);
    expect(next.indices).toBe(grid.indices);
    expect(grid.zMax).toBe(8.5);
  });
});

describe('surface viewport', () => {
  it('keeps large bowls inside the frame while orbiting in narrow and wide views', () => {
    const object = createSceneObjectByKind('surface-3d', 0, {
      raw: 'z=x^2+y^2',
      domain: setSurfaceBoundary(domain, 'disk', 33),
    });
    const items = evaluateMathScene([object], [], view).items;
    const framing = surfaceBounds(items)!;
    expect(framing.zScale).toBeLessThan(0.1);
    expect(items[0].surface!.zMax).toBeCloseTo(1089);
    for (const aspect of [0.55, 1.85]) {
      const camera = new THREE.PerspectiveCamera(42, aspect, 0.001, 10000);
      const { position, target } = fitSurface(
        framing,
        { x: 1, y: 1, z: framing.zScale },
        camera,
        'iso',
      );
      const radius = position.distanceTo(target);
      const vertex = new THREE.Vector3();
      const positions = items[0].surface!.positions;
      for (const angle of [0.1, 0.6, 1.25, 1.6, 2.4]) {
        camera.position
          .setFromSphericalCoords(radius, angle, angle * 2)
          .add(target);
        camera.lookAt(target);
        camera.updateMatrixWorld();
        let outer = 0;
        for (let i = 0; i < positions.length; i += 3) {
          vertex
            .set(
              positions[i],
              positions[i + 2] * framing.zScale,
              -positions[i + 1],
            )
            .project(camera);
          outer = Math.max(outer, Math.abs(vertex.x), Math.abs(vertex.y));
        }
        expect(outer).toBeLessThan(0.87);
      }
    }
  });

  it('uses the actual axis limits for slicing, independent of display stretch', () => {
    const items = scene();
    expect(surfaceClipRange(items, 'z')).toEqual({ min: 0, max: 37.25 });
    expect(surfaceClipRange(items, 'y')).toEqual({ min: -3.5, max: 3.5 });
    expect(surfaceClipRange(scene('z=12'), 'z')).toEqual({ min: 11, max: 13 });
    expect(
      surfaceBounds([...items, { ...items[0], surface: undefined }]),
    ).toBeNull();
  });
  it('retains GPU buffers for style, clipping and parameter edits and frees replaced resources', () => {
    const layer = new SurfaceLayer();
    const items = scene();
    layer.sync(items, view, false);
    const mesh = layer.children[0] as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.ShaderMaterial
    >;
    const geo = mesh.geometry;
    const geometryDisposed = vi.spyOn(geo, 'dispose');
    const materialDisposed = vi.spyOn(mesh.material, 'dispose');
    const position = geo.getAttribute('position') as THREE.BufferAttribute;
    const firstVersion = position.version;
    items[0].object.style.showSurfaceGrid = false;
    layer.sync(
      items,
      { ...view, clipPlane: { enabled: true, axis: 'z', value: 4 } },
      true,
    );
    expect(mesh.material.uniforms.uClipValue.value).toBe(4);
    expect(mesh.material.uniforms.uShowGrid.value).toBe(0);
    expect(position.version).toBe(firstVersion);
    const next = scene('z=2*x+y');
    layer.sync(next, view, true);
    expect(mesh.geometry).toBe(geo);
    expect(position.array).toBe(next[0].surface!.positions);
    expect(position.version).toBe(firstVersion + 1);
    expect(geo.index!.version).toBe(0);
    layer.sync(scene('z=x+y', 32), view, true);
    expect(geometryDisposed).toHaveBeenCalledOnce();
    expect(mesh.geometry).not.toBe(geo);
    layer.sync([], view, true);
    expect(materialDisposed).toHaveBeenCalledOnce();
    expect(layer.children).toHaveLength(0);
    layer.dispose();
    expect(materialDisposed).toHaveBeenCalledOnce();
  });

  it.each([0.55, 1, 1.85])(
    'fits every corner at viewport aspect %s',
    (aspect) => {
      const framing = surfaceBounds(scene('z=x^2+y^2+50'))!;
      const camera = new THREE.PerspectiveCamera(42, aspect, 0.001, 10000);
      for (const z of [framing.zScale, 1])
        for (const preset of ['iso', 'top', 'front'] as const) {
          const { position, target } = fitSurface(
            framing,
            { x: 1, y: 1, z },
            camera,
            preset,
          );
          camera.position.copy(position);
          camera.lookAt(target);
          camera.updateMatrixWorld();
          for (let i = 0; i < 8; i++) {
            const { min, max } = framing.bounds;
            const p = new THREE.Vector3(
              i & 1 ? max.x : min.x,
              (i & 2 ? max.y : min.y) * z,
              i & 4 ? max.z : min.z,
            ).project(camera);
            expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThan(0.88);
            expect(Math.abs(p.z)).toBeLessThan(1);
          }
        }
    },
  );
});
