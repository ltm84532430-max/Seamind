import { StageTools } from '../presentation/InstrumentStage';
import { useEffect, useRef, useState } from 'react';
import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { MeshData } from '../solvers/surface-analysis';
import type { Vec3, Point2 } from '../solvers/multivariable';
import { projectToScreen } from './three-hud-labels';
import {
  buildInstitutionalCage,
  buildProbeDropLines,
  cageOrientationKey,
  computeCageGeometrySpec,
  resolveCageOrientation,
  type CageGeometrySpec,
  type CageHudAnchor,
  type CageOrientation,
} from './surface-cage';
import {
  buildEmbeddedSliceAssembly,
  computeSliceWallStandoff,
  type EmbeddedSliceMode,
  type EmbeddedSliceSpec,
  type EmbeddedWallHitTarget,
} from './surface-embedded-slice';
import {
  createInstitutionalSurfaceMaterial,
  updateSurfaceShaderUniforms,
} from './surface-shader';

export type { EmbeddedSliceMode, EmbeddedSliceSpec };

export interface Lines {
  points: Vec3[];
  color: string;
  dashed?: boolean;
}
export interface Overlay {
  point: Vec3 | null;
  lines: Lines[];
  arrows: { direction: Vec3; color: string }[];
  plane: Vec3 | null;
  patch?: MeshData & { errors: number[] };
}
interface Props {
  clip?: [number, number, number, number];
  mesh: MeshData | undefined;
  overlay: Overlay | null;
  onPick: (point: Vec3, uv?: Point2) => void;
  graph: boolean;
  /** Optional Bloomberg-style pure-vector 2D cross-section embedded strictly inside the 3D cage */
  embeddedSlice?: EmbeddedSliceSpec | null;
}

const v = (p: Vec3) => new T.Vector3(...p);

function disposeGroup(group: T.Object3D) {
  group.traverse((obj) => {
    if (
      obj instanceof T.Mesh ||
      obj instanceof T.Line ||
      obj instanceof T.Sprite
    ) {
      if (obj instanceof T.InstancedMesh) obj.dispose();
      if (!(obj instanceof T.Sprite)) obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if ('map' in m && m.map instanceof T.Texture) m.map.dispose();
        m.dispose();
      }
    }
  });
  group.clear();
}

function detectDarkTheme(el: HTMLElement): boolean {
  const root = el.closest('.math-studio-root') as HTMLElement | null;
  const theme = root?.getAttribute('data-theme') ?? '';
  if (theme) return theme === 'dark' || theme === 'navy' || theme === 'purple';
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;
}

function createView(host: HTMLDivElement, pick: Props['onPick']) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.localClippingEnabled = true;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const canvas = renderer.domElement;
  host.appendChild(canvas);

  // Zero-React-overhead crisp HTML HUD overlay layer for monochrome 1-2-5 ticks & hairline markers
  const hudLayer = document.createElement('div');
  hudLayer.className = 'msa-hud-layer';
  hudLayer.setAttribute('aria-hidden', 'true');
  host.appendChild(hudLayer);

  const scene = new T.Scene();
  const base = new T.Group();
  const cageGroup = new T.Group();
  const sliceGroup = new T.Group();
  const dropGroup = new T.Group();
  const overlayGroup = new T.Group();

  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
  camera.up.set(0, 0, 1);
  camera.position.set(3.45, -5.25, 5.2);

  const controls = new OrbitControls(camera, canvas);
  controls.minZoom = 0.18;
  controls.maxZoom = 40;
  controls.update();
  controls.saveState();

  const sun = new T.DirectionalLight(0xffffff, 1.55);
  sun.position.set(2, -3, 6);
  scene.add(
    new T.HemisphereLight(0xffffff, 0xe0edff, 1.75),
    sun,
    cageGroup,
    base,
    sliceGroup,
    dropGroup,
    overlayGroup,
  );

  let isDark = detectDarkTheme(host);
  let target: T.Mesh<T.BufferGeometry, T.ShaderMaterial> | undefined;
  let lastGraph = true;
  let lastBoundsZ: [number, number] = [-1, 1];
  let origin = new T.Vector3();
  const scale = new T.Vector3(1, 1, 1);
  const project = (p: Vec3) => v(p).sub(origin).multiply(scale);
  let clipping: T.Plane | undefined;

  let currentCage: CageGeometrySpec | null = null;
  let currentOrient: CageOrientation = resolveCageOrientation(
    camera.position.toArray() as Vec3,
    controls.target.toArray() as Vec3,
  );
  let currentOrientKey = cageOrientationKey(currentOrient);
  let currentDiagSide = 1;

  let currentOverlay: Overlay | null = null;
  let currentSlice: EmbeddedSliceSpec | null = null;
  let wallHitTarget: EmbeddedWallHitTarget | null = null;
  let wallHovered = false;

  // DOM HUD node pool keyed by anchor id
  let cageAnchors: CageHudAnchor[] = [];
  let probeAnchors: CageHudAnchor[] = [];
  let slopeAnchors: CageHudAnchor[] = [];
  const hudNodes = new Map<string, HTMLSpanElement>();

  function syncHudPool() {
    const all = [...cageAnchors, ...probeAnchors, ...slopeAnchors];
    const activeIds = new Set(all.map((a) => a.id));
    for (const [id, el] of hudNodes.entries()) {
      if (!activeIds.has(id)) {
        el.remove();
        hudNodes.delete(id);
      }
    }
    for (const a of all) {
      let el = hudNodes.get(a.id);
      if (!el) {
        el = document.createElement('span');
        hudLayer.appendChild(el);
        hudNodes.set(a.id, el);
      }
      el.className = `msa-hud-item is-${a.role} is-axis-${a.axis}`;
      if (el.textContent !== a.text) el.textContent = a.text;
      if (a.colorCss) {
        el.style.setProperty('--hud-accent', a.colorCss);
      } else {
        el.style.removeProperty('--hud-accent');
      }
    }
  }

  function updateHudPositions() {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return;

    const pt = { x: 0, y: 0, visible: false };
    const placedTicksByAxis: Record<string, Array<{ x: number; y: number }>> = {
      x: [],
      y: [],
      z: [],
      slope: [],
    };
    const placedProbePos: Array<{ x: number; y: number }> = [];

    // 1. Live probe crosshair markers & editorial axis titles first
    for (const a of [
      ...probeAnchors,
      ...cageAnchors.filter((x) => x.role === 'axis'),
    ]) {
      const el = hudNodes.get(a.id);
      if (!el) continue;
      projectToScreen(a.worldPos, camera, w, h, pt);
      if (!pt.visible) {
        el.style.opacity = '0';
        continue;
      }
      el.style.opacity = '1';
      el.style.transform = `translate3d(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      if (a.role === 'probe' || a.role === 'axis') {
        placedProbePos.push({ x: pt.x, y: pt.y });
      }
    }

    // 2. Numeric 1-2-5 ticks + quiet right-edge secondary slope ticks with de-cluttering
    for (const a of [...cageAnchors, ...slopeAnchors]) {
      if (a.role !== 'tick' && a.role !== 'slopeTick') continue;
      const el = hudNodes.get(a.id);
      if (!el) continue;
      projectToScreen(a.worldPos, camera, w, h, pt);
      if (!pt.visible) {
        el.style.opacity = '0';
        continue;
      }
      const nearProbe = placedProbePos.some(
        (p) => Math.abs(p.x - pt.x) < 38 && Math.abs(p.y - pt.y) < 16,
      );
      if (nearProbe) {
        el.style.opacity = '0';
        continue;
      }
      const list = placedTicksByAxis[a.axis];
      const minGap = a.role === 'slopeTick' ? 18 : 28;
      const tooClose = list.some(
        (p) => Math.hypot(p.x - pt.x, p.y - pt.y) < minGap,
      );
      if (tooClose) {
        el.style.opacity = '0';
        continue;
      }
      list.push({ x: pt.x, y: pt.y });
      el.style.opacity = '1';
      el.style.transform = `translate3d(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
    }
  }

  function rebuildCage() {
    disposeGroup(cageGroup);
    cageAnchors = [];
    if (!currentCage) return;
    const built = buildInstitutionalCage(
      currentCage,
      currentOrient,
      project,
      isDark,
    );
    cageGroup.add(built.group);
    cageAnchors = built.anchors;
  }

  function rebuildDrops() {
    disposeGroup(dropGroup);
    probeAnchors = [];
    if (!currentCage || !currentOverlay?.point) return;
    const activeAxis =
      currentSlice && currentSlice.mode !== 'off' ? currentSlice.axis : null;
    const activeColor =
      currentSlice && currentSlice.mode !== 'off' ? currentSlice.color : null;
    const activeWallStandoff =
      currentSlice &&
      (currentSlice.mode === 'fusion' || currentSlice.mode === 'wall') &&
      (currentSlice.axis === 0 || currentSlice.axis === 1)
        ? computeSliceWallStandoff(currentCage, currentSlice.axis)
        : 0;
    const built = buildProbeDropLines(
      currentOverlay.point,
      currentCage,
      currentOrient,
      project,
      activeAxis,
      activeColor,
      isDark,
      activeWallStandoff,
    );
    dropGroup.add(built.group);
    probeAnchors = built.probeAnchors;
  }

  function rebuildEmbeddedSlice() {
    disposeGroup(sliceGroup);
    wallHitTarget = null;
    slopeAnchors = [];
    wallHovered = false;
    if (!currentCage || !currentSlice || currentSlice.mode === 'off') return;
    const built = buildEmbeddedSliceAssembly(
      currentSlice,
      currentCage,
      currentOrient,
      project,
      camera.position.toArray() as Vec3,
      isDark,
    );
    sliceGroup.add(built.group);
    wallHitTarget = built.hitTarget;
    slopeAnchors = built.slopeAnchors;
  }

  function checkOrientationAutoFlip() {
    if (!currentCage) return;
    const camArr = camera.position.toArray() as Vec3;
    const tgtArr = controls.target.toArray() as Vec3;
    const nextOrient = resolveCageOrientation(camArr, tgtArr);
    const nextKey = cageOrientationKey(nextOrient);

    let nextDiagSide = currentDiagSide;
    if (currentSlice && currentSlice.axis === 2) {
      const rad = (currentSlice.angleDeg * Math.PI) / 180;
      const d = -Math.sin(rad) * camArr[0] + Math.cos(rad) * camArr[1];
      nextDiagSide = d >= 0 ? 1 : -1;
    }

    if (nextKey !== currentOrientKey) {
      currentOrient = nextOrient;
      currentOrientKey = nextKey;
      currentDiagSide = nextDiagSide;
      rebuildCage();
      rebuildDrops();
      rebuildEmbeddedSlice();
      syncHudPool();
    } else if (nextDiagSide !== currentDiagSide) {
      currentDiagSide = nextDiagSide;
      rebuildEmbeddedSlice();
      syncHudPool();
    }
  }

  let frame = 0;
  function render() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      checkOrientationAutoFlip();
      renderer.render(scene, camera);
      updateHudPositions();
    });
  }

  const resize = new ResizeObserver(() => {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    // Generous framing so BOTH the padded 3D cage AND the gap-separated 2D projection plane fit cleanly
    const r = 2.42 / Math.min(w, h);
    camera.left = -w * r;
    camera.right = w * r;
    camera.top = h * r;
    camera.bottom = -h * r;
    camera.updateProjectionMatrix();
    render();
  });
  resize.observe(host);
  controls.addEventListener('change', render);

  // Sync light/dark theme across shader, cage, and pure-vector slice
  const themeRoot = host.closest('.math-studio-root');
  const themeObs = themeRoot
    ? new MutationObserver(() => {
        const nextDark = detectDarkTheme(host);
        if (nextDark !== isDark) {
          isDark = nextDark;
          if (target && currentCage) {
            updateSurfaceShaderUniforms(
              target.material,
              lastBoundsZ[0],
              lastBoundsZ[1],
              {
                xStep: currentCage.ticks.x.step,
                yStep: currentCage.ticks.y.step,
                zStep: currentCage.ticks.z.step,
              },
              isDark,
              lastGraph,
            );
          }
          rebuildCage();
          rebuildDrops();
          rebuildEmbeddedSlice();
          syncHudPool();
          render();
        }
      })
    : null;
  if (themeRoot && themeObs) {
    themeObs.observe(themeRoot, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }

  function clip(plane: Props['clip']) {
    if (!target) return;
    clipping = undefined;
    if (plane) {
      const n = new T.Vector3(plane[0], plane[1], plane[2]);
      clipping = new T.Plane(
        n.clone().divide(scale),
        n.dot(origin) - plane[3],
      ).normalize();
    }
    target.material.clippingPlanes = clipping ? [clipping] : [];
    render();
  }

  // Raycasting for direct 3D embedded-wall dragging & surface clicking
  const ray = new T.Raycaster();
  const ndc = new T.Vector2();
  const down = new T.Vector2();
  const planeHitPt = new T.Vector3();
  let wallDragging = false;
  let activePointerId: number | null = null;

  function setRayFromEvent(e: PointerEvent) {
    const box = canvas.getBoundingClientRect();
    ndc.set(
      ((e.clientX - box.left) / box.width) * 2 - 1,
      1 - ((e.clientY - box.top) / box.height) * 2,
    );
    ray.setFromCamera(ndc, camera);
  }

  function scrubWallFromRay(e: PointerEvent) {
    if (!wallHitTarget) return;
    setRayFromEvent(e);
    if (!ray.ray.intersectPlane(wallHitTarget.worldPlane, planeHitPt)) return;
    const rel = planeHitPt.clone().sub(wallHitTarget.center);
    const uvX =
      0.5 + rel.dot(wallHitTarget.right) / Math.max(wallHitTarget.width, 1e-6);
    const picked = wallHitTarget.pickAtUvX(uvX);
    if (picked) pick(picked);
  }

  function setWallHover(next: boolean) {
    if (next === wallHovered) return;
    wallHovered = next;
    if (wallHitTarget?.hoverOutline) {
      wallHitTarget.hoverOutline.visible = next;
      render();
    }
  }

  function start(e: PointerEvent) {
    down.set(e.clientX, e.clientY);
    if (e.button !== 0 || !wallHitTarget) return;
    setRayFromEvent(e);
    const hits = ray.intersectObjects(wallHitTarget.meshes, false);
    if (hits.length > 0) {
      // Only hijack drag if the user isn't directly clicking an unobstructed surface point in front of the back wall
      const wallDist = hits[0].distance;
      const surfHits = target
        ? ray
            .intersectObject(target, false)
            .filter(
              ({ point }) =>
                !clipping || clipping.distanceToPoint(point) >= -1e-7,
            )
        : [];
      const surfaceCloser =
        surfHits.length > 0 && surfHits[0].distance < wallDist - 0.02;
      if (surfaceCloser) return;

      wallDragging = true;
      activePointerId = e.pointerId;
      controls.enabled = false;
      setWallHover(true);
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events
      }
      canvas.style.cursor = 'ew-resize';
      const rel = hits[0].point.clone().sub(wallHitTarget.center);
      const uvX =
        0.5 +
        rel.dot(wallHitTarget.right) / Math.max(wallHitTarget.width, 1e-6);
      const picked = wallHitTarget.pickAtUvX(uvX);
      if (picked) pick(picked);
    }
  }

  function move(e: PointerEvent) {
    if (wallDragging) {
      scrubWallFromRay(e);
      return;
    }
    if (!wallHitTarget || e.buttons !== 0) {
      setWallHover(false);
      return;
    }
    setRayFromEvent(e);
    const hits = ray.intersectObjects(wallHitTarget.meshes, false);
    if (hits.length > 0) {
      const wallDist = hits[0].distance;
      const surfHits = target
        ? ray
            .intersectObject(target, false)
            .filter(
              ({ point }) =>
                !clipping || clipping.distanceToPoint(point) >= -1e-7,
            )
        : [];
      const hovered =
        surfHits.length === 0 || wallDist <= surfHits[0].distance + 0.02;
      canvas.style.cursor = hovered ? 'ew-resize' : 'crosshair';
      setWallHover(hovered);
    } else {
      canvas.style.cursor = 'crosshair';
      setWallHover(false);
    }
  }

  function end(e: PointerEvent) {
    if (wallDragging) {
      wallDragging = false;
      controls.enabled = true;
      setWallHover(false);
      if (activePointerId !== null) {
        try {
          canvas.releasePointerCapture(activePointerId);
        } catch {
          // ignore
        }
        activePointerId = null;
      }
      canvas.style.cursor = 'crosshair';
      return;
    }
    if (
      !target ||
      e.button !== 0 ||
      Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4
    )
      return;
    setRayFromEvent(e);
    const hit = ray
      .intersectObject(target, false)
      .find(
        ({ point }) => !clipping || clipping.distanceToPoint(point) >= -1e-7,
      );
    if (hit)
      pick(
        hit.point.divide(scale).add(origin).toArray() as Vec3,
        hit.uv?.toArray() as Point2 | undefined,
      );
  }

  canvas.addEventListener('pointerdown', start);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  let series:
    | {
        indices: MeshData['indices'];
        stretch: number;
        update: (p: Float32Array) => void;
        sz: number;
      }
    | undefined;

  function show(mesh: MeshData, graph: boolean, stretch: number) {
    if (
      series &&
      series.indices === mesh.indices &&
      series.stretch === stretch
    ) {
      series.update(mesh.positions);
      render();
      return series.sz;
    }
    series = undefined;
    lastGraph = graph;
    disposeGroup(base);

    const geo = new T.BufferGeometry();
    const bounds = new T.Box3();
    const p = new T.Vector3();
    for (const i of mesh.indices)
      bounds.expandByPoint(p.fromArray(mesh.positions, i * 3));
    if (mesh.rangeZ) [bounds.min.z, bounds.max.z] = mesh.rangeZ;
    lastBoundsZ = [bounds.min.z, bounds.max.z];
    origin = bounds.getCenter(new T.Vector3());
    const size = bounds.getSize(new T.Vector3());
    const span = Math.max(size.x, size.y, 1e-10);
    const sz =
      stretch ||
      (graph ? Math.min(1, (0.65 * span) / Math.max(size.z, 1e-10)) : 1);
    scale.set(1, 1, sz).multiplyScalar(2 / Math.max(span, size.z * sz));

    const positions = new Float32Array(mesh.positions.length);
    const mathPositions = new Float32Array(mesh.positions.length);

    function update(values: Float32Array) {
      mathPositions.set(values);
      for (let i = 0; i < positions.length; i += 3) {
        p.fromArray(values, i);
        p.sub(origin).multiply(scale).toArray(positions, i);
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.aMathPos.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
    }

    geo.setAttribute('position', new T.BufferAttribute(positions, 3));
    geo.setAttribute('aMathPos', new T.BufferAttribute(mathPositions, 3));
    if (mesh.uv) geo.setAttribute('uv', new T.BufferAttribute(mesh.uv, 2));
    geo.setIndex(new T.BufferAttribute(mesh.indices, 1));
    update(mesh.positions);
    if (mesh.rangeZ) series = { indices: mesh.indices, stretch, update, sz };

    // Build data-aligned institutional 3D cage first so shader contour/graticule steps match ticks 1:1
    currentCage = computeCageGeometrySpec(bounds, project);
    const material = createInstitutionalSurfaceMaterial(
      bounds.min.z,
      bounds.max.z,
      {
        xStep: currentCage.ticks.x.step,
        yStep: currentCage.ticks.y.step,
        zStep: currentCage.ticks.z.step,
      },
      isDark,
      graph,
    );
    if (clipping) material.clippingPlanes = [clipping];
    target = new T.Mesh(geo, material);
    base.add(target);

    currentOrient = resolveCageOrientation(
      camera.position.toArray() as Vec3,
      controls.target.toArray() as Vec3,
    );
    currentOrientKey = cageOrientationKey(currentOrient);
    rebuildCage();
    rebuildDrops();
    rebuildEmbeddedSlice();
    syncHudPool();
    render();
    return sz;
  }

  function decorate(o: Overlay, slice?: EmbeddedSliceSpec | null) {
    currentOverlay = o;
    currentSlice = slice ?? null;
    disposeGroup(overlayGroup);

    const activeSliceColor =
      slice && slice.mode !== 'off' ? slice.color.toLowerCase() : null;

    for (const { points, color, dashed } of o.lines) {
      if (!points.length) continue;
      // Establish clear visual hierarchy: dim inactive orthogonal curves & tangents so active slice leads
      const isSpecialLine =
        color.toLowerCase() === '#ef336c' || color.toLowerCase() === '#e34226';
      const isSecondaryCurve =
        activeSliceColor !== null &&
        !isSpecialLine &&
        color.toLowerCase() !== activeSliceColor;
      const opacity = isSecondaryCurve
        ? dashed
          ? 0.26
          : 0.32
        : dashed
          ? 0.88
          : 0.96;

      const mat = dashed
        ? new T.LineDashedMaterial({
            color,
            dashSize: 0.036,
            gapSize: 0.022,
            transparent: true,
            opacity,
            depthWrite: false,
          })
        : new T.LineBasicMaterial({
            color,
            transparent: opacity < 0.99,
            opacity,
          });
      const line = new T.LineSegments(
        new T.BufferGeometry().setFromPoints(points.map(project)),
        mat,
      );
      if (dashed) line.computeLineDistances();
      overlayGroup.add(line);

      const ghost = new T.LineSegments(
        line.geometry,
        new T.LineBasicMaterial({
          color,
          transparent: true,
          opacity: isSecondaryCurve ? 0.14 : 0.28,
          depthWrite: false,
          depthFunc: T.GreaterDepth,
        }),
      );
      overlayGroup.add(ghost);

      // Sleek vector spine for the primary active curve (restrained radius — never chunky plastic)
      if (!dashed && !isSecondaryCurve && points.length <= 800) {
        const bars = new T.InstancedMesh(
          new T.CylinderGeometry(0.0042, 0.0042, 1, 6),
          new T.MeshBasicMaterial({ color }),
          Math.floor(points.length / 2),
        );
        const transform = new T.Object3D();
        const axis = new T.Vector3(0, 1, 0);
        for (let i = 0; i < points.length; i += 2) {
          const a = project(points[i]);
          const b = project(points[i + 1]);
          const dir = b.clone().sub(a);
          const len = dir.length();
          if (len < 1e-7) {
            transform.scale.set(0, 0, 0);
          } else {
            transform.position.lerpVectors(a, b, 0.5);
            transform.scale.set(1, len, 1);
            transform.quaternion.setFromUnitVectors(
              axis,
              dir.divideScalar(len),
            );
          }
          transform.updateMatrix();
          bars.setMatrixAt(i / 2, transform.matrix);
        }
        overlayGroup.add(bars);
      }
    }

    if (o.point) {
      const center = project(o.point);
      const dot = new T.Mesh(
        new T.SphereGeometry(0.021, 18, 14),
        new T.MeshBasicMaterial({ color: 0xfafbfd, depthTest: false }),
      );
      dot.position.copy(center);
      dot.renderOrder = 6;
      overlayGroup.add(dot);
      const ring = new T.Mesh(
        new T.SphereGeometry(0.031, 18, 14),
        new T.MeshBasicMaterial({ color: 0x17202b, depthTest: false }),
      );
      ring.position.copy(center);
      ring.renderOrder = 5;
      overlayGroup.add(ring);

      if (o.plane) {
        const plane = new T.Mesh(
          new T.PlaneGeometry(0.84, 0.84),
          new T.MeshBasicMaterial({
            side: T.DoubleSide,
            color: 0xd9b45b,
            transparent: true,
            opacity: 0.28,
            depthWrite: false,
          }),
        );
        plane.position.copy(center);
        plane.quaternion.setFromUnitVectors(
          new T.Vector3(0, 0, 1),
          v(o.plane).divide(scale).normalize(),
        );
        overlayGroup.add(plane);
      }
      for (const arrow of o.arrows) {
        const dir = v(arrow.direction).multiply(scale).normalize();
        const arrowColor =
          arrow.color.toLowerCase() === '#e2e8f0'
            ? isDark
              ? '#f1f5f9'
              : '#1e293b'
            : arrow.color;
        if (dir.lengthSq())
          overlayGroup.add(
            new T.ArrowHelper(dir, center, 0.46, arrowColor, 0.06, 0.03),
          );
      }
    }

    if (o.patch) {
      const patch = o.patch;
      const geo = new T.BufferGeometry();
      const pts = new Float32Array(patch.positions.length);
      const colors = new Float32Array(pts.length);
      const max = Math.max(1e-12, ...patch.errors);
      patch.errors.forEach((e, i) => {
        new T.Vector3()
          .fromArray(patch.positions, 3 * i)
          .sub(origin)
          .multiply(scale)
          .toArray(pts, 3 * i);
        new T.Color('#c7ddb5')
          .lerp(new T.Color('#c94052'), e / max)
          .toArray(colors, 3 * i);
      });
      geo.setAttribute('position', new T.BufferAttribute(pts, 3));
      geo.setAttribute('color', new T.BufferAttribute(colors, 3));
      geo.setIndex(new T.BufferAttribute(patch.indices, 1));
      overlayGroup.add(
        new T.Mesh(
          geo,
          new T.MeshBasicMaterial({
            side: T.DoubleSide,
            vertexColors: true,
            transparent: true,
            opacity: 0.72,
            depthTest: false,
            depthWrite: false,
          }),
        ),
      );
    }

    if (clipping) {
      const plane = clipping.clone();
      plane.constant += 0.006;
      overlayGroup.traverse((obj) => {
        if (obj instanceof T.Mesh || obj instanceof T.Line)
          obj.material.clippingPlanes = [plane];
      });
    }

    rebuildDrops();
    rebuildEmbeddedSlice();
    syncHudPool();
    render();
  }

  return {
    show,
    clip,
    decorate,
    reset: () => controls.reset(),
    dispose() {
      resize.disconnect();
      themeObs?.disconnect();
      controls.dispose();
      cancelAnimationFrame(frame);
      canvas.removeEventListener('pointerdown', start);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', end);
      canvas.removeEventListener('pointercancel', end);
      disposeGroup(base);
      disposeGroup(cageGroup);
      disposeGroup(sliceGroup);
      disposeGroup(dropGroup);
      disposeGroup(overlayGroup);
      renderer.dispose();
      canvas.remove();
      hudLayer.remove();
    },
  };
}

export function SurfaceAnalysisViewport({
  clip,
  mesh,
  overlay,
  onPick,
  graph,
  embeddedSlice,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<ReturnType<typeof createView> | null>(null);
  const callback = useRef(onPick);
  callback.current = onPick;
  const [stretch, setStretch] = useState(0);
  const [sz, setSz] = useState(1);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!host.current) return;
    try {
      view.current = createView(host.current, (p, uv) =>
        callback.current(p, uv),
      );
    } catch {
      setError(true);
    }
    return () => {
      view.current?.dispose();
      view.current = null;
    };
  }, []);

  useEffect(() => {
    if (view.current && mesh) setSz(view.current.show(mesh, graph, stretch));
  }, [mesh, graph, stretch]);

  useEffect(() => {
    if (mesh) view.current?.clip(clip);
  }, [clip, mesh, graph, stretch]);

  useEffect(() => {
    if (mesh && overlay) view.current?.decorate(overlay, embeddedSlice);
  }, [overlay, embeddedSlice, mesh, graph, stretch, clip]);

  return (
    <>
      <div
        className="msa-canvas"
        style={{ visibility: mesh && overlay ? undefined : 'hidden' }}
        ref={host}
      >
        {error && <span>WebGL 不可用，仍可在左栏查看数值</span>}
      </div>
      {mesh && overlay && (
        <StageTools>
          <div className="msa msa-camera">
            <button type="button" onClick={() => view.current?.reset()}>
              复位
            </button>
            <select
              aria-label="Z 轴显示比例"
              value={stretch}
              onChange={(e) => setStretch(+e.target.value)}
            >
              <option value={0}>自动 Z ×{+sz.toPrecision(3)}</option>
              <option value={1}>等比 1:1</option>
              <option value={0.1}>Z ×0.1</option>
            </select>
          </div>
        </StageTools>
      )}
    </>
  );
}
