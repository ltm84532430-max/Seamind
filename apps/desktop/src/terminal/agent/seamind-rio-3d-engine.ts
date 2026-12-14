import {
  ACESFilmicToneMapping,
  DirectionalLight,
  EquirectangularReflectionMapping,
  HemisphereLight,
  MathUtils,
  Mesh,
  PerspectiveCamera,
  PointLight,
  Scene,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector3,
  WebGLRenderer,
  type Material,
  type Object3D,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import type { AsciiWorldPalette } from './seamind-ascii-scene';
import type { DitherSceneConfig } from './seamind-dither-engine';
import {
  RIO_LANDMARKS,
  RIO_VIEWS,
  RioField,
  resolveRioLodTier,
  type RioLodMetrics,
  type RioLodTier,
  type RioCameraPreset,
  type RioSceneManifest,
} from './seamind-rio-3d-geometry';
import {
  avenues,
  cableCar,
  cityGroup,
  createLandscape,
  createRainforest,
  rooftopEquipment,
  surfaceMap,
  type CityIndex,
} from './seamind-rio-3d-landscape';
import { createFleet } from './seamind-rio-3d-models';
import {
  createRioWeatherUniforms,
  facadeMaterial,
  resolveRioAtmosphere,
  skyAndWater,
  terrainMaterial,
} from './seamind-rio-3d-shaders';
import {
  cloneRioWeatherParams,
  createLightningBolt,
  createRainSystem,
  lerpRioWeatherParams,
  RIO_WEATHER_PRESETS,
  RioLightningController,
  type RioWeatherPreset,
} from './seamind-rio-3d-weather';

export type { RioCameraPreset, RioWeatherPreset };
export interface Rio3DWorldHandle {
  resize(width: number, height: number, quality: 1 | 2 | 3): void;
  render(
    time: number,
    palette: AsciiWorldPalette,
    config: DitherSceneConfig,
    ripple: { u: number; v: number; age: number } | null,
  ): RioLodMetrics;
  zoomBy(delta: number, cursorU?: number, cursorV?: number): void;
  orbitBy(dx: number, dy: number): void;
  focusPreset(preset: RioCameraPreset): void;
  setWeather(preset: RioWeatherPreset): void;
  triggerLightning(): void;
  isMoving(): boolean;
  dispose(): void;
}

const base = '/rio/';

function release(root: Object3D) {
  const disposed = new Set<Material | Texture>();
  root.traverse((node) => {
    const mesh = node as Mesh;
    mesh.geometry?.dispose();
    if (
      'isInstancedMesh' in node &&
      'dispose' in node &&
      typeof node.dispose === 'function'
    )
      node.dispose();
    for (const mat of [mesh.material].flat()) {
      if (!mat || disposed.has(mat)) continue;
      disposed.add(mat);
      for (const t of Object.values(mat)) {
        if (t instanceof Texture && !disposed.has(t)) {
          t.dispose();
          if (
            typeof ImageBitmap !== 'undefined' &&
            t.image instanceof ImageBitmap
          )
            t.image.close();
          disposed.add(t);
        }
      }
      mat.dispose();
    }
  });
  root.removeFromParent();
}

async function readAsset(file: string, signal: AbortSignal) {
  const response = await fetch(base + file, {
    signal,
    cache: file === 'manifest.json' ? 'no-cache' : 'default',
  });
  if (!response.ok) throw Error('Missing Rio resource ' + file);
  return response;
}
async function unpack(name: string, signal: AbortSignal) {
  const data = await (await readAsset(name + '.bin.gz', signal)).arrayBuffer();
  // Development servers and Tauri can differ in whether a .gz response is decoded.
  if (new Uint8Array(data)[0] !== 31 || new Uint8Array(data)[1] !== 139)
    return data;
  return new Response(
    new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')),
  ).arrayBuffer();
}

async function loadMonument(manifest: RioSceneManifest, lod: RioLodTier) {
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const file = manifest.monument[lod].file;
  const version = manifest.files[file].sha256.slice(0, 12);
  const { scene } = await gltf.loadAsync(`${base}${file}?v=${version}`);
  scene.position.copy(RIO_LANDMARKS.corcovado);
  scene.rotation.y = Math.PI / 2;
  scene.traverse((node) => {
    if (node instanceof Mesh) {
      node.castShadow = node.receiveShadow = true;
      if (node.material.name === 'Soapstone') node.material.color.set(0xeeeadd);
    }
  });
  return scene;
}

export async function createRio3DWorld(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  invalidate: () => void,
  initialNight: boolean,
  initialWeather: RioWeatherPreset = 'clear',
): Promise<Rio3DWorldHandle> {
  const scene = new Scene();
  const resources = new Set<Texture>();
  const models = new Map<RioLodTier, Object3D>();
  const skies = new Map<boolean, Texture>();
  let dead = false;
  let renderer: WebGLRenderer | undefined;
  const sun = new DirectionalLight();
  const hemi = new HemisphereLight();
  const dispose = () => {
    if (dead) return;
    dead = true;
    release(scene);
    for (const texture of resources) texture.dispose();
    sun.shadow.dispose();
    renderer?.dispose();
  };
  signal.addEventListener('abort', dispose, { once: true });
  const protect = (tex: Texture) => {
    if (dead) {
      tex.dispose();
      throw new DOMException('Scene disposed', 'AbortError');
    }
    resources.add(tex);
    return tex;
  };
  const image = async (name: string, srgb = true) => {
    const texture = protect(
      await new TextureLoader().loadAsync(
        base + name + (name === 'canopy' ? '.png' : '.jpg'),
      ),
    );
    if (srgb) texture.colorSpace = SRGBColorSpace;
    return texture;
  };
  const environment = async (night: boolean) => {
    const env = protect(
      await new HDRLoader().loadAsync(
        base + (night ? 'evening' : 'morning') + '.hdr',
      ),
    );
    env.mapping = EquirectangularReflectionMapping;
    skies.set(night, env);
  };
  const manifest: RioSceneManifest = await (
    await readAsset('manifest.json', signal)
  ).json();
  if (manifest.version !== 1) throw Error('Unknown Rio pack');
  const monument = async (lod: RioLodTier) => {
    const model = await loadMonument(manifest, lod);
    if (dead) {
      release(model);
      return;
    }
    models.set(lod, model);
    model.visible = false;
    scene.add(model);
  };
  try {
    const [terrain, surface, horizon, rock, bump, soil, canopy, city, major] =
      await Promise.all([
        unpack('ground', signal),
        unpack('surface', signal),
        unpack('horizon', signal),
        image('rock'),
        image('rock-n', false),
        image('soil'),
        image('canopy'),
        readAsset('city.json', signal).then(
          (r) => r.json() as Promise<CityIndex>,
        ),
        unpack('skyline', signal),
        environment(initialNight),
        monument(1),
      ]);
    signal.throwIfAborted();
    const field = new RioField(
      manifest,
      new Int16Array(terrain),
      new Uint8Array(surface),
    );
    const map = protect(surfaceMap(field));
    renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    const gl = renderer;
    gl.toneMapping = ACESFilmicToneMapping;
    gl.toneMappingExposure = 1;
    gl.shadowMap.enabled = true;
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    sun.castShadow = true;
    sun.shadow.mapSize.set(1536, 1536);
    sun.shadow.bias = -0.00015;
    sun.shadow.normalBias = 0.16;

    // Warm Corcovado monument uplight for night / storm / coastal mist visibility
    const monumentLight = new PointLight(0xffdfb0, 0, 150, 1.35);
    monumentLight.position.set(
      RIO_LANDMARKS.corcovado.x + 22,
      RIO_LANDMARKS.corcovado.y + 18,
      RIO_LANDMARKS.corcovado.z - 6,
    );
    // Shadowless electric-blue directional flash light for thunderstorm strikes
    const flashLight = new DirectionalLight(0xbcdbff, 0);
    scene.add(
      sun,
      sun.target,
      hemi,
      monumentLight,
      flashLight,
      flashLight.target,
    );

    const weatherUniforms = createRioWeatherUniforms();
    const weatherState = cloneRioWeatherParams(
      RIO_WEATHER_PRESETS[initialWeather],
    );
    let weatherTarget = RIO_WEATHER_PRESETS[initialWeather];
    let weatherTransitioning = true;
    let pendingManualStrike = false;

    const atmosphere = skyAndWater(scene, sun, hemi, map, weatherUniforms);
    const rain = createRainSystem(scene);
    const lightningBolt = createLightningBolt(scene);
    const lightningCtrl = new RioLightningController();

    const terrainLod = createLandscape(
      scene,
      field,
      terrainMaterial(map, rock, bump, soil, weatherUniforms),
      new Int16Array(horizon),
    );
    const facade = facadeMaterial(weatherUniforms);
    scene.add(
      cityGroup(
        city.parts.find((p) => p.name === 'skyline')!,
        major,
        facade.mat,
      ),
    );
    const roofs = rooftopEquipment(city.details);
    scene.add(roofs);
    const forest = createRainforest(scene, field, canopy, weatherUniforms);
    const fleet = createFleet(scene, field);
    const cable = cableCar(scene);
    const requested = new Set<string>();
    const loadDetail = (key: string, load: () => Promise<void>) => {
      if (requested.has(key)) return;
      requested.add(key);
      void load()
        .then(() => {
          if (dead) return;
          gl.shadowMap.needsUpdate = true;
          invalidate();
        })
        .catch((error) => {
          if (!dead)
            console.warn('Rio optional detail unavailable', key, error);
        });
    };
    let blocks: Object3D | undefined;
    const addStreets = async () => {
      const district = city.parts.find((p) => p.name === 'district')!;
      const [data, roads] = await Promise.all([
        unpack(district.name, signal),
        unpack('avenues', signal),
      ]);
      if (dead) return;
      blocks = cityGroup(district, data, facade.mat);
      blocks.add(avenues(roads, field, weatherUniforms));
      scene.add(blocks);
    };
    const camera = new PerspectiveCamera(34, 1, 0.8, 46000);
    const position = new Vector3(...RIO_VIEWS.overview.pos);
    const look = new Vector3(...RIO_VIEWS.overview.look);
    const goal = position.clone(),
      target = look.clone();
    const start = position.clone(),
      fromLook = look.clone();
    let preset: RioCameraPreset = 'overview';
    let quality = 1;
    let flying = 1;
    let duration = 0;
    let previous = 0;
    let motion = 0;
    let appliedSky: boolean | undefined;
    let lightKey = '';
    let tier: RioLodTier = 1;
    let previousRipple = 2;
    let previousShadow = -1;
    let lastQuality = 0;
    const shadowCenter = new Vector3(1e5, 0, 0);
    const shadowDir = new Vector3();
    const camForward = new Vector3();
    let lightningActive = false;
    const isMoving = () =>
      flying < 1 ||
      weatherTransitioning ||
      lightningActive ||
      position.distanceToSquared(goal) > 0.0005 ||
      look.distanceToSquared(target) > 0.0005;
    const setWeather = (next: RioWeatherPreset) => {
      weatherTarget = RIO_WEATHER_PRESETS[next];
      weatherTransitioning = true;
      invalidate();
    };
    const triggerLightning = () => {
      pendingManualStrike = true;
      lightningActive = true;
      invalidate();
    };
    const resize = (w: number, h: number, q: 1 | 2 | 3) => {
      quality = q;
      const maxPixels = [0, 3800000, 2073600, 950000][q];
      gl.setPixelRatio(
        Math.min(
          window.devicePixelRatio || 1,
          [0, 1.75, 1.35, 1][q],
          Math.sqrt(maxPixels / Math.max(w * h, 1)),
        ),
      );
      gl.setSize(w, h, false);
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
      gl.shadowMap.enabled = q !== 3;
      gl.shadowMap.needsUpdate = true;
    };
    const focusPreset = (next: RioCameraPreset) => {
      preset = next;
      start.copy(position);
      fromLook.copy(look);
      goal.set(...RIO_VIEWS[next].pos);
      target.set(...RIO_VIEWS[next].look);
      duration = Math.min(2.4, 0.58 + goal.distanceTo(start) / 2600);
      flying = 0;
    };
    const zoomBy = (delta: number, u = 0.5, v = 0.5) => {
      flying = 1;
      const offset = goal.clone().sub(target);
      const dist = offset.length();
      const next = MathUtils.clamp(
        dist * Math.exp(delta * 0.00125),
        preset === 'christ' ? 12 : 22,
        3600,
      );
      if (next < dist) {
        const side = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
        const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
        target.addScaledVector(side, (u - 0.5) * (dist - next) * 0.48);
        target.addScaledVector(up, (0.5 - v) * (dist - next) * 0.4);
      }
      goal.copy(target).add(offset.setLength(next));
      goal.y = Math.max(goal.y, field.height(goal.x, goal.z) + 4, 3);
    };
    const orbitBy = (dx: number, dy: number) => {
      flying = 1;
      const offset = goal.clone().sub(target);
      const r = offset.length();
      const theta = Math.atan2(offset.x, offset.z) - dx * 3;
      const phi = MathUtils.clamp(
        Math.acos(offset.y / r) - dy * 1.85,
        0.17,
        1.77,
      );
      goal.copy(target).add(offset.setFromSphericalCoords(r, phi, theta));
      goal.y = Math.max(3, field.height(goal.x, goal.z) + 4, goal.y);
    };
    const render: Rio3DWorldHandle['render'] = (
      time,
      palette,
      config,
      ripple,
    ) => {
      const dt = MathUtils.clamp(time - previous, 0.001, 0.065);
      previous = time;
      // Preserve wave phase across pauses, hidden tabs and slow frames.
      if (config.animated) motion += dt;
      if (flying < 1) {
        flying = config.animated ? Math.min(1, flying + dt / duration) : 1;
        const amount = MathUtils.smootherstep(flying, 0, 1);
        position.lerpVectors(start, goal, amount);
        position.y +=
          Math.min(620, start.distanceTo(goal) * 0.17) *
          Math.sin(Math.PI * amount);
        look.lerpVectors(fromLook, target, amount);
      } else {
        const damping = 1 - Math.exp(-dt * 12);
        position.lerp(goal, damping);
        look.lerp(target, damping);
      }
      position.y = Math.max(
        3,
        position.y,
        field.height(position.x, position.z) + 4,
      );
      camera.position.copy(position);
      const view = RIO_VIEWS[preset];
      const fov = Math.min(
        78,
        Math.max(
          view.fov,
          MathUtils.radToDeg(2 * Math.atan(0.35 / camera.aspect)),
        ),
      );
      camera.fov = MathUtils.lerp(camera.fov, fov, 1 - Math.exp(-dt * 12));
      if (flying === 1 && !isMoving()) camera.fov = fov;
      camera.updateProjectionMatrix();
      camera.lookAt(look);
      camera.updateMatrixWorld();
      const dist = position.distanceTo(look);
      const statueDistance = position.distanceTo(RIO_LANDMARKS.corcovado);
      const projected =
        (38 * gl.domElement.height) /
        (2 * statueDistance * Math.tan((camera.fov * Math.PI) / 360));
      tier = resolveRioLodTier(projected, tier);
      if (quality === 3 && tier === 2) tier = 1;
      if (!models.has(tier)) {
        const level = tier;
        loadDetail('model' + level, () => monument(level));
      }
      const selected = models.get(tier) ?? models.get(1);
      for (const model of models.values()) model.visible = model === selected;
      const stillLerping = lerpRioWeatherParams(
        weatherState,
        weatherTarget,
        config.animated ? 1 - Math.exp(-dt * 2.5) : 1,
      );
      weatherTransitioning = stillLerping;

      // Update shared weather uniforms (sky clouds, rain ripples, wetness, height fog, wind)
      weatherUniforms.uCloudCover.value = weatherState.cloudCover;
      weatherUniforms.uCloudDarkness.value = weatherState.cloudDarkness;
      weatherUniforms.uRain.value = weatherState.rainIntensity;
      weatherUniforms.uWind.value = weatherState.windStrength;
      weatherUniforms.uWetness.value = weatherState.wetness;
      weatherUniforms.uMistDensity.value = weatherState.mistDensity;

      // Update thunderstorm lightning & dynamic flash light
      camera.getWorldDirection(camForward);
      if (pendingManualStrike) {
        pendingManualStrike = false;
        lightningCtrl.trigger(motion, position, camForward);
      }
      const strikeState = lightningCtrl.update(
        motion,
        weatherState.stormActivity,
        position,
        camForward,
      );
      lightningActive = strikeState.flash > 0.008;
      weatherUniforms.uFlash.value = strikeState.flash;
      weatherUniforms.uFlashDir.value.copy(strikeState.direction);
      flashLight.intensity = strikeState.flash * 4.2;
      flashLight.target.position.copy(look);
      flashLight.position
        .copy(look)
        .addScaledVector(strikeState.direction, 1600);
      gl.toneMappingExposure = 1 + strikeState.flash * 0.22;

      const lighting = resolveRioAtmosphere(
        palette,
        config.colorMode,
        weatherState,
      );
      const night = lighting.isNight;
      if (!skies.has(night))
        loadDetail('sky' + night, () => environment(night));
      const nextKey = config.colorMode + String(night);
      if (
        (lightKey !== nextKey ||
          appliedSky !== night ||
          stillLerping ||
          weatherUniforms.uFogDensity.value !== lighting.fogDensity) &&
        (skies.has(night) || appliedSky === undefined)
      ) {
        const skySwitched = lightKey !== nextKey || appliedSky !== night;
        appliedSky = skies.has(night) ? night : initialNight;
        lightKey = nextKey;
        atmosphere.light(lighting, skies.get(appliedSky)!);
        facade.lights.value = lighting.windowEmissiveIntensity;
        monumentLight.intensity = lighting.monumentUplightIntensity;
        shadowDir.copy(lighting.sunDir);
        if (skySwitched) gl.shadowMap.needsUpdate = true;
      }
      const patches = terrainLod(position, quality);
      const trees = forest(position, quality);
      const boats = fleet(motion, position, quality, weatherState.windStrength);
      rain.update(
        motion,
        position,
        weatherState.rainIntensity,
        weatherState.windStrength,
        strikeState.flash,
        night,
        quality as 1 | 2 | 3,
      );
      lightningBolt.update(strikeState, position);
      cable(motion, position);
      roofs.visible = position.distanceTo(new Vector3(3120, 80, -350)) < 2800;
      if (!blocks && quality !== 3) loadDetail('streets', addStreets);
      if (blocks) blocks.visible = quality !== 3;
      const radius = statueDistance < 350 ? 78 : 520;
      if (
        lastQuality !== quality ||
        gl.shadowMap.needsUpdate ||
        (time - previousShadow > 0.18 &&
          shadowCenter.distanceTo(look) > radius * 0.2)
      ) {
        lastQuality = quality;
        previousShadow = time;
        shadowCenter.copy(look);
        sun.target.position.copy(look);
        sun.position.copy(look).addScaledVector(shadowDir, 1450);
        Object.assign(sun.shadow.camera, {
          near: 5,
          far: 3000,
          left: -radius,
          right: radius,
          top: radius,
          bottom: -radius,
        });
        sun.shadow.camera.updateProjectionMatrix();
        gl.shadowMap.needsUpdate = true;
      }
      if (ripple && ripple.age < previousRipple) {
        const ray = new Vector3(2 * ripple.u - 1, 1 - 2 * ripple.v, 0.5)
          .unproject(camera)
          .sub(position)
          .normalize();
        const hit = position.clone().addScaledVector(ray, -position.y / ray.y);
        if (ray.y < -0.01 && field.isOpenWater(hit.x, hit.z, 0)) {
          atmosphere.ripple.set(hit.x, hit.z, ripple.age);
        } else atmosphere.ripple.z = -1;
      } else if (atmosphere.ripple.z >= 0)
        atmosphere.ripple.z = ripple?.age ?? -1;
      previousRipple = ripple?.age ?? 2;
      atmosphere.update(position, motion);
      gl.render(scene, camera);
      return {
        tier,
        zoomFactor:
          new Vector3(...view.pos).distanceTo(new Vector3(...view.look)) / dist,
        activeChunks: patches.active,
        totalChunks: patches.total,
        renderedInstances: trees + boats,
      };
    };
    return {
      resize,
      render,
      focusPreset,
      zoomBy,
      orbitBy,
      setWeather,
      triggerLightning,
      isMoving,
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
