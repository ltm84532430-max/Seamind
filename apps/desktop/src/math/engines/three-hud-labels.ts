import * as THREE from 'three';

export interface HudAxisTick {
  id: string;
  label: string;
  worldPos: THREE.Vector3;
  kind: 'tick' | 'axis';
  /** Optional screen-space placement role for zoom-invariant GeoGebra tick alignment */
  axisRole?: 'x' | 'y' | 'origin' | 'z';
}

export interface HudVertexAnchor {
  id: string;
  symbol: string;
  coordsText: string;
  detailText?: string;
  worldPos: THREE.Vector3;
  accentCss: string;
  alwaysShowWhenZoomed: boolean;
}

export interface HudSceneAnchors {
  ticks: HudAxisTick[];
  vertices: HudVertexAnchor[];
  zoomRevealDist: number;
  currentStepExtent: number;
}

/**
 * Generates a lightweight procedural Studio Lightbox PMREM environment map
 * so brushed-metal / anodized-titanium vector instruments render with authentic
 * specular highlights instead of flat plastic/muddy shading.
 */
export function createMetallicStudioEnvironment(
  renderer: THREE.WebGLRenderer,
): THREE.Texture | null {
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x111827);

    // Overhead studio softbox
    const topPanel = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 18),
      new THREE.MeshBasicMaterial({ color: 0xf8fafc, side: THREE.DoubleSide }),
    );
    topPanel.position.set(0, 10, 0);
    topPanel.rotation.x = Math.PI / 2;
    envScene.add(topPanel);

    // Cool sky-blue side strip reflection
    const leftStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(6, 14),
      new THREE.MeshBasicMaterial({ color: 0xbae6fd, side: THREE.DoubleSide }),
    );
    leftStrip.position.set(-10, 3, 2);
    leftStrip.rotation.y = Math.PI / 2;
    envScene.add(leftStrip);

    // Warm champagne rim reflection
    const rightStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(5, 12),
      new THREE.MeshBasicMaterial({ color: 0xfef3c7, side: THREE.DoubleSide }),
    );
    rightStrip.position.set(10, 4, -3);
    rightStrip.rotation.y = -Math.PI / 2;
    envScene.add(rightStrip);

    // Subtle dark slate floor bounce
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(22, 22),
      new THREE.MeshBasicMaterial({ color: 0x334155, side: THREE.DoubleSide }),
    );
    floor.position.set(0, -8, 0);
    floor.rotation.x = -Math.PI / 2;
    envScene.add(floor);

    const rt = pmrem.fromScene(envScene, 0.04);
    topPanel.geometry.dispose();
    (topPanel.material as THREE.Material).dispose();
    leftStrip.geometry.dispose();
    (leftStrip.material as THREE.Material).dispose();
    rightStrip.geometry.dispose();
    (rightStrip.material as THREE.Material).dispose();
    floor.geometry.dispose();
    (floor.material as THREE.Material).dispose();
    pmrem.dispose();

    return rt.texture;
  } catch {
    return null;
  }
}

export function projectToScreen(
  worldPos: THREE.Vector3,
  camera: THREE.Camera,
  width: number,
  height: number,
  out: { x: number; y: number; visible: boolean },
): void {
  const projected = worldPos.clone().project(camera);
  if (
    !Number.isFinite(projected.x) ||
    !Number.isFinite(projected.y) ||
    projected.z < -1 ||
    projected.z > 1
  ) {
    out.visible = false;
    return;
  }
  const sx = (projected.x * 0.5 + 0.5) * width;
  const sy = (-projected.y * 0.5 + 0.5) * height;
  if (sx < -40 || sx > width + 40 || sy < -30 || sy > height + 30) {
    out.visible = false;
    return;
  }
  out.x = sx;
  out.y = sy;
  out.visible = true;
}
