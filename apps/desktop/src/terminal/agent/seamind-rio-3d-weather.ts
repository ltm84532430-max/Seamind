import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  MathUtils,
  Mesh,
  ShaderMaterial,
  Vector3,
  type Scene,
} from 'three';
import { newRandom } from './seamind-rio-3d-geometry';

export type RioWeatherPreset = 'clear' | 'mist' | 'overcast' | 'rain' | 'storm';

export interface RioWeatherParams {
  cloudCover: number;
  cloudDarkness: number;
  rainIntensity: number;
  windStrength: number;
  wetness: number;
  mistDensity: number;
  fogMultiplier: number;
  sunAttenuation: number;
  stormActivity: number;
  windowBoost: number;
}

export const RIO_WEATHER_STORAGE_KEY = 'seamind.agent.rioWeather.v1';

export const RIO_WEATHER_OPTIONS: ReadonlyArray<{
  id: RioWeatherPreset;
  label: string;
  hint: string;
}> = [
  { id: 'clear', label: '晴朗', hint: '里约晴空与微风海面' },
  { id: 'mist', label: '晨雾', hint: '海湾低空云海与半山薄雾' },
  { id: 'overcast', label: '阴云', hint: '厚重层积云与柔和漫反射光' },
  { id: 'rain', label: '细雨', hint: '热带阵雨、水面雨点与湿滑反光' },
  {
    id: 'storm',
    label: '雷暴',
    hint: '乌云压顶、狂风骤雨与闪电脉冲（再点可触发闪电）',
  },
];

export const RIO_WEATHER_PRESETS: Record<RioWeatherPreset, RioWeatherParams> = {
  clear: {
    cloudCover: 0.14,
    cloudDarkness: 0.0,
    rainIntensity: 0.0,
    windStrength: 0.12,
    wetness: 0.0,
    mistDensity: 0.08,
    fogMultiplier: 1.0,
    sunAttenuation: 1.0,
    stormActivity: 0.0,
    windowBoost: 0.0,
  },
  mist: {
    cloudCover: 0.42,
    cloudDarkness: 0.14,
    rainIntensity: 0.0,
    windStrength: 0.16,
    wetness: 0.24,
    mistDensity: 0.88,
    fogMultiplier: 1.55,
    sunAttenuation: 0.72,
    stormActivity: 0.0,
    windowBoost: 0.18,
  },
  overcast: {
    cloudCover: 0.78,
    cloudDarkness: 0.48,
    rainIntensity: 0.0,
    windStrength: 0.34,
    wetness: 0.18,
    mistDensity: 0.32,
    fogMultiplier: 1.48,
    sunAttenuation: 0.44,
    stormActivity: 0.0,
    windowBoost: 0.45,
  },
  rain: {
    cloudCover: 0.88,
    cloudDarkness: 0.68,
    rainIntensity: 0.62,
    windStrength: 0.58,
    wetness: 0.82,
    mistDensity: 0.52,
    fogMultiplier: 1.92,
    sunAttenuation: 0.3,
    stormActivity: 0.0,
    windowBoost: 0.72,
  },
  storm: {
    cloudCover: 0.97,
    cloudDarkness: 0.92,
    rainIntensity: 1.0,
    windStrength: 0.96,
    wetness: 1.0,
    mistDensity: 0.72,
    fogMultiplier: 2.38,
    sunAttenuation: 0.18,
    stormActivity: 1.0,
    windowBoost: 1.0,
  },
};

export function isRioWeatherPreset(value: unknown): value is RioWeatherPreset {
  return (
    value === 'clear' ||
    value === 'mist' ||
    value === 'overcast' ||
    value === 'rain' ||
    value === 'storm'
  );
}

export function readStoredRioWeather(): RioWeatherPreset {
  if (typeof window === 'undefined') return 'clear';
  try {
    const raw = window.localStorage.getItem(RIO_WEATHER_STORAGE_KEY);
    if (isRioWeatherPreset(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return 'clear';
}

export function writeStoredRioWeather(preset: RioWeatherPreset): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RIO_WEATHER_STORAGE_KEY, preset);
  } catch {
    // ignore storage errors
  }
}

export function cloneRioWeatherParams(p: RioWeatherParams): RioWeatherParams {
  return { ...p };
}

export function lerpRioWeatherParams(
  current: RioWeatherParams,
  target: RioWeatherParams,
  alpha: number,
): boolean {
  const t = MathUtils.clamp(alpha, 0, 1);
  let moving = false;
  const keys = Object.keys(current) as Array<keyof RioWeatherParams>;
  for (const key of keys) {
    const diff = target[key] - current[key];
    if (Math.abs(diff) > 0.0015) {
      current[key] += diff * t;
      moving = true;
    } else {
      current[key] = target[key];
    }
  }
  return moving;
}

export interface RioLightningState {
  flash: number;
  boltAlpha: number;
  direction: Vector3;
  strikeOrigin: Vector3;
  strikeCount: number;
}

/**
 * Natural double/triple-flicker tropical thunderstorm lightning envelope.
 * Pure deterministic simulation suitable for both real-time rendering and unit tests.
 */
export function evaluateLightningEnvelope(ageSec: number): {
  flash: number;
  boltAlpha: number;
} {
  if (ageSec < 0 || ageSec > 0.62) return { flash: 0, boltAlpha: 0 };
  // Primary fierce stroke (0.00..0.09s)
  const p1 = Math.exp(-Math.pow((ageSec - 0.028) / 0.024, 2));
  // Rapid secondary restrike (0.11..0.24s)
  const p2 = 0.86 * Math.exp(-Math.pow((ageSec - 0.145) / 0.032, 2));
  // Subtle third cloud-sheet reverberation (0.24..0.52s)
  const p3 = 0.34 * Math.exp(-Math.pow((ageSec - 0.275) / 0.085, 2));
  const flash = MathUtils.clamp(p1 + p2 + p3, 0, 1);
  const boltAlpha = MathUtils.clamp(p1 * 1.15 + p2 * 0.95, 0, 1);
  return { flash, boltAlpha };
}

export class RioLightningController {
  private rand = newRandom(90817);
  private nextStrikeAt = -1;
  private activeStart = -10;
  private strikeCount = 0;
  private readonly direction = new Vector3(0.4, 0.28, -0.87).normalize();
  private readonly strikeOrigin = new Vector3(1200, 1250, -900);

  trigger(nowSec: number, camPos: Vector3, camForward: Vector3): void {
    this.activeStart = nowSec;
    this.strikeCount += 1;
    this.nextStrikeAt = nowSec + 4.4 + this.rand() * 4.8;

    // Place bolt cleanly within the visible forward sky arc (slightly off-center)
    const forwardXZ = new Vector3(camForward.x, 0, camForward.z);
    if (forwardXZ.lengthSq() < 1e-4) forwardXZ.set(1, 0, 0);
    forwardXZ.normalize();
    const sideXZ = new Vector3(-forwardXZ.z, 0, forwardXZ.x);

    const dist = 950 + this.rand() * 1450;
    const lateral = (this.rand() - 0.5) * dist * 0.92;
    const cloudY = Math.max(camPos.y + 380, 1080 + this.rand() * 240);

    this.strikeOrigin
      .copy(camPos)
      .addScaledVector(forwardXZ, dist)
      .addScaledVector(sideXZ, lateral);
    this.strikeOrigin.y = cloudY;

    this.direction.copy(this.strikeOrigin).sub(camPos).normalize();
  }

  update(
    nowSec: number,
    stormActivity: number,
    camPos: Vector3,
    camForward: Vector3,
  ): RioLightningState {
    if (stormActivity < 0.35) {
      this.nextStrikeAt = -1;
    } else if (this.nextStrikeAt < 0) {
      // Prompt dramatic opening strike ~1.0s after switching into thunderstorm
      this.nextStrikeAt = nowSec + 1.05;
    } else if (nowSec >= this.nextStrikeAt) {
      this.trigger(nowSec, camPos, camForward);
    }

    const age = nowSec - this.activeStart;
    const env = evaluateLightningEnvelope(age);
    const scale = MathUtils.clamp(stormActivity * 1.15, 0, 1);

    return {
      flash: env.flash * scale,
      boltAlpha: env.boltAlpha * scale,
      direction: this.direction,
      strikeOrigin: this.strikeOrigin,
      strikeCount: this.strikeCount,
    };
  }
}

export interface RioRainSystem {
  mesh: Mesh;
  update(
    time: number,
    camPos: Vector3,
    rainIntensity: number,
    windStrength: number,
    lightningFlash: number,
    isNight: boolean,
    quality: 1 | 2 | 3,
  ): void;
}

/**
 * Single-draw-call GPU-wrapped 3D wind-slanted rain curtain around the camera.
 * Zero per-frame CPU particle iteration; wraps seamlessly across a 110×64×110m volume.
 */
export function createRainSystem(scene: Scene): RioRainSystem {
  const dropCount = 2400;
  const boxW = 110;
  const boxH = 64;
  const rand = newRandom(314159);

  // 2 triangles (6 vertices) per elongated raindrop streak billboard
  const positions = new Float32Array(dropCount * 6 * 3);
  const corners = new Float32Array(dropCount * 6 * 2);
  const seeds = new Float32Array(dropCount * 6 * 3);

  const quadCorners: ReadonlyArray<[number, number]> = [
    [-1, 0],
    [1, 0],
    [-1, 1],
    [1, 0],
    [1, 1],
    [-1, 1],
  ];

  for (let i = 0; i < dropCount; i += 1) {
    const px = rand() * boxW;
    const py = rand() * boxH;
    const pz = rand() * boxW;
    const speed = 28 + rand() * 20;
    const len = 1.65 + rand() * 1.85;
    const alphaSeed = 0.32 + rand() * 0.68;

    for (let v = 0; v < 6; v += 1) {
      const idx = i * 6 + v;
      positions[idx * 3] = px;
      positions[idx * 3 + 1] = py;
      positions[idx * 3 + 2] = pz;
      corners[idx * 2] = quadCorners[v]![0];
      corners[idx * 2 + 1] = quadCorners[v]![1];
      seeds[idx * 3] = speed;
      seeds[idx * 3 + 1] = len;
      seeds[idx * 3 + 2] = alphaSeed;
    }
  }

  const geom = new BufferGeometry();
  geom.setAttribute('position', new BufferAttribute(positions, 3));
  geom.setAttribute('aCorner', new BufferAttribute(corners, 2));
  geom.setAttribute('aSeed', new BufferAttribute(seeds, 3));

  const uClock = { value: 0 };
  const uCam = { value: new Vector3() };
  const uRain = { value: 0 };
  const uWind = { value: 0 };
  const uFlash = { value: 0 };
  const uNight = { value: 0 };

  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: {
      uClock,
      uCam,
      uRain,
      uWind,
      uFlash,
      uNight,
      uBox: { value: new Vector3(boxW, boxH, boxW) },
    },
    vertexShader: /* glsl */ `
      attribute vec2 aCorner;
      attribute vec3 aSeed;
      uniform float uClock;
      uniform vec3 uCam;
      uniform float uRain;
      uniform float uWind;
      uniform vec3 uBox;
      varying vec2 vUv;
      varying float vFade;

      void main() {
        float speed = aSeed.x * (0.85 + 0.55 * uWind);
        float streakLen = aSeed.y * (0.75 + 0.65 * uRain + 0.35 * uWind);
        vec3 windVel = vec3(7.5 + 18.0 * uWind, -speed, 3.0 + 7.5 * uWind);

        vec3 rel = mod(position + windVel * uClock - uCam, uBox) - uBox * 0.5;
        vec3 worldBase = uCam + rel;

        // Avoid blocking pixels right on top of the lens
        float dist = length(rel);
        float nearFade = smoothstep(3.2, 9.5, dist);
        float farFade = 1.0 - smoothstep(uBox.x * 0.34, uBox.x * 0.5, dist);
        vFade = nearFade * farFade * aSeed.z;

        // Orient quad ribbon along rain velocity vector facing camera
        vec3 dir = normalize(-windVel);
        vec3 toCam = normalize(uCam - worldBase);
        vec3 side = normalize(cross(dir, toCam));
        float width = 0.026 + 0.016 * uRain;

        vec3 worldPos = worldBase + side * (aCorner.x * width) + dir * (aCorner.y * streakLen);
        vUv = vec2(aCorner.x * 0.5 + 0.5, aCorner.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uRain;
      uniform float uFlash;
      uniform float uNight;
      varying vec2 vUv;
      varying float vFade;

      void main() {
        float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
        float along = sin(vUv.y * 3.14159265);
        float alpha = across * along * vFade * uRain * mix(0.24, 0.32, uNight);
        alpha *= (1.0 + uFlash * 1.45);
        if (alpha < 0.004) discard;
        vec3 col = mix(vec3(0.74, 0.84, 0.94), vec3(0.56, 0.72, 0.92), uNight);
        col = mix(col, vec3(0.88, 0.95, 1.0), min(1.0, uFlash));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const mesh = new Mesh(geom, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  mesh.visible = false;
  scene.add(mesh);

  return {
    mesh,
    update(
      time,
      camPos,
      rainIntensity,
      windStrength,
      lightningFlash,
      isNight,
      quality,
    ) {
      if (rainIntensity < 0.015) {
        mesh.visible = false;
        return;
      }
      mesh.visible = true;
      const activeDrops = Math.max(
        240,
        Math.round(
          dropCount *
            MathUtils.clamp(rainIntensity * 1.05, 0.15, 1) *
            (quality === 3 ? 0.45 : quality === 2 ? 0.72 : 1),
        ),
      );
      geom.setDrawRange(0, activeDrops * 6);
      uClock.value = time;
      uCam.value.copy(camPos);
      uRain.value = rainIntensity;
      uWind.value = windStrength;
      uFlash.value = lightningFlash;
      uNight.value = isNight ? 1 : 0;
    },
  };
}

export interface RioLightningBoltFx {
  group: Group;
  update(state: RioLightningState, camPos: Vector3): void;
}

function buildBoltSegments(
  origin: Vector3,
  groundY: number,
  seed: number,
): Array<{ a: Vector3; b: Vector3; width: number }> {
  const rand = newRandom(seed * 7919 + 137);
  const segs: Array<{ a: Vector3; b: Vector3; width: number }> = [];

  const buildChain = (
    start: Vector3,
    end: Vector3,
    depth: number,
    width: number,
  ) => {
    const steps = depth === 0 ? 18 : 7;
    let prev = start.clone();
    const span = start.distanceTo(end);
    const jitterScale = span * (depth === 0 ? 0.075 : 0.11);

    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const next = new Vector3().lerpVectors(start, end, t);
      if (i < steps) {
        const env = Math.sin(t * Math.PI);
        next.x += (rand() - 0.5) * 2 * jitterScale * env;
        next.z += (rand() - 0.5) * 2 * jitterScale * env;
      }
      segs.push({ a: prev, b: next, width: width * (1 - t * 0.45) });

      // Spawn forked branches along the upper/middle trunk
      if (
        depth < 2 &&
        i >= 3 &&
        i <= steps - 4 &&
        rand() < (depth === 0 ? 0.34 : 0.18)
      ) {
        const branchEnd = next.clone();
        const drop = (end.y - start.y) * (0.28 + rand() * 0.25);
        branchEnd.x += (rand() - 0.5) * span * 0.44;
        branchEnd.z += (rand() - 0.5) * span * 0.44;
        branchEnd.y += drop;
        buildChain(next, branchEnd, depth + 1, width * 0.54);
      }
      prev = next;
    }
  };

  const target = new Vector3(
    origin.x + (rand() - 0.5) * 320,
    groundY,
    origin.z + (rand() - 0.5) * 320,
  );
  buildChain(origin, target, 0, 5.4);
  return segs;
}

/**
 * Procedural 3D forked lightning bolt rendered as a camera-facing glowing ribbon mesh.
 * Rebuilt only when a new strike triggers (every ~5-9s), zero per-frame allocations.
 */
export function createLightningBolt(scene: Scene): RioLightningBoltFx {
  const group = new Group();
  const maxSegs = 96;
  const positions = new Float32Array(maxSegs * 6 * 3);
  const uvs = new Float32Array(maxSegs * 6 * 2);

  const geom = new BufferGeometry();
  geom.setAttribute('position', new BufferAttribute(positions, 3));
  geom.setAttribute('uv', new BufferAttribute(uvs, 2));
  geom.setDrawRange(0, 0);

  const uAlpha = { value: 0 };
  const uCoreColor = { value: new Color(0xf4faff) };
  const uGlowColor = { value: new Color(0x7cc4ff) };

  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: {
      uAlpha,
      uCoreColor,
      uGlowColor,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha;
      uniform vec3 uCoreColor;
      uniform vec3 uGlowColor;
      varying vec2 vUv;
      void main() {
        float d = abs(vUv.x * 2.0 - 1.0);
        float core = exp(-d * d * 24.0);
        float halo = exp(-d * d * 3.2) * 0.72;
        float alpha = (core + halo) * uAlpha;
        if (alpha < 0.005) discard;
        vec3 col = mix(uGlowColor, uCoreColor, core);
        gl_FragColor = vec4(col * (1.2 + core * 1.4), alpha);
      }
    `,
  });

  const mesh = new Mesh(geom, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 12;
  group.add(mesh);
  group.visible = false;
  scene.add(group);

  let builtStrike = -1;
  const dir = new Vector3();
  const toCam = new Vector3();
  const side = new Vector3();

  return {
    group,
    update(state, camPos) {
      if (state.boltAlpha < 0.02 || state.strikeCount <= 0) {
        group.visible = false;
        return;
      }
      if (builtStrike !== state.strikeCount) {
        builtStrike = state.strikeCount;
        const segs = buildBoltSegments(
          state.strikeOrigin,
          12,
          state.strikeCount,
        );
        const count = Math.min(maxSegs, segs.length);
        let pIdx = 0;
        let uvIdx = 0;

        for (let i = 0; i < count; i += 1) {
          const { a, b, width } = segs[i]!;
          dir.subVectors(b, a).normalize();
          toCam.subVectors(camPos, a).normalize();
          side.crossVectors(dir, toCam);
          if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
          side.normalize();

          // Scale ribbon width gently with distance so distant bolts remain crisp
          const distScale = MathUtils.clamp(
            a.distanceTo(camPos) / 1100,
            0.7,
            2.4,
          );
          const halfW = width * distScale;

          const aL = [
            a.x - side.x * halfW,
            a.y - side.y * halfW,
            a.z - side.z * halfW,
          ];
          const aR = [
            a.x + side.x * halfW,
            a.y + side.y * halfW,
            a.z + side.z * halfW,
          ];
          const bL = [
            b.x - side.x * halfW,
            b.y - side.y * halfW,
            b.z - side.z * halfW,
          ];
          const bR = [
            b.x + side.x * halfW,
            b.y + side.y * halfW,
            b.z + side.z * halfW,
          ];

          const verts = [aL, aR, bL, aR, bR, bL];
          const quadUvs = [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 0],
            [1, 1],
            [0, 1],
          ];
          for (let v = 0; v < 6; v += 1) {
            positions[pIdx++] = verts[v]![0]!;
            positions[pIdx++] = verts[v]![1]!;
            positions[pIdx++] = verts[v]![2]!;
            uvs[uvIdx++] = quadUvs[v]![0]!;
            uvs[uvIdx++] = quadUvs[v]![1]!;
          }
        }
        (geom.attributes.position as BufferAttribute).needsUpdate = true;
        (geom.attributes.uv as BufferAttribute).needsUpdate = true;
        geom.setDrawRange(0, count * 6);
      }

      uAlpha.value = state.boltAlpha;
      group.visible = true;
    },
  };
}
