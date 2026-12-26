import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import * as THREE from 'three';

export type GizmoAxisId = '+x' | '-x' | '+y' | '-y' | '+z' | '-z';
export type GizmoAxisKey = 'x' | 'y' | 'z';
export type GizmoInteractMode = 'rotate' | 'stretch';
export type GizmoAxisConvention = 'z-up' | 'y-up';

export interface AxisStretchScale {
  x: number;
  y: number;
  z: number;
}

export const DEFAULT_AXIS_STRETCH: AxisStretchScale = { x: 1, y: 1, z: 1 };
export const MIN_AXIS_STRETCH = 0.1;
export const MAX_AXIS_STRETCH = 10.0;

export const BLENDER_AXIS_COLORS: Record<GizmoAxisKey, string> = {
  x: '#e04852',
  y: '#2ea86a',
  z: '#3a7fe8',
};

const AXIS_DEFS: ReadonlyArray<{
  id: GizmoAxisId;
  key: GizmoAxisKey;
  positive: boolean;
  label: string;
  color: string;
}> = [
  {
    id: '+x',
    key: 'x',
    positive: true,
    label: 'X',
    color: BLENDER_AXIS_COLORS.x,
  },
  {
    id: '-x',
    key: 'x',
    positive: false,
    label: '-X',
    color: BLENDER_AXIS_COLORS.x,
  },
  {
    id: '+y',
    key: 'y',
    positive: true,
    label: 'Y',
    color: BLENDER_AXIS_COLORS.y,
  },
  {
    id: '-y',
    key: 'y',
    positive: false,
    label: '-Y',
    color: BLENDER_AXIS_COLORS.y,
  },
  {
    id: '+z',
    key: 'z',
    positive: true,
    label: 'Z',
    color: BLENDER_AXIS_COLORS.z,
  },
  {
    id: '-z',
    key: 'z',
    positive: false,
    label: '-Z',
    color: BLENDER_AXIS_COLORS.z,
  },
];

export function clampAxisStretch(v: number, startScale = 1): number {
  if (!Number.isFinite(v)) return 1;
  // A tall fitted surface can start below the regular manual range.
  if (startScale < MIN_AXIS_STRETCH && v < MIN_AXIS_STRETCH) {
    return Math.max(startScale * 0.1, Number(v.toPrecision(3)));
  }
  return Math.max(
    MIN_AXIS_STRETCH,
    Math.min(MAX_AXIS_STRETCH, Math.round(v * 100) / 100),
  );
}

export function isAxisStretched(scale: AxisStretchScale): boolean {
  return (
    Math.abs(scale.x - 1) > 0.005 ||
    Math.abs(scale.y - 1) > 0.005 ||
    Math.abs(scale.z - 1) > 0.005
  );
}

/**
 * Maps a mathematical axis (+X/-X/+Y/-Y/+Z/-Z) into Three.js world coordinates.
 * Seamind Math Studio 3D uses right-handed mathematical Z-up:
 *   Math (x, y, z) -> World (x, z, -y)
 */
export function mathAxisToWorldVec(
  axis: GizmoAxisId,
  convention: GizmoAxisConvention = 'z-up',
): THREE.Vector3 {
  if (convention === 'y-up') {
    switch (axis) {
      case '+x':
        return new THREE.Vector3(1, 0, 0);
      case '-x':
        return new THREE.Vector3(-1, 0, 0);
      case '+y':
        return new THREE.Vector3(0, 1, 0);
      case '-y':
        return new THREE.Vector3(0, -1, 0);
      case '+z':
        return new THREE.Vector3(0, 0, 1);
      case '-z':
        return new THREE.Vector3(0, 0, -1);
    }
  }
  switch (axis) {
    case '+x':
      return new THREE.Vector3(1, 0, 0);
    case '-x':
      return new THREE.Vector3(-1, 0, 0);
    case '+y':
      return new THREE.Vector3(0, 0, -1);
    case '-y':
      return new THREE.Vector3(0, 0, 1);
    case '+z':
      return new THREE.Vector3(0, 1, 0);
    case '-z':
      return new THREE.Vector3(0, -1, 0);
  }
}

/**
 * Converts mathematical axis stretch factors (X, Y, Z) into Three.js world-space
 * Group scale tuple [worldX, worldY, worldZ].
 */
export function axisStretchToWorldScale(
  scale: AxisStretchScale,
  convention: GizmoAxisConvention = 'z-up',
): [number, number, number] {
  return convention === 'z-up'
    ? [scale.x, scale.z, scale.y]
    : [scale.x, scale.y, scale.z];
}

/**
 * Computes the Blender-style camera snap position when clicking an axis ball.
 * Preserves current orbit distance, flips to the opposite pole if already aligned,
 * and applies a microscopic horizontal epsilon on vertical poles to prevent gimbal lock.
 */
export function computeSnapCameraPosition(
  currentPos: THREE.Vector3,
  target: THREE.Vector3,
  axis: GizmoAxisId,
  convention: GizmoAxisConvention = 'z-up',
): THREE.Vector3 {
  const offset = currentPos.clone().sub(target);
  const dist = Math.max(0.5, offset.length());
  const curDir = offset.clone().normalize();
  const desiredDir = mathAxisToWorldVec(axis, convention);

  // Blender signature behavior: clicking the active viewing axis flips to opposite side
  if (curDir.dot(desiredDir) > 0.985) {
    desiredDir.negate();
  }

  // Prevent exact OrbitControls pole singularity when looking straight down World ±Y
  if (Math.abs(desiredDir.y) > 0.999) {
    desiredDir.z = desiredDir.y > 0 ? 0.002 : -0.002;
    desiredDir.normalize();
  }

  return target.clone().addScaledVector(desiredDir, dist);
}

/**
 * Applies Blender-style spherical trackball orbit delta from dragging the gizmo sphere.
 */
export function computeOrbitDeltaPosition(
  currentPos: THREE.Vector3,
  target: THREE.Vector3,
  deltaX: number,
  deltaY: number,
  sensitivity = 0.0115,
): THREE.Vector3 {
  const offset = currentPos.clone().sub(target);
  const spherical = new THREE.Spherical().setFromVector3(offset);
  spherical.theta -= deltaX * sensitivity;
  spherical.phi = Math.max(
    0.04,
    Math.min(Math.PI - 0.04, spherical.phi - deltaY * sensitivity),
  );
  spherical.makeSafe();
  offset.setFromSpherical(spherical);
  return target.clone().add(offset);
}

export interface InSceneScaleGizmoHandleMeta {
  axis: GizmoAxisKey;
  worldDir: THREE.Vector3;
}

/**
 * Builds an in-scene 3D Blender Scale Gizmo (Red X / Green Y / Blue Z rods with
 * crisp square cube handles and oversized invisible hit cones for effortless dragging).
 * Mount directly on the Three.js Scene (NOT inside the stretched world group) and
 * scale uniformly by `camDist * 0.145` each frame for constant screen pixel size.
 */
export function buildInSceneScaleGizmo(
  convention: GizmoAxisConvention = 'z-up',
): { group: THREE.Group; hitTargets: THREE.Object3D[] } {
  const group = new THREE.Group();
  group.renderOrder = 999;
  const hitTargets: THREE.Object3D[] = [];

  const axes: ReadonlyArray<{
    axis: GizmoAxisKey;
    dir: THREE.Vector3;
    color: number;
  }> = [
    { axis: 'x', dir: mathAxisToWorldVec('+x', convention), color: 0xe04852 },
    { axis: 'y', dir: mathAxisToWorldVec('+y', convention), color: 0x2ea86a },
    { axis: 'z', dir: mathAxisToWorldVec('+z', convention), color: 0x3a7fe8 },
  ];

  // Crisp white center hub ring
  const hubMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.055, 16, 12),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      depthTest: false,
      transparent: true,
      opacity: 0.9,
    }),
  );
  hubMesh.renderOrder = 1000;
  group.add(hubMesh);

  const up = new THREE.Vector3(0, 1, 0);
  const rodLen = 0.92;

  for (const { axis, dir, color } of axes) {
    const quat = new THREE.Quaternion().setFromUnitVectors(up, dir);

    // Axis shaft
    const rod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.016, rodLen, 10),
      new THREE.MeshBasicMaterial({
        color,
        depthTest: false,
        transparent: true,
        opacity: 0.95,
      }),
    );
    rod.quaternion.copy(quat);
    rod.position.copy(dir).multiplyScalar(rodLen * 0.5);
    rod.renderOrder = 998;
    group.add(rod);

    // Blender iconic square cube scale handle tip
    const cube = new THREE.Mesh(
      new THREE.BoxGeometry(0.145, 0.145, 0.145),
      new THREE.MeshBasicMaterial({
        color,
        depthTest: false,
        transparent: true,
        opacity: 0.98,
      }),
    );
    cube.quaternion.copy(quat);
    cube.position.copy(dir).multiplyScalar(rodLen + 0.05);
    cube.renderOrder = 1001;
    group.add(cube);

    // Crisp subtle wireframe edge outline on cube for high visibility in light & dark themes
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(0.148, 0.148, 0.148)),
      new THREE.LineBasicMaterial({
        color: 0xffffff,
        depthTest: false,
        transparent: true,
        opacity: 0.65,
      }),
    );
    edges.position.copy(cube.position);
    edges.quaternion.copy(cube.quaternion);
    edges.renderOrder = 1002;
    group.add(edges);

    // Generous invisible hit cylinder + box covering rod & cube tip
    const hit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.12, rodLen + 0.28, 8),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hit.quaternion.copy(quat);
    hit.position.copy(dir).multiplyScalar((rodLen + 0.18) * 0.52);
    hit.userData.scaleGizmoHandle = {
      axis,
      worldDir: dir.clone(),
    } satisfies InSceneScaleGizmoHandleMeta;
    group.add(hit);
    hitTargets.push(hit);
  }

  return { group, hitTargets };
}

interface ProjectedAxisHandle {
  id: GizmoAxisId;
  key: GizmoAxisKey;
  positive: boolean;
  label: string;
  color: string;
  sx: number;
  sy: number;
  depth: number; // +1 toward viewer, -1 away from viewer
  dirX: number; // unit screen X from center
  dirY: number; // unit screen Y from center
}

export interface BlenderViewportGizmoProps {
  dark: boolean;
  convention?: GizmoAxisConvention;
  mode: GizmoInteractMode;
  onChangeMode: (mode: GizmoInteractMode) => void;
  axisScale: AxisStretchScale;
  onChangeAxisScale: (next: AxisStretchScale) => void;
  onResetAxisScale: () => void;
  onOrbitDelta: (deltaX: number, deltaY: number) => void;
  onSnapAxis: (axis: GizmoAxisId) => void;
  /**
   * Imperative 60fps orientation sync hook called from the Three.js RAF loop
   * with `camera.quaternion` — zero React re-renders during camera rotation.
   */
  syncRef: React.MutableRefObject<
    ((cameraQuaternion: THREE.Quaternion) => void) | null
  >;
}

const GIZMO_SIZE = 104;
const GIZMO_CENTER = GIZMO_SIZE / 2;
const GIZMO_ARM_RADIUS = 34;

export function BlenderViewportGizmo({
  dark,
  convention = 'z-up',
  mode,
  onChangeMode,
  axisScale,
  onChangeAxisScale,
  onResetAxisScale,
  onOrbitDelta,
  onSnapAxis,
  syncRef,
}: BlenderViewportGizmoProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastQuatRef = useRef(new THREE.Quaternion());
  const handlesRef = useRef<ProjectedAxisHandle[]>([]);
  const hoveredAxisRef = useRef<GizmoAxisId | null>(null);
  const sphereHoverRef = useRef(false);
  const dragStateRef = useRef<{
    pointerId: number;
    kind: 'orbit' | 'stretch';
    axis?: GizmoAxisKey;
    axisScreenX?: number;
    axisScreenY?: number;
    startScale?: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    hitAxisId: GizmoAxisId | null;
  } | null>(null);
  const lastClickRef = useRef<{ axis: GizmoAxisKey; time: number } | null>(
    null,
  );

  const [activeStretchAxis, setActiveStretchAxis] =
    useState<GizmoAxisKey | null>(null);
  const [shiftHeld, setShiftHeld] = useState(false);

  const axisScaleRef = useRef(axisScale);
  axisScaleRef.current = axisScale;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const darkRef = useRef(dark);
  darkRef.current = dark;
  const shiftHeldRef = useRef(shiftHeld);
  shiftHeldRef.current = shiftHeld;

  const paintGizmo = useCallback(
    (camQuat: THREE.Quaternion) => {
      lastQuatRef.current.copy(camQuat);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetPx = Math.round(GIZMO_SIZE * dpr);
      if (canvas.width !== targetPx || canvas.height !== targetPx) {
        canvas.width = targetPx;
        canvas.height = targetPx;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, GIZMO_SIZE, GIZMO_SIZE);

      const invQuat = camQuat.clone().invert();
      const isDark = darkRef.current;
      const isStretchVisual =
        modeRef.current === 'stretch' || shiftHeldRef.current;
      const isHoveringSphere =
        sphereHoverRef.current || dragStateRef.current !== null;

      // 1. Blender translucent hover-reactive orientation sphere backdrop
      ctx.save();
      ctx.beginPath();
      ctx.arc(
        GIZMO_CENTER,
        GIZMO_CENTER,
        GIZMO_ARM_RADIUS + 14,
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = isDark
        ? isHoveringSphere
          ? 'rgba(255, 255, 255, 0.11)'
          : 'rgba(255, 255, 255, 0.045)'
        : isHoveringSphere
          ? 'rgba(15, 23, 42, 0.09)'
          : 'rgba(15, 23, 42, 0.035)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = isDark
        ? isHoveringSphere
          ? 'rgba(255, 255, 255, 0.24)'
          : 'rgba(255, 255, 255, 0.11)'
        : isHoveringSphere
          ? 'rgba(15, 23, 42, 0.22)'
          : 'rgba(15, 23, 42, 0.1)';
      ctx.stroke();

      // Subtle dashed equatorial reference ring when dragging or hovering
      if (isHoveringSphere) {
        ctx.beginPath();
        ctx.setLineDash([2.5, 3]);
        ctx.arc(GIZMO_CENTER, GIZMO_CENTER, GIZMO_ARM_RADIUS, 0, Math.PI * 2);
        ctx.strokeStyle = isDark
          ? 'rgba(255, 255, 255, 0.12)'
          : 'rgba(15, 23, 42, 0.1)';
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();

      // 2. Project all 6 mathematical axes into gizmo camera space and sort back-to-front
      const projected: ProjectedAxisHandle[] = AXIS_DEFS.map((def) => {
        const v = mathAxisToWorldVec(def.id, convention).applyQuaternion(
          invQuat,
        );
        const sx = GIZMO_CENTER + v.x * GIZMO_ARM_RADIUS;
        const sy = GIZMO_CENTER - v.y * GIZMO_ARM_RADIUS;
        const len2d = Math.hypot(v.x, -v.y) || 1;
        return {
          ...def,
          sx,
          sy,
          depth: v.z,
          dirX: v.x / len2d,
          dirY: -v.y / len2d,
        };
      });
      projected.sort((a, b) => a.depth - b.depth);
      handlesRef.current = projected;

      // 3. Draw stems + caps in strict back-to-front painter's order
      const hoveredId = hoveredAxisRef.current;
      for (const h of projected) {
        const isHovered = hoveredId === h.id;
        const isFront = h.depth >= -0.05;
        const baseAlpha = isHovered ? 1 : isFront ? 0.96 : 0.48;

        // Positive axes always get a crisp axis stem from center
        if (h.positive) {
          ctx.save();
          ctx.globalAlpha = isFront ? 0.88 : 0.42;
          ctx.strokeStyle = h.color;
          ctx.lineWidth = isHovered ? 2.2 : 1.65;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(GIZMO_CENTER, GIZMO_CENTER);
          ctx.lineTo(h.sx, h.sy);
          ctx.stroke();
          ctx.restore();
        }

        ctx.save();
        ctx.globalAlpha = baseAlpha;
        const capR = h.positive
          ? isHovered
            ? 10.5
            : 9.2
          : isHovered
            ? 8.5
            : 6.8;

        if (h.positive && isStretchVisual) {
          // Blender scale cube cap (strict crisp square handle for X / Y / Z stretching)
          const half = capR * 0.92;
          ctx.fillStyle = h.color;
          ctx.fillRect(h.sx - half, h.sy - half, half * 2, half * 2);
          ctx.lineWidth = isHovered ? 1.5 : 1;
          ctx.strokeStyle = isDark
            ? 'rgba(255,255,255,0.78)'
            : 'rgba(15,23,42,0.45)';
          ctx.strokeRect(h.sx - half, h.sy - half, half * 2, half * 2);
        } else if (h.positive) {
          // Blender solid orientation circle cap
          ctx.beginPath();
          ctx.arc(h.sx, h.sy, capR, 0, Math.PI * 2);
          ctx.fillStyle = h.color;
          ctx.fill();
          if (isHovered) {
            ctx.lineWidth = 1.4;
            ctx.strokeStyle = '#ffffff';
            ctx.stroke();
          }
        } else {
          // Blender negative pole ring cap
          ctx.beginPath();
          ctx.arc(h.sx, h.sy, capR, 0, Math.PI * 2);
          ctx.fillStyle = isHovered
            ? h.color
            : isDark
              ? 'rgba(20, 24, 30, 0.84)'
              : 'rgba(255, 255, 255, 0.88)';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = h.color;
          ctx.stroke();
        }

        // Crisp axis typography
        if (h.positive || isHovered) {
          ctx.fillStyle = '#ffffff';
          ctx.font = `700 ${h.positive ? 10 : 8.5}px var(--ui-font-mono, system-ui, monospace)`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(h.label, h.sx, h.sy + 0.5);
        }
        ctx.restore();
      }

      // Tiny crisp center pivot dot
      ctx.save();
      ctx.beginPath();
      ctx.arc(GIZMO_CENTER, GIZMO_CENTER, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = isDark
        ? 'rgba(255, 255, 255, 0.55)'
        : 'rgba(15, 23, 42, 0.45)';
      ctx.fill();
      ctx.restore();
    },
    [convention],
  );

  // Register 60fps imperative sync callback
  useEffect(() => {
    syncRef.current = paintGizmo;
    paintGizmo(lastQuatRef.current);
    return () => {
      syncRef.current = null;
    };
  }, [syncRef, paintGizmo]);

  // Repaint when visual mode / dark theme / shift key changes
  useEffect(() => {
    paintGizmo(lastQuatRef.current);
  }, [dark, mode, shiftHeld, paintGizmo]);

  // Track Shift key so users can Shift+Drag any axis ball to stretch even in Rotate mode
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Shift') {
        setShiftHeld(e.shiftKey);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
    };
  }, []);

  const hitTestHandle = (
    clientX: number,
    clientY: number,
  ): ProjectedAxisHandle | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    // Iterate front-to-back so near handles win
    const list = handlesRef.current;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const h = list[i]!;
      const hitR = h.positive ? 12.5 : 10;
      if ((lx - h.sx) ** 2 + (ly - h.sy) ** 2 <= hitR * hitR) {
        return h;
      }
    }
    return null;
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const hit = hitTestHandle(e.clientX, e.clientY);
    const stretchTriggered = Boolean(hit) && (mode === 'stretch' || e.shiftKey);

    dragStateRef.current = {
      pointerId: e.pointerId,
      kind: stretchTriggered ? 'stretch' : 'orbit',
      axis: hit?.key,
      axisScreenX: hit ? (hit.positive ? hit.dirX : -hit.dirX) : 1,
      axisScreenY: hit ? (hit.positive ? hit.dirY : -hit.dirY) : 0,
      startScale: hit ? axisScaleRef.current[hit.key] : 1,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
      hitAxisId: hit?.id ?? null,
    };

    if (stretchTriggered && hit) {
      setActiveStretchAxis(hit.key);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    paintGizmo(lastQuatRef.current);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      const hit = hitTestHandle(e.clientX, e.clientY);
      const nextId = hit?.id ?? null;
      if (hoveredAxisRef.current !== nextId) {
        hoveredAxisRef.current = nextId;
        paintGizmo(lastQuatRef.current);
      }
      return;
    }

    e.stopPropagation();
    const totalDx = e.clientX - drag.startX;
    const totalDy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(totalDx, totalDy) > 3) {
      drag.moved = true;
    }

    if (drag.kind === 'stretch' && drag.axis) {
      // Project pointer delta onto the axis's 2D screen direction (fallback to horizontal drag if axis points straight at camera)
      const ax = drag.axisScreenX ?? 1;
      const ay = drag.axisScreenY ?? 0;
      const proj = totalDx * ax + totalDy * ay;
      const effectiveDelta = Math.abs(proj) > 0.15 ? proj : totalDx;
      const nextVal = clampAxisStretch(
        (drag.startScale ?? 1) * Math.exp(effectiveDelta * 0.011),
        drag.startScale,
      );
      onChangeAxisScale({
        ...axisScaleRef.current,
        [drag.axis]: nextVal,
      });
    } else if (drag.moved) {
      const stepDx = e.clientX - drag.lastX;
      const stepDy = e.clientY - drag.lastY;
      onOrbitDelta(stepDx, stepDy);
    }

    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    setActiveStretchAxis(null);
    if (!drag || drag.pointerId !== e.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (!drag.moved && drag.hitAxisId) {
      if (mode === 'stretch' && drag.axis) {
        // Double-click an axis cube in stretch mode resets that axis to 1.0x
        const now = performance.now();
        if (
          lastClickRef.current &&
          lastClickRef.current.axis === drag.axis &&
          now - lastClickRef.current.time < 340
        ) {
          onChangeAxisScale({
            ...axisScaleRef.current,
            [drag.axis]: 1,
          });
          lastClickRef.current = null;
        } else {
          lastClickRef.current = { axis: drag.axis, time: now };
          onSnapAxis(drag.hitAxisId);
        }
      } else {
        onSnapAxis(drag.hitAxisId);
      }
    }
    paintGizmo(lastQuatRef.current);
  };

  // Horizontal scrub handler for each compact X / Y / Z stretch pill
  const startPillScrub = (
    axis: GizmoAxisKey,
    e: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const startX = e.clientX;
    const baseVal = axisScaleRef.current[axis];
    let moved = false;
    setActiveStretchAxis(axis);

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (Math.abs(dx) > 2) moved = true;
      if (!moved) return;
      const nextVal = clampAxisStretch(baseVal * Math.exp(dx * 0.009), baseVal);
      onChangeAxisScale({
        ...axisScaleRef.current,
        [axis]: nextVal,
      });
    };

    const onUp = () => {
      setActiveStretchAxis(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const stretched = isAxisStretched(axisScale);

  return (
    <div
      className={`math-blender-gizmo${mode === 'stretch' ? ' is-stretch-mode' : ''}`}
      aria-label="Blender 风格三维导航与三轴拉伸球"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="math-blender-sphere-wrap">
        <canvas
          ref={canvasRef}
          className="math-blender-sphere-canvas"
          width={GIZMO_SIZE}
          height={GIZMO_SIZE}
          title={
            mode === 'stretch'
              ? '拖拽 X / Y / Z 方块拉伸对应坐标轴 · 双击还原该轴 · 拖拽空白旋转视角'
              : '拖拽球体自由旋转 · 点击 ±X/±Y/±Z 对齐正交视图（再点翻转）· 按住 Shift 拖拽轴球直接拉伸'
          }
          onPointerEnter={() => {
            sphereHoverRef.current = true;
            paintGizmo(lastQuatRef.current);
          }}
          onPointerLeave={() => {
            sphereHoverRef.current = false;
            hoveredAxisRef.current = null;
            paintGizmo(lastQuatRef.current);
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />
        {activeStretchAxis && (
          <div className="math-blender-live-badge" role="status">
            <span
              className="math-blender-live-dot"
              style={{
                backgroundColor: BLENDER_AXIS_COLORS[activeStretchAxis],
              }}
            />
            {activeStretchAxis.toUpperCase()} {axisScale[activeStretchAxis]}×
          </div>
        )}
      </div>

      {/* Compact Blender Mode Switch: Rotate Sphere vs. X/Y/Z Axis Stretch */}
      <div
        className="math-blender-mode-bar"
        role="group"
        aria-label="球体交互模式"
      >
        <button
          type="button"
          className={`math-blender-mode-btn${mode === 'rotate' ? ' is-active' : ''}`}
          title="旋转球模式：拖拽球体旋转，点击轴球对齐视图（按住 Shift 拖轴可快速拉伸）"
          onClick={() => onChangeMode('rotate')}
        >
          旋转
        </button>
        <button
          type="button"
          className={`math-blender-mode-btn${mode === 'stretch' ? ' is-active' : ''}`}
          title="三轴拉伸模式：显示场景内 3D 拉伸手柄与球体方块，自由拉伸 X / Y / Z 比例"
          onClick={() => onChangeMode('stretch')}
        >
          拉伸
        </button>
      </div>

      {/* Live X / Y / Z Axis Stretch Scrub Readouts (visible in Stretch mode or whenever non-1:1:1) */}
      {(mode === 'stretch' || stretched) && (
        <div
          className="math-blender-scale-strip"
          aria-label="三轴拉伸比例（左右拖拽调节，双击归 1）"
        >
          {(['x', 'y', 'z'] as const).map((axis) => (
            <button
              key={axis}
              type="button"
              className={`math-blender-axis-chip is-${axis}${activeStretchAxis === axis ? ' is-dragging' : ''}`}
              title={`左右拖拽拉伸 ${axis.toUpperCase()} 轴（双击复位为 1.0×）`}
              onPointerDown={(e) => startPillScrub(axis, e)}
              onDoubleClick={() =>
                onChangeAxisScale({ ...axisScaleRef.current, [axis]: 1 })
              }
            >
              <span className="math-blender-axis-key">
                {axis.toUpperCase()}
              </span>
              <span className="math-blender-axis-val">{axisScale[axis]}×</span>
            </button>
          ))}
          {stretched && (
            <button
              type="button"
              className="math-blender-reset-btn"
              title="还原三轴比例为 1 : 1 : 1"
              onClick={onResetAxisScale}
            >
              1:1
            </button>
          )}
        </div>
      )}
    </div>
  );
}
