import {
  ACESFilmicToneMapping,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  FogExp2,
  Frustum,
  Group,
  HemisphereLight,
  InstancedMesh,
  Line,
  LineBasicMaterial,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Sphere,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import type { AsciiWorldPalette, RgbColor } from './seamind-ascii-scene';
import type { DitherSceneConfig } from './seamind-dither-engine';
import {
  buildRioBayBoats,
  buildRioCityChunks,
  evaluateRioElevation,
  resolveRioLodTier,
  RIO_LANDMARKS,
  type RioBuildingSpec,
  type RioLodMetrics,
  type RioLodTier,
  type RioTreeSpec,
} from './seamind-rio-3d-geometry';
import {
  buildArchitecturalTowerGeometry,
  buildSculptedChristTheRedeemer,
  buildSculptedSailboatGeometries,
  buildTropicalCanopyGeometry,
  SAIL_DOUBLE_SIDE,
} from './seamind-rio-3d-models';
import {
  resolveRioAtmosphere,
  RIO_SKY_FRAGMENT,
  RIO_SKY_VERTEX,
  RIO_TERRAIN_FRAGMENT,
  RIO_TERRAIN_VERTEX,
  RIO_WATER_FRAGMENT,
  RIO_WATER_VERTEX,
} from './seamind-rio-3d-shaders';

export type RioCameraPreset =
  'overview' | 'christ' | 'sugarloaf' | 'harbor' | 'city';

export interface Rio3DWorldHandle {
  resize(cssWidth: number, cssHeight: number, qualityTier: 1 | 2 | 3): void;
  render(
    timeSec: number,
    palette: AsciiWorldPalette,
    config: DitherSceneConfig,
    pointer: { u: number; v: number; strength: number },
    ripple: { u: number; v: number; age: number } | null,
  ): RioLodMetrics;
  zoomBy(delta: number, cursorU?: number, cursorV?: number): void;
  orbitBy(dxNorm: number, dyNorm: number): void;
  focusPreset(preset: RioCameraPreset): void;
  isMoving(): boolean;
  dispose(): void;
}

const FAR_PLANE = 320;

const CAMERA_PRESETS: Record<
  RioCameraPreset,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  overview: {
    pos: [
      RIO_LANDMARKS.defaultCamera.pos.x,
      RIO_LANDMARKS.defaultCamera.pos.y,
      RIO_LANDMARKS.defaultCamera.pos.z,
    ],
    target: [
      RIO_LANDMARKS.defaultCamera.target.x,
      RIO_LANDMARKS.defaultCamera.target.y,
      RIO_LANDMARKS.defaultCamera.target.z,
    ],
  },
  christ: {
    pos: [14.5, 31.4, 51.5],
    target: [24, 29.8, 36],
  },
  sugarloaf: {
    pos: [-4, 20.2, 16],
    target: [-24, 14.2, -12],
  },
  harbor: {
    pos: [10.5, 6.2, 4.5],
    target: [-3.5, 1.8, -14.5],
  },
  city: {
    pos: [15, 15.2, 51],
    target: [35, 6.2, 26],
  },
};

function setLinearRgb(target: Color, src: RgbColor) {
  target.setRGB(src.r / 255, src.g / 255, src.b / 255, SRGBColorSpace);
}

function buildTerrainGeometry(): BufferGeometry {
  // Higher-resolution procedural mountain mesh (~70K triangles, single static draw call)
  const segX = 208;
  const segZ = 168;
  const minX = -120;
  const maxX = 120;
  const minZ = -165;
  const maxZ = 78;
  const geom = new PlaneGeometry(maxX - minX, maxZ - minZ, segX, segZ);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position as BufferAttribute;
  const shades = new Float32Array(pos.count);
  const centerX = (minX + maxX) * 0.5;
  const centerZ = (minZ + maxZ) * 0.5;

  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i) + centerX;
    const z = pos.getZ(i) + centerZ;
    const y = evaluateRioElevation(x, z);
    pos.setXYZ(i, x, y, z);
    const sugarloafProximity = Math.exp(
      -((x + 24) * (x + 24) + (z + 12) * (z + 12)) / 145,
    );
    shades[i] = 0.9 + sugarloafProximity * 0.24;
  }

  geom.setAttribute('aShade', new BufferAttribute(shades, 1));
  geom.computeVertexNormals();
  return geom;
}

function createInstancedBuildings(
  specs: readonly RioBuildingSpec[],
  geom: BufferGeometry,
  mat: MeshStandardMaterial,
  castShadow: boolean,
): InstancedMesh | null {
  if (specs.length === 0) return null;
  const mesh = new InstancedMesh(geom, mat, specs.length);
  const dummy = new Object3D();
  const color = new Color();
  specs.forEach((b, idx) => {
    dummy.position.set(b.x, b.y + b.h * 0.5, b.z);
    dummy.rotation.set(0, b.rotY, 0);
    dummy.scale.set(b.w, b.h, b.d);
    dummy.updateMatrix();
    mesh.setMatrixAt(idx, dummy.matrix);
    color.setRGB(b.shade, b.shade, b.shade);
    mesh.setColorAt(idx, color);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false; // Managed explicitly per spatial chunk bounding sphere
  return mesh;
}

function createInstancedTrees(
  specs: readonly RioTreeSpec[],
  geom: BufferGeometry,
  mat: MeshStandardMaterial,
): InstancedMesh | null {
  if (specs.length === 0) return null;
  const mesh = new InstancedMesh(geom, mat, specs.length);
  const dummy = new Object3D();
  const color = new Color();
  specs.forEach((t, idx) => {
    dummy.position.set(t.x, t.y + t.scale * 0.58, t.z);
    dummy.rotation.set(0, idx * 1.37, 0);
    dummy.scale.set(t.scale, t.scale * 1.08, t.scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(idx, dummy.matrix);
    const v = 0.84 + ((idx * 37) % 19) * 0.015;
    color.setRGB(v * 0.96, v, v * 0.94);
    mesh.setColorAt(idx, color);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

export function createRio3DWorld(canvas: HTMLCanvasElement): Rio3DWorldHandle {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const scene = new Scene();
  const sceneFog = new FogExp2(0xdce2e8, 0.006);
  scene.fog = sceneFog;

  const camera = new PerspectiveCamera(
    RIO_LANDMARKS.defaultCamera.fov,
    16 / 9,
    0.5,
    FAR_PLANE,
  );
  const currentPos = new Vector3(...CAMERA_PRESETS.overview.pos);
  const targetPos = new Vector3(...CAMERA_PRESETS.overview.pos);
  const currentLook = new Vector3(...CAMERA_PRESETS.overview.target);
  const targetLook = new Vector3(...CAMERA_PRESETS.overview.target);
  const baseOverviewDist = currentPos.distanceTo(currentLook);
  camera.position.copy(currentPos);
  camera.lookAt(currentLook);

  // Primary directional sun/moon light with tightly bounded 1024x1024 soft shadow map
  const sunDir = new Vector3(-0.3, 0.26, -0.92).normalize();
  const sunLight = new DirectionalLight(0xfff2de, 1.75);
  sunLight.position.copy(sunDir).multiplyScalar(115);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 18;
  sunLight.shadow.camera.far = 225;
  sunLight.shadow.camera.left = -64;
  sunLight.shadow.camera.right = 64;
  sunLight.shadow.camera.top = 50;
  sunLight.shadow.camera.bottom = -42;
  sunLight.shadow.bias = -0.00055;
  sunLight.shadow.normalBias = 0.04;
  scene.add(sunLight);

  // Subtle rim / fill light on the opposite bay flank to sculpt Christ's drapery & boat sails
  const rimLight = new DirectionalLight(0xd8e6f8, 0.55);
  rimLight.position.set(42, 26, 68);
  scene.add(rimLight);

  const hemiLight = new HemisphereLight(0xd6e0ec, 0x646b72, 0.92);
  scene.add(hemiLight);

  // 1. Volumetric Atmospheric Sky Dome
  const skyGeom = new SphereGeometry(255, 32, 20);
  const skyMat = new ShaderMaterial({
    vertexShader: RIO_SKY_VERTEX,
    fragmentShader: RIO_SKY_FRAGMENT,
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDir.clone() },
      uSkyZenith: { value: new Color(0xc0ceda) },
      uSkyHorizon: { value: new Color(0xecedef) },
      uSunGlowColor: { value: new Color(0xfff4de) },
      uTime: { value: 0 },
    },
  });
  const skyMesh = new Mesh(skyGeom, skyMat);
  skyMesh.frustumCulled = false;
  scene.add(skyMesh);

  // 2. Procedural High-Resolution Rio Terrain (Volumetric Silhouette Shader)
  const terrainGeom = buildTerrainGeometry();
  const terrainMat = new ShaderMaterial({
    vertexShader: RIO_TERRAIN_VERTEX,
    fragmentShader: RIO_TERRAIN_FRAGMENT,
    uniforms: {
      uSunDir: { value: sunDir.clone() },
      uForestColor: { value: new Color(0x6c7a84) },
      uRockColor: { value: new Color(0xaeafb2) },
      uShadowColor: { value: new Color(0x526272) },
      uFogColor: { value: new Color(0xe4e8ec) },
      uSunGlowColor: { value: new Color(0xfff4de) },
      uRimColor: { value: new Color(0xfff4e2) },
      uRimStrength: { value: 0.56 },
      uFogDensity: { value: 0.006 },
    },
  });
  const terrainMesh = new Mesh(terrainGeom, terrainMat);
  terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);

  // 3. Guanabara Bay Specular Sun-Path Water Plane
  const waterGeom = new PlaneGeometry(300, 270, 1, 1);
  waterGeom.rotateX(-Math.PI / 2);
  const waterMat = new ShaderMaterial({
    vertexShader: RIO_WATER_VERTEX,
    fragmentShader: RIO_WATER_FRAGMENT,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone() },
      uWaterDeep: { value: new Color(0x7a8e9e) },
      uWaterShallow: { value: new Color(0xa8b8c4) },
      uWaterSpecular: { value: new Color(0xfff8ea) },
      uSkyHorizon: { value: new Color(0xecedef) },
      uFogColor: { value: new Color(0xe4e8ec) },
      uSunGlowColor: { value: new Color(0xfff4de) },
      uFogDensity: { value: 0.006 },
      uRippleWorld: { value: new Vector3(0, 0, -1) },
    },
  });
  const waterMesh = new Mesh(waterGeom, waterMat);
  waterMesh.position.set(0, 0.0, -38);
  scene.add(waterMesh);

  // 4. High-Poly Sculpted 3D Christ the Redeemer Statue & Corcovado Terrace
  const christ = buildSculptedChristTheRedeemer();
  scene.add(christ.root);

  // 5. Sugarloaf Cable Car (LOD 1+ detail)
  const cableStart = new Vector3(
    RIO_LANDMARKS.urca.x + 2,
    RIO_LANDMARKS.urca.peakY + 0.85,
    RIO_LANDMARKS.urca.z - 1,
  );
  const cableEnd = new Vector3(
    RIO_LANDMARKS.sugarloaf.x - 1,
    RIO_LANDMARKS.sugarloaf.peakY - 0.55,
    RIO_LANDMARKS.sugarloaf.z + 1,
  );
  const cableGeom = new BufferGeometry().setFromPoints([cableStart, cableEnd]);
  const cableMat = new LineBasicMaterial({
    color: 0x5c6872,
    transparent: true,
    opacity: 0.55,
  });
  const cableLine = new Line(cableGeom, cableMat);
  const cabinGeom = new BoxGeometry(0.92, 0.58, 0.72);
  const cabinMat = new MeshStandardMaterial({
    color: 0xebe8e0,
    roughness: 0.5,
    metalness: 0.15,
  });
  const cableCarCabin = new Mesh(cabinGeom, cabinMat);
  cableCarCabin.castShadow = true;
  const cableGroup = new Group();
  cableGroup.add(cableLine, cableCarCabin);
  scene.add(cableGroup);

  // 6. Spatially Chunked City & Atlantic Forest Flora (Frustum Culling + 3-Tier LOD)
  const towerGeom = buildArchitecturalTowerGeometry();
  const windowGeom = new BoxGeometry(1, 1, 1);
  const treeGeom = buildTropicalCanopyGeometry();

  const buildingMat = new MeshStandardMaterial({
    color: 0xd8dadc,
    roughness: 0.78,
    metalness: 0.05,
  });
  const windowMat = new MeshStandardMaterial({
    color: 0x6e7a86,
    emissive: new Color(0xffd28e),
    emissiveIntensity: 0.05,
    roughness: 0.35,
    metalness: 0.25,
  });
  const treeMat = new MeshStandardMaterial({
    color: 0x5c6c72,
    roughness: 0.92,
    metalness: 0.0,
  });

  const cityChunks = buildRioCityChunks().map((chunk) => {
    const lod0 = createInstancedBuildings(
      chunk.buildingsLod0,
      towerGeom,
      buildingMat,
      true,
    );
    const lod1 = createInstancedBuildings(
      chunk.buildingsLod1,
      towerGeom,
      buildingMat,
      false,
    );
    const lod2 = createInstancedBuildings(
      chunk.windowsLod2,
      windowGeom,
      windowMat,
      false,
    );
    const trees = createInstancedTrees(chunk.treesLod1, treeGeom, treeMat);
    if (lod0) scene.add(lod0);
    if (lod1) scene.add(lod1);
    if (lod2) scene.add(lod2);
    if (trees) scene.add(trees);
    return {
      chunk,
      sphere: new Sphere(
        new Vector3(chunk.centerX, chunk.centerY, chunk.centerZ),
        chunk.radius,
      ),
      lod0,
      lod1,
      lod2,
      trees,
    };
  });

  // 7. High-Poly Sculpted Multi-Part Guanabara Bay & Shoreline Sailboats (5 GPU Instanced Draw Calls)
  const boatsData = buildRioBayBoats();
  const boatGeoms = buildSculptedSailboatGeometries();
  const boatHullMat = new MeshStandardMaterial({
    color: 0xe4e4e2,
    roughness: 0.42,
    metalness: 0.08,
  });
  const boatCabinMat = new MeshStandardMaterial({
    color: 0xf4f3f0,
    roughness: 0.48,
    metalness: 0.06,
  });
  const boatRiggingMat = new MeshStandardMaterial({
    color: 0x6e7680,
    roughness: 0.45,
    metalness: 0.55,
  });
  const boatSailMat = new MeshStandardMaterial({
    color: 0xfcfaf6,
    emissive: new Color(0xfff4e2),
    emissiveIntensity: 0.14,
    roughness: 0.62,
    metalness: 0.02,
    side: SAIL_DOUBLE_SIDE,
  });
  const boatWakeMat = new MeshBasicMaterial({
    color: 0xf6f8fa,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });

  const boatCount = boatsData.length;
  const boatHullMesh =
    boatCount > 0
      ? new InstancedMesh(boatGeoms.hull, boatHullMat, boatCount)
      : null;
  const boatCabinMesh =
    boatCount > 0
      ? new InstancedMesh(boatGeoms.cabin, boatCabinMat, boatCount)
      : null;
  const boatRiggingMesh =
    boatCount > 0
      ? new InstancedMesh(boatGeoms.rigging, boatRiggingMat, boatCount)
      : null;
  const boatSailMesh =
    boatCount > 0
      ? new InstancedMesh(boatGeoms.sails, boatSailMat, boatCount)
      : null;
  const boatWakeMesh =
    boatCount > 0
      ? new InstancedMesh(boatGeoms.wake, boatWakeMat, boatCount)
      : null;

  for (const m of [
    boatHullMesh,
    boatCabinMesh,
    boatRiggingMesh,
    boatSailMesh,
    boatWakeMesh,
  ]) {
    if (!m) continue;
    m.frustumCulled = false;
    scene.add(m);
  }
  if (boatHullMesh) {
    boatHullMesh.castShadow = true;
    boatHullMesh.receiveShadow = true;
  }
  if (boatSailMesh) {
    boatSailMesh.castShadow = true;
    boatSailMesh.receiveShadow = true;
  }

  const boatDummy = new Object3D();
  const frustum = new Frustum();
  const projScreenMatrix = new Matrix4();
  const rayNdc = new Vector3();
  const rayDir = new Vector3();
  const liveSunDir = new Vector3();

  let lastCssW = 0;
  let lastCssH = 0;
  let lastQuality: 1 | 2 | 3 = 2;
  let lastShadowUpdateSec = -10;
  let lastAtmosphereKey = '';
  let lastRippleAge = 999;

  const resize = (cssW: number, cssH: number, qualityTier: 1 | 2 | 3) => {
    const safeW = Math.max(64, Math.round(cssW));
    const safeH = Math.max(48, Math.round(cssH));
    if (
      safeW === lastCssW &&
      safeH === lastCssH &&
      qualityTier === lastQuality
    ) {
      return;
    }
    lastCssW = safeW;
    lastCssH = safeH;
    lastQuality = qualityTier;

    const dprCap = qualityTier === 1 ? 1.75 : qualityTier === 2 ? 1.35 : 1.0;
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    renderer.setPixelRatio(dpr);
    renderer.setSize(safeW, safeH, false);
    camera.aspect = safeW / safeH;
    camera.updateProjectionMatrix();
  };

  const zoomBy = (delta: number, cursorU = 0.5, cursorV = 0.5) => {
    const offset = targetPos.clone().sub(targetLook);
    const currentDist = offset.length();
    const factor = Math.exp(delta * 0.0014);
    const nextDist = Math.max(8.5, Math.min(120, currentDist * factor));
    offset.setLength(nextDist);

    if (delta < 0 && nextDist < currentDist) {
      const shiftX = (cursorU - 0.5) * (currentDist - nextDist) * 0.45;
      const shiftY = (0.5 - cursorV) * (currentDist - nextDist) * 0.22;
      const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
      targetLook.addScaledVector(right, shiftX);
      targetLook.y = Math.max(1.2, Math.min(31, targetLook.y + shiftY));
      targetLook.x = Math.max(-54, Math.min(54, targetLook.x));
      targetLook.z = Math.max(-48, Math.min(48, targetLook.z));
    }

    targetPos.copy(targetLook).add(offset);
    targetPos.y = Math.max(3.4, Math.min(64, targetPos.y));
  };

  const orbitBy = (dxNorm: number, dyNorm: number) => {
    const offset = targetPos.clone().sub(targetLook);
    const radius = offset.length();
    let theta = Math.atan2(offset.x, offset.z);
    let phi = Math.acos(Math.max(-0.95, Math.min(0.95, offset.y / radius)));

    theta -= dxNorm * 1.45;
    phi = Math.max(0.22, Math.min(1.44, phi - dyNorm * 1.05));
    theta = Math.max(-0.92, Math.min(1.2, theta));

    offset.set(
      radius * Math.sin(phi) * Math.sin(theta),
      radius * Math.cos(phi),
      radius * Math.sin(phi) * Math.cos(theta),
    );
    targetPos.copy(targetLook).add(offset);
    targetPos.y = Math.max(3.4, targetPos.y);
  };

  const focusPreset = (preset: RioCameraPreset) => {
    const p = CAMERA_PRESETS[preset];
    targetPos.set(...p.pos);
    targetLook.set(...p.target);
  };

  const isMoving = () =>
    currentPos.distanceToSquared(targetPos) > 0.0025 ||
    currentLook.distanceToSquared(targetLook) > 0.0025;

  const render = (
    timeSec: number,
    palette: AsciiWorldPalette,
    config: DitherSceneConfig,
    pointer: { u: number; v: number; strength: number },
    ripple: { u: number; v: number; age: number } | null,
  ): RioLodMetrics => {
    // 1. Damped camera motion
    currentPos.lerp(targetPos, 0.14);
    currentLook.lerp(targetLook, 0.14);
    camera.position.copy(currentPos);
    camera.lookAt(currentLook);
    camera.updateMatrixWorld();
    skyMesh.position.copy(currentPos);

    const camDist = currentPos.distanceTo(currentLook);
    const zoomFactor = Number(
      Math.max(0.5, baseOverviewDist / Math.max(1, camDist)).toFixed(2),
    );
    const globalTier: RioLodTier = resolveRioLodTier(camDist);

    // 2. Sync atmospheric lighting & material palette when theme or mode changes
    const atmoKey = `${config.colorMode}:${palette.isDark ? 1 : 0}:${palette.background.r},${palette.background.g},${palette.background.b}`;
    const atmo = resolveRioAtmosphere(palette, config.colorMode);
    if (atmoKey !== lastAtmosphereKey) {
      lastAtmosphereKey = atmoKey;
      sunDir.set(atmo.sunDir[0], atmo.sunDir[1], atmo.sunDir[2]).normalize();

      setLinearRgb(skyMat.uniforms.uSkyZenith.value, atmo.skyZenith);
      setLinearRgb(skyMat.uniforms.uSkyHorizon.value, atmo.skyHorizon);
      setLinearRgb(skyMat.uniforms.uSunGlowColor.value, atmo.sunGlowColor);

      setLinearRgb(terrainMat.uniforms.uForestColor.value, atmo.terrainForest);
      setLinearRgb(terrainMat.uniforms.uRockColor.value, atmo.terrainRock);
      setLinearRgb(terrainMat.uniforms.uShadowColor.value, atmo.terrainShadow);
      setLinearRgb(terrainMat.uniforms.uFogColor.value, atmo.fogColor);
      setLinearRgb(terrainMat.uniforms.uSunGlowColor.value, atmo.sunGlowColor);
      setLinearRgb(terrainMat.uniforms.uRimColor.value, atmo.rimColor);
      terrainMat.uniforms.uRimStrength.value = atmo.rimStrength;
      terrainMat.uniforms.uFogDensity.value = atmo.fogDensity;

      setLinearRgb(waterMat.uniforms.uWaterDeep.value, atmo.waterDeep);
      setLinearRgb(waterMat.uniforms.uWaterShallow.value, atmo.waterShallow);
      setLinearRgb(waterMat.uniforms.uWaterSpecular.value, atmo.waterSpecular);
      setLinearRgb(waterMat.uniforms.uSkyHorizon.value, atmo.skyHorizon);
      setLinearRgb(waterMat.uniforms.uFogColor.value, atmo.fogColor);
      setLinearRgb(waterMat.uniforms.uSunGlowColor.value, atmo.sunGlowColor);
      waterMat.uniforms.uFogDensity.value = atmo.fogDensity;

      setLinearRgb(sceneFog.color, atmo.fogColor);
      sceneFog.density = atmo.fogDensity * 0.92;

      setLinearRgb(sunLight.color, atmo.sunLightColor);
      sunLight.intensity = atmo.sunIntensity;
      setLinearRgb(rimLight.color, atmo.rimColor);
      rimLight.intensity = atmo.rimStrength * 0.85;
      setLinearRgb(hemiLight.color, atmo.hemiSkyColor);
      setLinearRgb(hemiLight.groundColor, atmo.hemiGroundColor);
      hemiLight.intensity = atmo.hemiIntensity;

      setLinearRgb(christ.stoneMat.color, atmo.statueStone);
      setLinearRgb(christ.warmTrimMat.color, atmo.statueTrim);
      setLinearRgb(christ.plinthMat.color, atmo.statuePlinth);
      setLinearRgb(buildingMat.color, atmo.buildingBase);
      setLinearRgb(windowMat.color, atmo.windowColor);
      setLinearRgb(windowMat.emissive, atmo.windowEmissive);
      windowMat.emissiveIntensity = atmo.windowEmissiveIntensity;
      setLinearRgb(treeMat.color, atmo.treeColor);
      setLinearRgb(boatHullMat.color, atmo.boatHull);
      setLinearRgb(boatCabinMat.color, atmo.boatCabin);
      setLinearRgb(boatSailMat.color, atmo.boatSail);
      setLinearRgb(boatSailMat.emissive, atmo.boatSailEmissive);
      boatSailMat.emissiveIntensity = atmo.boatSailEmissiveIntensity;
      setLinearRgb(boatWakeMat.color, atmo.waterSpecular);
      boatWakeMat.opacity = atmo.boatWakeOpacity;

      renderer.shadowMap.needsUpdate = true;
    }

    // Subtle atmospheric sun breathing + gentle pointer light angle shift (no cursor halo!)
    const sway = config.animated ? Math.sin(timeSec * 0.08) * 0.03 : 0;
    const ptrShiftX = (pointer.u - 0.5) * pointer.strength * 0.055;
    const ptrShiftY = (0.5 - pointer.v) * pointer.strength * 0.03;
    liveSunDir
      .set(
        sunDir.x + sway + ptrShiftX,
        Math.max(0.11, sunDir.y + ptrShiftY),
        sunDir.z,
      )
      .normalize();

    sunLight.position.copy(liveSunDir).multiplyScalar(115);
    skyMat.uniforms.uSunDir.value.copy(liveSunDir);
    terrainMat.uniforms.uSunDir.value.copy(liveSunDir);
    waterMat.uniforms.uSunDir.value.copy(liveSunDir);

    const animTime = config.animated ? timeSec : 0;
    skyMat.uniforms.uTime.value = animTime;
    waterMat.uniforms.uTime.value = animTime;

    // Project click ripple onto the Guanabara Bay water plane (y = 0)
    if (ripple && ripple.age >= 0 && ripple.age < 1) {
      if (ripple.age < lastRippleAge) {
        rayNdc.set(ripple.u * 2 - 1, -(ripple.v * 2 - 1), 0.5);
        rayNdc.unproject(camera);
        rayDir.copy(rayNdc).sub(camera.position).normalize();
        if (rayDir.y < -0.02) {
          const hitT = -camera.position.y / rayDir.y;
          if (hitT > 2 && hitT < 220) {
            const wx = camera.position.x + rayDir.x * hitT;
            const wz = camera.position.z + rayDir.z * hitT;
            waterMat.uniforms.uRippleWorld.value.set(wx, wz, ripple.age);
          } else {
            waterMat.uniforms.uRippleWorld.value.z = -1;
          }
        }
      } else if (waterMat.uniforms.uRippleWorld.value.z >= 0) {
        waterMat.uniforms.uRippleWorld.value.z = ripple.age;
      }
      lastRippleAge = ripple.age;
    } else {
      waterMat.uniforms.uRippleWorld.value.z = -1;
      lastRippleAge = 999;
    }

    // 3. Frustum Culling & Distance-Based 3-Tier LOD
    projScreenMatrix.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    frustum.setFromProjectionMatrix(projScreenMatrix);

    const distToChrist = currentPos.distanceTo(christ.root.position);
    christ.lod1Group.visible = distToChrist < 92;
    christ.lod2Group.visible = distToChrist < 48;

    const distToSugarloaf = Math.hypot(
      currentPos.x - RIO_LANDMARKS.sugarloaf.x,
      currentPos.z - RIO_LANDMARKS.sugarloaf.z,
    );
    cableGroup.visible = distToSugarloaf < 110;
    if (cableGroup.visible) {
      const cablePhase = 0.5 + 0.44 * Math.sin(animTime * 0.22);
      cableCarCabin.position.lerpVectors(cableStart, cableEnd, cablePhase);
      cableCarCabin.position.y -= 0.42;
    }

    let activeChunks = 0;
    let renderedInstances = 0;
    for (const entry of cityChunks) {
      const inView = frustum.intersectsSphere(entry.sphere);
      if (!inView) {
        if (entry.lod0) entry.lod0.visible = false;
        if (entry.lod1) entry.lod1.visible = false;
        if (entry.lod2) entry.lod2.visible = false;
        if (entry.trees) entry.trees.visible = false;
        continue;
      }
      activeChunks += 1;
      const chunkDist = currentPos.distanceTo(entry.sphere.center);
      const showLod1 = globalTier >= 1 || chunkDist < 88;
      const showLod2 = globalTier >= 2 || chunkDist < 54;

      if (entry.lod0) {
        entry.lod0.visible = true;
        renderedInstances += entry.chunk.buildingsLod0.length;
      }
      if (entry.lod1) {
        entry.lod1.visible = showLod1;
        if (showLod1) renderedInstances += entry.chunk.buildingsLod1.length;
      }
      if (entry.trees) {
        entry.trees.visible = showLod1;
        if (showLod1) renderedInstances += entry.chunk.treesLod1.length;
      }
      if (entry.lod2) {
        entry.lod2.visible = showLod2;
        if (showLod2) renderedInstances += entry.chunk.windowsLod2.length;
      }
    }

    // 4. Multi-part sculpted sailboats (hero shoreline boats always visible, full fleet + fine rigging/wake at LOD1+)
    if (
      boatHullMesh &&
      boatSailMesh &&
      boatCabinMesh &&
      boatRiggingMesh &&
      boatWakeMesh
    ) {
      const showFullFleet = globalTier >= 1 || camDist < 84;
      let visibleBoats = 0;

      for (let i = 0; i < boatCount; i += 1) {
        const b = boatsData[i];
        if (!showFullFleet && !b.shoreCluster) {
          boatDummy.position.set(0, -100, 0);
          boatDummy.scale.setScalar(0.0001);
          boatDummy.updateMatrix();
          boatHullMesh.setMatrixAt(i, boatDummy.matrix);
          boatSailMesh.setMatrixAt(i, boatDummy.matrix);
          boatCabinMesh.setMatrixAt(i, boatDummy.matrix);
          boatRiggingMesh.setMatrixAt(i, boatDummy.matrix);
          boatWakeMesh.setMatrixAt(i, boatDummy.matrix);
          continue;
        }
        visibleBoats += 1;
        const drift =
          Math.sin(animTime * 0.16 + b.phase) * (b.shoreCluster ? 0.9 : 1.7);
        const bobY = 0.08 + Math.sin(animTime * 1.4 + b.phase) * 0.045;
        const pitch = Math.sin(animTime * 1.15 + b.phase * 1.3) * 0.032;
        const roll = b.heel + Math.cos(animTime * 0.95 + b.phase) * 0.045;

        boatDummy.position.set(
          b.x + Math.sin(b.rotY) * drift,
          bobY,
          b.z + Math.cos(b.rotY) * drift,
        );
        boatDummy.rotation.set(pitch, b.rotY, roll);
        boatDummy.scale.setScalar(b.scale);
        boatDummy.updateMatrix();

        boatHullMesh.setMatrixAt(i, boatDummy.matrix);
        boatSailMesh.setMatrixAt(i, boatDummy.matrix);
        if (showFullFleet) {
          boatCabinMesh.setMatrixAt(i, boatDummy.matrix);
          boatRiggingMesh.setMatrixAt(i, boatDummy.matrix);
          boatWakeMesh.setMatrixAt(i, boatDummy.matrix);
        }
      }

      boatHullMesh.instanceMatrix.needsUpdate = true;
      boatSailMesh.instanceMatrix.needsUpdate = true;
      boatCabinMesh.visible = showFullFleet;
      boatRiggingMesh.visible = showFullFleet;
      boatWakeMesh.visible = showFullFleet;
      if (showFullFleet) {
        boatCabinMesh.instanceMatrix.needsUpdate = true;
        boatRiggingMesh.instanceMatrix.needsUpdate = true;
        boatWakeMesh.instanceMatrix.needsUpdate = true;
      }
      renderedInstances += visibleBoats;
    }

    // Throttled shadow-map refresh (at most ~6 Hz during motion) for effortless 60fps performance
    if (
      timeSec - lastShadowUpdateSec > 0.16 &&
      (config.animated || pointer.strength > 0.05 || isMoving())
    ) {
      renderer.shadowMap.needsUpdate = true;
      lastShadowUpdateSec = timeSec;
    }

    renderer.render(scene, camera);

    return {
      tier: globalTier,
      zoomFactor,
      activeChunks,
      totalChunks: cityChunks.length,
      renderedInstances,
    };
  };

  const dispose = () => {
    skyGeom.dispose();
    skyMat.dispose();
    terrainGeom.dispose();
    terrainMat.dispose();
    waterGeom.dispose();
    waterMat.dispose();
    christ.dispose();
    cableGeom.dispose();
    cableMat.dispose();
    cabinGeom.dispose();
    cabinMat.dispose();
    towerGeom.dispose();
    windowGeom.dispose();
    treeGeom.dispose();
    buildingMat.dispose();
    windowMat.dispose();
    treeMat.dispose();
    boatGeoms.dispose();
    boatHullMat.dispose();
    boatCabinMat.dispose();
    boatRiggingMat.dispose();
    boatSailMat.dispose();
    boatWakeMat.dispose();
    renderer.dispose();
  };

  return {
    resize,
    render,
    zoomBy,
    orbitBy,
    focusPreset,
    isMoving,
    dispose,
  };
}
