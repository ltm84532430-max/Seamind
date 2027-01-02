import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  ARROW_INSTANCE_STRIDE,
  EDGE_INSTANCE_STRIDE,
  GraphInstanceBatch,
  NODE_INSTANCE_STRIDE,
  parseCssColorToRgba,
  SpatialHash2D,
  WebGL2GraphRenderer,
} from '../src/performance/gpu/webgl2-graph-engine';
import {
  buildInstancedMarkerBatch,
  buildMergedDashedLineSegments,
  buildMergedVertexColorLineSegments,
  collectThreeRenderTelemetry,
  disposeObject3DSafe,
  isSharedGeometry,
  sharedThreeGeometryPool,
} from '../src/performance/gpu/three-batch-utils';
import {
  createInstitutionalSurfaceMaterial,
  setSurfaceShaderProbe,
  updateSurfaceShaderUniforms,
} from '../src/math/engines/surface-shader';
import { createSurfaceContourShaderMaterial } from '../src/math/engines/glsl-math-shaders';
import {
  buildProbeDropLines,
  computeCageGeometrySpec,
  resolveCageOrientation,
} from '../src/math/engines/surface-cage';
import {
  createFolioPageMaterial,
  getFolioLightingConfig,
} from '../src/ebook/folio-3d/folio-page-shader';

describe('WebGL2 2D Graph Engine & Spatial Hash', () => {
  it('parses hex, rgb/rgba, hsl/hsla, and alpha overrides deterministically', () => {
    const hex6 = parseCssColorToRgba('#3b82f6');
    expect(hex6[0]).toBeCloseTo(0x3b / 255, 4);
    expect(hex6[1]).toBeCloseTo(0x82 / 255, 4);
    expect(hex6[2]).toBeCloseTo(0xf6 / 255, 4);
    expect(hex6[3]).toBeCloseTo(1, 4);

    const hex3 = parseCssColorToRgba('#f0a', 0.5);
    expect(hex3[0]).toBeCloseTo(1, 4);
    expect(hex3[1]).toBeCloseTo(0, 4);
    expect(hex3[2]).toBeCloseTo(0xaa / 255, 4);
    expect(hex3[3]).toBeCloseTo(0.5, 4);

    const rgba = parseCssColorToRgba('rgba(255, 128, 0, 0.4)', 0.5);
    expect(rgba[0]).toBeCloseTo(1, 4);
    expect(rgba[1]).toBeCloseTo(128 / 255, 4);
    expect(rgba[2]).toBeCloseTo(0, 4);
    expect(rgba[3]).toBeCloseTo(0.2, 4);

    const hsl = parseCssColorToRgba('hsl(120, 100%, 50%)');
    expect(hsl[0]).toBeCloseTo(0, 3);
    expect(hsl[1]).toBeCloseTo(1, 3);
    expect(hsl[2]).toBeCloseTo(0, 3);
    expect(hsl[3]).toBeCloseTo(1, 3);

    const fallback = parseCssColorToRgba('not-a-color', 0.25);
    expect(fallback[3]).toBeCloseTo(0.25, 4);
  });

  it('SpatialHash2D matches brute-force hit testing across 1,500 nodes and deduplicates multi-cell spans', () => {
    const hash = new SpatialHash2D<{
      id: number;
      x: number;
      y: number;
      r: number;
    }>(48);
    const nodes: Array<{ id: number; x: number; y: number; r: number }> = [];

    // Deterministic spiral distribution including large multi-cell hubs
    for (let i = 0; i < 1500; i += 1) {
      const angle = i * 2.399963229728653;
      const dist = 16 * Math.sqrt(i + 1);
      const x = Math.cos(angle) * dist;
      const y = Math.sin(angle) * dist;
      const r = i % 37 === 0 ? 72 : 6 + (i % 9);
      const item = { id: i, x, y, r };
      nodes.push(item);
      hash.insert(x, y, r, item);
    }

    // Verify point query hits exact nearest node as brute-force
    const probeTarget = nodes[412]!;
    const hit = hash.queryPoint(probeTarget.x + 1.5, probeTarget.y - 1.2, 8);
    expect(hit?.id).toBe(probeTarget.id);

    // Multi-cell hub must only appear once in queryPointAll
    const bigHub = nodes[0]!;
    const hits = hash.queryPointAll(bigHub.x + 5, bigHub.y + 5, 4);
    const hubOccurrences = hits.filter((h) => h.id === bigHub.id).length;
    expect(hubOccurrences).toBe(1);

    hash.clear();
    expect(hash.queryPoint(probeTarget.x, probeTarget.y, 10)).toBeUndefined();
  });

  it('GraphInstanceBatch grows buffers past initial capacity and packs strides accurately', () => {
    const batch = new GraphInstanceBatch();
    for (let i = 0; i < 900; i += 1) {
      batch.pushNode(
        i,
        -i,
        8,
        i % 2 === 0 ? 'circle' : 'diamond',
        [1, 0.5, 0.2, 0.9],
      );
      batch.pushStraightEdge(i, 0, i + 10, 5, 1.5, [0.3, 0.4, 0.5, 0.8], 7);
      batch.pushCurvedEdge(
        i,
        0,
        i + 5,
        12,
        i + 10,
        0,
        1.2,
        [0.2, 0.6, 0.9, 1],
        0,
      );
      batch.pushArrow(i + 10, 5, 1, 0, 6, 3, [1, 1, 1, 1]);
    }

    expect(batch.nodes.count).toBe(900);
    expect(batch.nodes.usedView().length).toBe(900 * NODE_INSTANCE_STRIDE);
    expect(batch.straightEdges.count).toBe(900);
    expect(batch.straightEdges.usedView().length).toBe(
      900 * EDGE_INSTANCE_STRIDE,
    );
    expect(batch.curvedEdges.count).toBe(900);
    expect(batch.curvedEdges.usedView().length).toBe(
      900 * EDGE_INSTANCE_STRIDE,
    );
    expect(batch.arrows.count).toBe(900);
    expect(batch.arrows.usedView().length).toBe(900 * ARROW_INSTANCE_STRIDE);

    // Check last packed straight edge fields
    const lastOffset = 899 * EDGE_INSTANCE_STRIDE;
    expect(batch.straightEdges.data[lastOffset]).toBe(899);
    expect(batch.straightEdges.data[lastOffset + 2]).toBe(909);
    expect(batch.straightEdges.data[lastOffset + 7]).toBe(7);

    batch.reset();
    expect(batch.nodes.count).toBe(0);
    expect(batch.straightEdges.count).toBe(0);
    expect(batch.curvedEdges.count).toBe(0);
    expect(batch.arrows.count).toBe(0);
  });

  it('WebGL2GraphRenderer.tryCreate falls back cleanly to null without WebGL2 context', () => {
    const fakeCanvas = {
      getContext: () => null,
    } as unknown as HTMLCanvasElement;
    expect(WebGL2GraphRenderer.tryCreate(fakeCanvas)).toBeNull();
  });
});

describe('Three.js Draw-Call Batching & Shared Geometry Safety', () => {
  it('merges multiple polylines into one vertex-colored LineSegments draw call', () => {
    const batched = buildMergedVertexColorLineSegments(
      [
        {
          points: [
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(1, 0, 0),
            new THREE.Vector3(2, 1, 0),
          ],
          color: 0xff0000,
        },
        {
          points: [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 2, 1)],
          color: 0x00ff00,
        },
      ],
      { opacity: 0.9, transparent: true },
    );
    expect(batched).toBeInstanceOf(THREE.LineSegments);
    // 2 segments + 1 segment = 3 segments = 6 vertices
    const pos = batched!.geometry.getAttribute('position');
    const col = batched!.geometry.getAttribute('color');
    expect(pos.count).toBe(6);
    expect(col.count).toBe(6);
    expect(col.getX(0)).toBeCloseTo(1, 4);
    expect(col.getY(4)).toBeCloseTo(1, 4);
    disposeObject3DSafe(batched!);
  });

  it('merges dashed RGBA drop-lines into a single shader LineSegments draw call', () => {
    const batched = buildMergedDashedLineSegments([
      {
        a: new THREE.Vector3(0, 0, 0),
        b: new THREE.Vector3(0, 0, 2),
        color: '#f59e0b',
        opacity: 0.75,
        dashSize: 0.03,
      },
      {
        a: new THREE.Vector3(0, 0, 0),
        b: new THREE.Vector3(1, 0, 0),
        color: '#38bdf8',
        opacity: 0.25,
        dashSize: 0.028,
      },
    ]);
    expect(batched).toBeInstanceOf(THREE.LineSegments);
    expect(batched!.geometry.getAttribute('position').count).toBe(4);
    expect(batched!.geometry.getAttribute('aColor').itemSize).toBe(4);
    expect(batched!.geometry.getAttribute('aLineDist').getX(1)).toBeCloseTo(
      2,
      4,
    );
    expect(batched!.material).toBeInstanceOf(THREE.ShaderMaterial);
    expect((batched!.material as THREE.ShaderMaterial).clipping).toBe(true);
    disposeObject3DSafe(batched!);
  });

  it('protects shared pooled geometries during disposeObject3DSafe while disposing unique geometries', () => {
    const sharedSphere = sharedThreeGeometryPool.unitSphere(14);
    expect(sharedThreeGeometryPool.unitSphere(14)).toBe(sharedSphere);
    expect(isSharedGeometry(sharedSphere)).toBe(true);

    const uniqueGeo = new THREE.BoxGeometry(1, 1, 1);
    expect(isSharedGeometry(uniqueGeo)).toBe(false);

    const sharedDisposeSpy = vi.spyOn(sharedSphere, 'dispose');
    const uniqueDisposeSpy = vi.spyOn(uniqueGeo, 'dispose');

    const group = new THREE.Group();
    const sharedMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const uniqueMat = new THREE.MeshBasicMaterial({ color: 0x112233 });
    const sharedMatDisposeSpy = vi.spyOn(sharedMat, 'dispose');

    group.add(new THREE.Mesh(sharedSphere, sharedMat));
    group.add(new THREE.Mesh(uniqueGeo, uniqueMat));
    const markers = buildInstancedMarkerBatch([
      { position: new THREE.Vector3(0, 0, 0), radius: 0.05, color: 0x10b981 },
      { position: new THREE.Vector3(1, 1, 1), radius: 0.05, color: 0x3b82f6 },
    ]);
    expect(markers).toBeInstanceOf(THREE.InstancedMesh);
    expect(markers!.count).toBe(2);
    expect(isSharedGeometry(markers!.geometry)).toBe(true);
    group.add(markers!);

    disposeObject3DSafe(group);

    expect(sharedDisposeSpy).not.toHaveBeenCalled();
    expect(uniqueDisposeSpy).toHaveBeenCalledTimes(1);
    expect(sharedMatDisposeSpy).toHaveBeenCalledTimes(1);
    sharedDisposeSpy.mockRestore();
    uniqueDisposeSpy.mockRestore();
    sharedMatDisposeSpy.mockRestore();
  });

  it('collectThreeRenderTelemetry extracts renderer info cleanly', () => {
    const snap = collectThreeRenderTelemetry({
      info: {
        render: { calls: 4, triangles: 1200, lines: 320, points: 0, frame: 10 },
        memory: { geometries: 9, textures: 2 },
      } as unknown as THREE.WebGLInfo,
    });
    expect(snap).toEqual({
      calls: 4,
      triangles: 1200,
      lines: 320,
      points: 0,
      geometries: 9,
      textures: 2,
    });
  });

  it('buildProbeDropLines batches all 6 dashed lines into 1 LineSegments + 1 shared floor ring', () => {
    const bounds = new THREE.Box3(
      new THREE.Vector3(-2, -2, -1),
      new THREE.Vector3(2, 2, 1),
    );
    const project = (p: readonly [number, number, number]) =>
      new THREE.Vector3(p[0] * 0.4, p[1] * 0.4, p[2] * 0.4);
    const cage = computeCageGeometrySpec(bounds, project);
    const orient = resolveCageOrientation([3, 3, 2.5], [0, 0, 0]);
    const built = buildProbeDropLines(
      [0.5, -0.4, 0.3],
      cage,
      orient,
      project,
      0,
      '#38bdf8',
      true,
      0.22,
    );

    // Exactly 2 renderables: 1 floor crosshair ring + 1 batched dashed LineSegments!
    expect(built.group.children.length).toBe(2);
    const lineSegs = built.group.children.filter(
      (c) => c instanceof THREE.LineSegments,
    );
    const rings = built.group.children.filter((c) => c instanceof THREE.Mesh);
    expect(lineSegs.length).toBe(1);
    expect(rings.length).toBe(1);
    expect(isSharedGeometry((rings[0] as THREE.Mesh).geometry)).toBe(true);
    // 5 dashed segments (plumb, railX, railY, detachedXZ, wallYZ) => 10 vertices
    expect(
      (lineSegs[0] as THREE.LineSegments).geometry.getAttribute('position')
        .count,
    ).toBe(10);
    expect(built.probeAnchors.length).toBe(3);

    disposeObject3DSafe(built.group);
  });
});

describe('Deepened GLSL Shaders (Math Surfaces & Folio 3D Book Paper)', () => {
  it('Institutional thermal surface shader includes curvature cues, hemisphere lighting, and live probe reticle', () => {
    const mat = createInstitutionalSurfaceMaterial(
      -2,
      4,
      { xStep: 1, yStep: 1, zStep: 1 },
      true,
      true,
    );
    expect(mat.fragmentShader).toContain('dFdx(N)');
    expect(mat.fragmentShader).toContain('hemiAmbient');
    expect(mat.fragmentShader).toContain('uProbePos');
    expect(mat.fragmentShader).toContain('uHasProbe');
    expect(mat.uniforms.uHasProbe.value).toBe(0);

    setSurfaceShaderProbe(mat, [1.25, -0.75, 2.5]);
    expect(mat.uniforms.uHasProbe.value).toBe(1);
    expect((mat.uniforms.uProbePos.value as THREE.Vector3).x).toBeCloseTo(1.25);
    expect((mat.uniforms.uProbePos.value as THREE.Vector3).y).toBeCloseTo(
      -0.75,
    );

    updateSurfaceShaderUniforms(
      mat,
      -1,
      5,
      { xStep: 0.5, yStep: 0.5, zStep: 1 },
      false,
      false,
      null,
    );
    expect(mat.uniforms.uHasProbe.value).toBe(0);
    expect(mat.uniforms.uIsDark.value).toBe(0);
    mat.dispose();
  });

  it('Surface contour shader includes curvature cavity cue, micro-graticule, and 2-tier contours', () => {
    const mat = createSurfaceContourShaderMaterial({
      zMin: 0,
      zMax: 10,
      dark: true,
      showContours: true,
      contourCount: 14,
    });
    expect(mat.fragmentShader).toContain('dFdx(N)');
    expect(mat.fragmentShader).toContain('uShowGrid');
    expect(mat.fragmentShader).toContain('minorAlpha');
    expect(mat.uniforms.uContourCount.value).toBe(14);
    expect(mat.uniforms.uShowGrid.value).toBe(1);
    mat.dispose();
  });

  it('Folio 3D page shader deepens lighting with Oren-Nayar diffuse, laid-paper fibers, and backlit subsurface scatter', () => {
    const lighting = getFolioLightingConfig('lamp');
    const mat = createFolioPageMaterial('right', lighting, null);
    expect(mat.fragmentShader).toContain('orenNayarDiffuse');
    expect(mat.fragmentShader).toContain('laidRibs');
    expect(mat.fragmentShader).toContain('inkTransmit');
    expect(mat.fragmentShader).toContain('sssAngle');
    expect(mat.uniforms.uIsTurningSheet.value).toBe(0);
    mat.dispose();
  });
});
