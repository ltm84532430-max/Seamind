import { useEffect, useRef, useState } from 'react';
import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { MeshData } from '../solvers/surface-analysis';
import type { Vec3, Point2 } from '../solvers/multivariable';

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
}
const v = (p: Vec3) => new T.Vector3(...p);
function clear(group: T.Object3D) {
  group.traverse((obj) => {
    if (
      obj instanceof T.Mesh ||
      obj instanceof T.Line ||
      obj instanceof T.Sprite
    ) {
      if (obj instanceof T.InstancedMesh) obj.dispose();
      if (!(obj instanceof T.Sprite)) obj.geometry.dispose();
      obj.material.map?.dispose();
      obj.material.dispose();
    }
  });
  group.clear();
}
function label(text: string, color: string) {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.font = 'bold 58px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, 48, 48);
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  const sprite = new T.Sprite(new T.SpriteMaterial({ map }));
  sprite.scale.setScalar(0.11);
  return sprite;
}
function createView(host: HTMLDivElement, pick: Props['onPick']) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.localClippingEnabled = true;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const canvas = renderer.domElement;
  host.appendChild(canvas);
  const scene = new T.Scene(),
    base = new T.Group(),
    overlay = new T.Group();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
  camera.up.set(0, 0, 1);
  camera.position.set(3.4, -5.2, 5.3);
  const controls = new OrbitControls(camera, canvas);
  controls.minZoom = 0.18;
  controls.maxZoom = 40;
  controls.update();
  controls.saveState();
  const sun = new T.DirectionalLight(0xffffff, 1.65);
  sun.position.set(2, -3, 6);
  scene.add(
    new T.HemisphereLight(0xffffff, 0xe0edff, 1.85),
    sun,
    base,
    overlay,
  );
  let frame = 0;
  function render() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      renderer.render(scene, camera);
    });
  }
  const resize = new ResizeObserver(() => {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    const r = 1.96 / Math.min(w, h);
    camera.left = -w * r;
    camera.right = w * r;
    camera.top = h * r;
    camera.bottom = -h * r;
    camera.updateProjectionMatrix();
    render();
  });
  resize.observe(host);
  controls.addEventListener('change', render);
  let target: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial> | undefined,
    origin = new T.Vector3();
  let clipping: T.Plane | undefined;
  function clip(plane: Props['clip']) {
    if (!target) return;
    // Plane in the plotted space after centering and nonuniform Z scaling.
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
  const scale = new T.Vector3(1, 1, 1);
  const project = (p: Vec3) => v(p).sub(origin).multiply(scale);
  const down = new T.Vector2();
  function start(e: PointerEvent) {
    down.set(e.clientX, e.clientY);
  }
  function end(e: PointerEvent) {
    if (
      !target ||
      e.button !== 0 ||
      Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4
    )
      return;
    const box = canvas.getBoundingClientRect();
    const ray = new T.Raycaster();
    ray.setFromCamera(
      new T.Vector2(
        ((e.clientX - box.left) / box.width) * 2 - 1,
        1 - ((e.clientY - box.top) / box.height) * 2,
      ),
      camera,
    );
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
  canvas.addEventListener('pointerup', end);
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
    clear(base);
    const geo = new T.BufferGeometry();
    const bounds = new T.Box3(),
      p = new T.Vector3();
    for (const i of mesh.indices)
      bounds.expandByPoint(p.fromArray(mesh.positions, i * 3));
    if (mesh.rangeZ) [bounds.min.z, bounds.max.z] = mesh.rangeZ;
    origin = bounds.getCenter(new T.Vector3());
    const size = bounds.getSize(new T.Vector3()),
      span = Math.max(size.x, size.y, 1e-10);
    const sz =
      stretch ||
      (graph ? Math.min(1, (0.65 * span) / Math.max(size.z, 1e-10)) : 1);
    scale.set(1, 1, sz).multiplyScalar(2 / Math.max(span, size.z * sz));
    const shade = new T.Color();
    const positions = new Float32Array(mesh.positions.length),
      colors = new Float32Array(positions.length);
    const ramp = ['#324d9b', '#207dae', '#1caba5', '#82ca9a', '#f4c45b'].map(
      (c) => new T.Color(c),
    );
    function update(values: Float32Array) {
      for (let i = 0; i < positions.length; i += 3) {
        p.fromArray(values, i);
        const t = T.MathUtils.clamp(
          ((p.z - bounds.min.z) / Math.max(size.z, 1e-10)) * 4,
          0,
          4,
        );
        const band = Math.min(3, Math.floor(t));
        shade
          .copy(ramp[band])
          .lerp(ramp[band + 1], t - band)
          .toArray(colors, i);
        p.sub(origin).multiply(scale).toArray(positions, i);
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingSphere();
    }
    geo.setAttribute('position', new T.BufferAttribute(positions, 3));
    geo.setAttribute('color', new T.BufferAttribute(colors, 3));
    if (mesh.uv) geo.setAttribute('uv', new T.BufferAttribute(mesh.uv, 2));
    geo.setIndex(new T.BufferAttribute(mesh.indices, 1));
    update(mesh.positions);
    if (mesh.rangeZ) series = { indices: mesh.indices, stretch, update, sz };
    target = new T.Mesh(
      geo,
      new T.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.85,
        side: T.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
    );
    base.add(target);
    const grid = new T.GridHelper(2.65, 16, 0x91a3b2, 0xb9c5cf);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = (-size.z * scale.z) / 2 - 0.05;
    grid.material.transparent = true;
    grid.material.opacity = 0.38;
    base.add(grid);
    const axes = ['#d95147', '#138964', '#397ce1'];
    const anchor = new T.Vector3(-1.14, -1.14, grid.position.z);
    axes.forEach((color, i) => {
      const dir = new T.Vector3().setComponent(i, 1);
      const length = i === 2 ? Math.max(1.4, size.z * scale.z + 0.18) : 2.28;
      base.add(new T.ArrowHelper(dir, anchor, length, color, 0.055, 0.025));
      const tag = label('XYZ'[i], color);
      tag.position.copy(anchor).addScaledVector(dir, length + 0.06);
      base.add(tag);
    });
    render();
    return sz;
  }
  function decorate(o: Overlay) {
    clear(overlay);
    for (const { points, color, dashed } of o.lines) {
      if (!points.length) continue;
      const mat = dashed
        ? new T.LineDashedMaterial({ color, dashSize: 0.04, gapSize: 0.023 })
        : new T.LineBasicMaterial({ color });
      const line = new T.LineSegments(
        new T.BufferGeometry().setFromPoints(points.map(project)),
        mat,
      );
      if (dashed) line.computeLineDistances();
      overlay.add(line);
      // Occluded segments remain legible as a muted trace, including the back of a closed solid.
      const ghost = new T.LineSegments(
        line.geometry,
        new T.LineBasicMaterial({
          color,
          transparent: true,
          opacity: 0.35,
          depthWrite: false,
          depthFunc: T.GreaterDepth,
        }),
      );
      overlay.add(ghost);
      // A brighter continuous stroke for sections, still occluded by the surface.
      if (!dashed && points.length <= 800) {
        const bars = new T.InstancedMesh(
          new T.CylinderGeometry(0.005, 0.005, 1, 6),
          new T.MeshBasicMaterial({ color }),
          Math.floor(points.length / 2),
        );
        const transform = new T.Object3D(),
          axis = new T.Vector3(0, 1, 0);
        for (let i = 0; i < points.length; i += 2) {
          const a = project(points[i]),
            b = project(points[i + 1]),
            dir = b.clone().sub(a);
          transform.position.lerpVectors(a, b, 0.5);
          transform.scale.y = dir.length();
          transform.quaternion.setFromUnitVectors(axis, dir.normalize());
          transform.updateMatrix();
          bars.setMatrixAt(i / 2, transform.matrix);
        }
        overlay.add(bars);
      }
    }
    if (o.point) {
      const center = project(o.point);
      const dot = new T.Mesh(
        new T.SphereGeometry(0.027, 20, 14),
        new T.MeshBasicMaterial({ color: 0xfffdf6, depthTest: false }),
      );
      dot.position.copy(center);
      dot.renderOrder = 5;
      overlay.add(dot);
      const ring = new T.Mesh(
        new T.SphereGeometry(0.04, 20, 14),
        new T.MeshBasicMaterial({ color: 0x202e42, depthTest: false }),
      );
      ring.position.copy(center);
      ring.renderOrder = 4;
      overlay.add(ring);
      if (o.plane) {
        const plane = new T.Mesh(
          new T.PlaneGeometry(0.87, 0.87),
          new T.MeshBasicMaterial({
            side: T.DoubleSide,
            color: 0xffcb6b,
            transparent: true,
            opacity: 0.5,
            depthWrite: false,
          }),
        );
        plane.position.copy(center);
        plane.quaternion.setFromUnitVectors(
          new T.Vector3(0, 0, 1),
          v(o.plane).divide(scale).normalize(),
        );
        overlay.add(plane);
      }
      for (const arrow of o.arrows) {
        const dir = v(arrow.direction).multiply(scale).normalize();
        if (dir.lengthSq())
          overlay.add(
            new T.ArrowHelper(dir, center, 0.55, arrow.color, 0.075, 0.042),
          );
      }
    }
    if (o.patch) {
      const patch = o.patch,
        geo = new T.BufferGeometry();
      const pts = new Float32Array(patch.positions.length),
        colors = new Float32Array(pts.length);
      const max = Math.max(1e-12, ...patch.errors);
      patch.errors.forEach((e, i) => {
        new T.Vector3()
          .fromArray(patch.positions, 3 * i)
          .sub(origin)
          .multiply(scale)
          .toArray(pts, 3 * i);
        new T.Color('#dff5bc')
          .lerp(new T.Color('#dd3348'), e / max)
          .toArray(colors, 3 * i);
      });
      geo.setAttribute('position', new T.BufferAttribute(pts, 3));
      geo.setAttribute('color', new T.BufferAttribute(colors, 3));
      geo.setIndex(new T.BufferAttribute(patch.indices, 1));
      overlay.add(
        new T.Mesh(
          geo,
          new T.MeshBasicMaterial({
            side: T.DoubleSide,
            vertexColors: true,
            transparent: true,
            opacity: 0.76,
            depthTest: false,
            depthWrite: false,
          }),
        ),
      );
    }
    // Keep the cross-section stroke visible on the cut, allowing for float32 roundoff.
    if (clipping) {
      const plane = clipping.clone();
      plane.constant += 0.006;
      overlay.traverse((obj) => {
        if (obj instanceof T.Mesh || obj instanceof T.Line)
          obj.material.clippingPlanes = [plane];
      });
    }
    render();
  }
  return {
    show,
    clip,
    decorate,
    reset: () => controls.reset(),
    dispose() {
      resize.disconnect();
      controls.dispose();
      cancelAnimationFrame(frame);
      canvas.removeEventListener('pointerdown', start);
      canvas.removeEventListener('pointerup', end);
      clear(base);
      clear(overlay);
      renderer.dispose();
      canvas.remove();
    },
  };
}
export function SurfaceAnalysisViewport({
  clip,
  mesh,
  overlay,
  onPick,
  graph,
}: Props) {
  const host = useRef<HTMLDivElement>(null),
    view = useRef<ReturnType<typeof createView> | null>(null);
  const callback = useRef(onPick);
  callback.current = onPick;
  const [stretch, setStretch] = useState(0),
    [sz, setSz] = useState(1),
    [error, setError] = useState(false);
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
    if (mesh && overlay) view.current?.decorate(overlay);
  }, [overlay, mesh, graph, stretch, clip]);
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
        <div className="msa-camera">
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
      )}
    </>
  );
}
