/**
 * WebGL2 GLSL shaders & atmospheric lighting presets for the 3D Rio de Janeiro
 * Volumetric Dawn/Dusk Silhouette & Sun-Path Water rendering pipeline.
 */

import type { AsciiWorldPalette, RgbColor } from './seamind-ascii-scene';
import type { DitherColorMode } from './seamind-dither-engine';

export interface RioAtmospherePreset {
  readonly isNight: boolean;
  readonly sunDir: readonly [number, number, number];
  readonly skyZenith: RgbColor;
  readonly skyHorizon: RgbColor;
  readonly fogColor: RgbColor;
  readonly fogDensity: number;
  readonly sunGlowColor: RgbColor;
  readonly sunLightColor: RgbColor;
  readonly sunIntensity: number;
  readonly hemiSkyColor: RgbColor;
  readonly hemiGroundColor: RgbColor;
  readonly hemiIntensity: number;
  readonly rimColor: RgbColor;
  readonly rimStrength: number;
  readonly terrainForest: RgbColor;
  readonly terrainRock: RgbColor;
  readonly terrainShadow: RgbColor;
  readonly waterDeep: RgbColor;
  readonly waterShallow: RgbColor;
  readonly waterSpecular: RgbColor;
  readonly statueStone: RgbColor;
  readonly statueTrim: RgbColor;
  readonly statuePlinth: RgbColor;
  readonly buildingBase: RgbColor;
  readonly windowColor: RgbColor;
  readonly windowEmissive: RgbColor;
  readonly windowEmissiveIntensity: number;
  readonly treeColor: RgbColor;
  readonly boatHull: RgbColor;
  readonly boatCabin: RgbColor;
  readonly boatSail: RgbColor;
  readonly boatSailEmissive: RgbColor;
  readonly boatSailEmissiveIntensity: number;
  readonly boatWakeOpacity: number;
}

function mixRgb(a: RgbColor, b: RgbColor, t: number): RgbColor {
  const k = Math.max(0, Math.min(1, t));
  return {
    r: Math.round(a.r + (b.r - a.r) * k),
    g: Math.round(a.g + (b.g - a.g) * k),
    b: Math.round(a.b + (b.b - a.b) * k),
  };
}

/**
 * Resolves a cohesive atmospheric light-and-shadow palette that blends seamlessly
 * with the active system theme instead of painting a flat colored backdrop.
 */
export function resolveRioAtmosphere(
  palette: AsciiWorldPalette,
  colorMode: DitherColorMode,
): RioAtmospherePreset {
  // 'emerald' -> Atmospheric Golden Dawn (Light theme) or Velvet Amber Dusk (Dark theme)
  if (colorMode === 'emerald') {
    if (palette.isDark) {
      const horizon = mixRgb(palette.background, { r: 66, g: 56, b: 52 }, 0.62);
      return {
        isNight: true,
        sunDir: [-0.3, 0.19, -0.93],
        skyZenith: mixRgb(palette.background, { r: 16, g: 22, b: 34 }, 0.72),
        skyHorizon: horizon,
        fogColor: mixRgb(palette.background, { r: 44, g: 42, b: 46 }, 0.58),
        fogDensity: 0.0064,
        sunGlowColor: { r: 244, g: 196, b: 142 },
        sunLightColor: { r: 246, g: 198, b: 148 },
        sunIntensity: 1.65,
        hemiSkyColor: { r: 108, g: 112, b: 132 },
        hemiGroundColor: { r: 22, g: 20, b: 24 },
        hemiIntensity: 0.78,
        rimColor: { r: 248, g: 204, b: 152 },
        rimStrength: 0.86,
        terrainForest: { r: 36, g: 40, b: 48 },
        terrainRock: { r: 82, g: 78, b: 80 },
        terrainShadow: { r: 19, g: 22, b: 30 },
        waterDeep: { r: 20, g: 26, b: 38 },
        waterShallow: { r: 44, g: 48, b: 58 },
        waterSpecular: { r: 252, g: 214, b: 164 },
        statueStone: { r: 218, g: 210, b: 198 },
        statueTrim: { r: 156, g: 148, b: 140 },
        statuePlinth: { r: 68, g: 66, b: 70 },
        buildingBase: { r: 78, g: 78, b: 84 },
        windowColor: { r: 44, g: 44, b: 50 },
        windowEmissive: { r: 255, g: 196, b: 112 },
        windowEmissiveIntensity: 0.74,
        treeColor: { r: 30, g: 36, b: 42 },
        boatHull: { r: 174, g: 174, b: 178 },
        boatCabin: { r: 206, g: 202, b: 198 },
        boatSail: { r: 234, g: 226, b: 214 },
        boatSailEmissive: { r: 242, g: 198, b: 146 },
        boatSailEmissiveIntensity: 0.24,
        boatWakeOpacity: 0.26,
      };
    }

    const horizon = mixRgb(
      palette.background,
      { r: 244, g: 232, b: 214 },
      0.64,
    );
    return {
      isNight: false,
      sunDir: [-0.32, 0.24, -0.92],
      skyZenith: { r: 180, g: 198, b: 214 },
      skyHorizon: horizon,
      fogColor: mixRgb(horizon, { r: 238, g: 228, b: 214 }, 0.45),
      fogDensity: 0.0058,
      sunGlowColor: { r: 255, g: 236, b: 198 },
      sunLightColor: { r: 255, g: 234, b: 200 },
      sunIntensity: 1.9,
      hemiSkyColor: { r: 214, g: 226, b: 238 },
      hemiGroundColor: { r: 98, g: 106, b: 102 },
      hemiIntensity: 0.92,
      rimColor: { r: 255, g: 230, b: 186 },
      rimStrength: 0.64,
      terrainForest: { r: 96, g: 114, b: 112 },
      terrainRock: { r: 166, g: 162, b: 154 },
      terrainShadow: { r: 74, g: 90, b: 104 },
      waterDeep: { r: 102, g: 126, b: 144 },
      waterShallow: { r: 150, g: 170, b: 178 },
      waterSpecular: { r: 255, g: 242, b: 212 },
      statueStone: { r: 240, g: 234, b: 224 },
      statueTrim: { r: 208, g: 202, b: 190 },
      statuePlinth: { r: 130, g: 132, b: 132 },
      buildingBase: { r: 218, g: 214, b: 208 },
      windowColor: { r: 98, g: 112, b: 124 },
      windowEmissive: { r: 255, g: 210, b: 142 },
      windowEmissiveIntensity: 0.08,
      treeColor: { r: 78, g: 100, b: 94 },
      boatHull: { r: 230, g: 226, b: 220 },
      boatCabin: { r: 244, g: 240, b: 234 },
      boatSail: { r: 252, g: 248, b: 238 },
      boatSailEmissive: { r: 255, g: 228, b: 184 },
      boatSailEmissiveIntensity: 0.16,
      boatWakeOpacity: 0.32,
    };
  }

  // 'cobalt' -> Serene Blue Hour (Twilight Rim & Warm Coastal Windows)
  if (colorMode === 'cobalt') {
    const horizon = { r: 44, g: 64, b: 92 };
    return {
      isNight: true,
      sunDir: [-0.28, 0.22, -0.93],
      skyZenith: { r: 16, g: 28, b: 50 },
      skyHorizon: horizon,
      fogColor: { r: 36, g: 54, b: 80 },
      fogDensity: 0.0064,
      sunGlowColor: { r: 172, g: 204, b: 242 },
      sunLightColor: { r: 178, g: 208, b: 248 },
      sunIntensity: 1.55,
      hemiSkyColor: { r: 92, g: 124, b: 168 },
      hemiGroundColor: { r: 18, g: 26, b: 40 },
      hemiIntensity: 0.85,
      rimColor: { r: 184, g: 218, b: 255 },
      rimStrength: 0.82,
      terrainForest: { r: 34, g: 49, b: 70 },
      terrainRock: { r: 72, g: 92, b: 118 },
      terrainShadow: { r: 18, g: 28, b: 44 },
      waterDeep: { r: 20, g: 34, b: 56 },
      waterShallow: { r: 38, g: 60, b: 88 },
      waterSpecular: { r: 204, g: 228, b: 255 },
      statueStone: { r: 204, g: 216, b: 232 },
      statueTrim: { r: 146, g: 162, b: 184 },
      statuePlinth: { r: 62, g: 76, b: 96 },
      buildingBase: { r: 76, g: 94, b: 118 },
      windowColor: { r: 42, g: 56, b: 76 },
      windowEmissive: { r: 255, g: 196, b: 114 },
      windowEmissiveIntensity: 0.72,
      treeColor: { r: 28, g: 44, b: 62 },
      boatHull: { r: 164, g: 180, b: 202 },
      boatCabin: { r: 194, g: 208, b: 226 },
      boatSail: { r: 218, g: 230, b: 245 },
      boatSailEmissive: { r: 160, g: 198, b: 244 },
      boatSailEmissiveIntensity: 0.24,
      boatWakeOpacity: 0.26,
    };
  }

  // 'theme' -> Auto-synced to system light (Morning Mist) or dark (Nocturnal Moonlit Rim)
  if (palette.isDark) {
    const horizon = mixRgb(palette.background, { r: 40, g: 52, b: 68 }, 0.56);
    return {
      isNight: true,
      sunDir: [-0.26, 0.23, -0.94],
      skyZenith: mixRgb(palette.background, { r: 12, g: 18, b: 28 }, 0.65),
      skyHorizon: horizon,
      fogColor: mixRgb(palette.background, { r: 32, g: 42, b: 56 }, 0.52),
      fogDensity: 0.0066,
      sunGlowColor: { r: 198, g: 216, b: 242 },
      sunLightColor: { r: 196, g: 214, b: 238 },
      sunIntensity: 1.5,
      hemiSkyColor: { r: 96, g: 116, b: 144 },
      hemiGroundColor: { r: 18, g: 22, b: 30 },
      hemiIntensity: 0.78,
      rimColor: { r: 206, g: 224, b: 248 },
      rimStrength: 0.84,
      terrainForest: { r: 34, g: 43, b: 55 },
      terrainRock: { r: 74, g: 86, b: 102 },
      terrainShadow: { r: 18, g: 24, b: 34 },
      waterDeep: { r: 18, g: 26, b: 38 },
      waterShallow: { r: 34, g: 48, b: 66 },
      waterSpecular: { r: 220, g: 232, b: 248 },
      statueStone: { r: 210, g: 218, b: 228 },
      statueTrim: { r: 148, g: 158, b: 172 },
      statuePlinth: { r: 64, g: 72, b: 84 },
      buildingBase: { r: 74, g: 84, b: 98 },
      windowColor: { r: 42, g: 48, b: 58 },
      windowEmissive: { r: 252, g: 194, b: 116 },
      windowEmissiveIntensity: 0.68,
      treeColor: { r: 28, g: 38, b: 48 },
      boatHull: { r: 168, g: 178, b: 192 },
      boatCabin: { r: 198, g: 206, b: 218 },
      boatSail: { r: 224, g: 232, b: 242 },
      boatSailEmissive: { r: 174, g: 200, b: 232 },
      boatSailEmissiveIntensity: 0.22,
      boatWakeOpacity: 0.24,
    };
  }

  // Light system theme: Refined Morning Mist (neutral paper-harmonized aerial silhouettes)
  const horizon = mixRgb(palette.background, { r: 236, g: 238, b: 240 }, 0.38);
  return {
    isNight: false,
    sunDir: [-0.3, 0.26, -0.92],
    skyZenith: mixRgb(palette.background, { r: 192, g: 206, b: 218 }, 0.62),
    skyHorizon: horizon,
    fogColor: mixRgb(palette.background, { r: 228, g: 232, b: 236 }, 0.48),
    fogDensity: 0.006,
    sunGlowColor: { r: 255, g: 244, b: 222 },
    sunLightColor: { r: 255, g: 242, b: 222 },
    sunIntensity: 1.75,
    hemiSkyColor: { r: 214, g: 224, b: 236 },
    hemiGroundColor: { r: 114, g: 118, b: 122 },
    hemiIntensity: 0.96,
    rimColor: { r: 255, g: 244, b: 226 },
    rimStrength: 0.56,
    terrainForest: { r: 108, g: 122, b: 132 },
    terrainRock: { r: 174, g: 176, b: 178 },
    terrainShadow: { r: 82, g: 98, b: 114 },
    waterDeep: { r: 122, g: 142, b: 158 },
    waterShallow: { r: 168, g: 184, b: 196 },
    waterSpecular: { r: 255, g: 248, b: 234 },
    statueStone: { r: 242, g: 240, b: 236 },
    statueTrim: { r: 210, g: 208, b: 204 },
    statuePlinth: { r: 136, g: 140, b: 146 },
    buildingBase: { r: 216, g: 218, b: 220 },
    windowColor: { r: 110, g: 122, b: 134 },
    windowEmissive: { r: 255, g: 218, b: 162 },
    windowEmissiveIntensity: 0.04,
    treeColor: { r: 92, g: 108, b: 114 },
    boatHull: { r: 228, g: 228, b: 226 },
    boatCabin: { r: 244, g: 243, b: 240 },
    boatSail: { r: 252, g: 250, b: 246 },
    boatSailEmissive: { r: 255, g: 244, b: 226 },
    boatSailEmissiveIntensity: 0.12,
    boatWakeOpacity: 0.3,
  };
}

/**
 * Volumetric Atmospheric Sky Dome (Rayleigh sky gradient + Mie sun/moon glow + soft cirrus haze)
 */
export const RIO_SKY_VERTEX = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const RIO_SKY_FRAGMENT = /* glsl */ `
  precision highp float;

  uniform vec3 uSunDir;
  uniform vec3 uSkyZenith;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSunGlowColor;
  uniform float uTime;

  varying vec3 vWorldDir;

  void main() {
    vec3 dir = normalize(vWorldDir);
    vec3 sun = normalize(uSunDir);

    // Smooth atmospheric Rayleigh dome gradient
    float h = clamp(dir.y, 0.0, 1.0);
    vec3 sky = mix(uSkyHorizon, uSkyZenith, pow(h, 0.56));

    // Soft horizon atmospheric mist veil
    float horizonBand = exp(-abs(dir.y) * 9.5);
    sky = mix(sky, uSkyHorizon, horizonBand * 0.65);

    // Volumetric Mie scattering halo + crisp celestial sun/moon core
    float sunDot = max(0.0, dot(dir, sun));
    float broadGlow = pow(sunDot, 6.0) * 0.34;
    float tightGlow = pow(sunDot, 64.0) * 0.58;
    float sunDisk = smoothstep(0.9968, 0.9992, sunDot) * 0.85;
    sky += uSunGlowColor * (broadGlow + tightGlow + sunDisk);

    // Subtle high-altitude wispy cloud bands
    if (dir.y > 0.03) {
      vec2 cloudUv = dir.xz / (dir.y + 0.24);
      float drift = uTime * 0.014;
      float wispA = sin(cloudUv.x * 1.4 + drift + sin(cloudUv.y * 1.1) * 0.9);
      float wispB = cos(cloudUv.x * 2.7 - cloudUv.y * 1.6 - drift * 0.7);
      float cloud = smoothstep(0.32, 0.92, wispA * 0.55 + wispB * 0.45);
      float cloudFade = smoothstep(0.03, 0.22, dir.y) * (1.0 - smoothstep(0.45, 0.85, dir.y));
      vec3 cloudTint = mix(uSkyHorizon, uSunGlowColor, 0.35 + broadGlow);
      sky = mix(sky, cloudTint, cloud * cloudFade * 0.18);
    }

    gl_FragColor = vec4(sky, 1.0);
  }
`;

/**
 * Multi-Layer Atmospheric Silhouette Terrain Shader:
 * Sculpted granite/forest shading + backlit Fresnel ridge rim + volumetric height/aerial fog.
 */
export const RIO_TERRAIN_VERTEX = /* glsl */ `
  attribute float aShade;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vShade;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vShade = aShade;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

export const RIO_TERRAIN_FRAGMENT = /* glsl */ `
  precision highp float;

  uniform vec3 uSunDir;
  uniform vec3 uForestColor;
  uniform vec3 uRockColor;
  uniform vec3 uShadowColor;
  uniform vec3 uFogColor;
  uniform vec3 uSunGlowColor;
  uniform vec3 uRimColor;
  uniform float uRimStrength;
  uniform float uFogDensity;

  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vShade;

  float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    vec3 n = normalize(vNormal);
    vec3 sun = normalize(uSunDir);
    vec3 viewVec = cameraPosition - vWorldPos;
    float dist = length(viewVec);
    vec3 v = viewVec / max(0.0001, dist);

    // Granite cliffs (Sugarloaf / Corcovado cheeks) vs lush Atlantic hillside forest
    float slope = 1.0 - clamp(n.y, 0.0, 1.0);
    float microTex = noise(vWorldPos.xz * 0.26) * 0.14 + noise(vWorldPos.xz * 0.78) * 0.06;
    float granite = smoothstep(0.28, 0.68, slope) * smoothstep(2.2, 9.5, vWorldPos.y);
    vec3 albedo = mix(uForestColor, uRockColor, granite) * (0.92 + microTex);

    // Soft coastal sand/shoreline rim near water level
    float shore = 1.0 - smoothstep(0.0, 1.15, abs(vWorldPos.y - 0.18));
    albedo = mix(albedo, uRockColor * 1.12, shore * 0.35);

    // Sculpted wrapped diffuse + ambient sky fill so silhouettes always carry rich tonal gradation
    float ndl = dot(n, sun);
    float diffuse = smoothstep(-0.22, 0.88, ndl);
    float skyFill = 0.5 + 0.5 * n.y;
    vec3 lit = mix(uShadowColor * (0.78 + 0.22 * skyFill), albedo * (0.85 + 0.38 * vShade), diffuse * 0.82 + 0.18);

    // Sunlit warm grazing highlight on cliff facets facing the sun
    float cliffSpec = pow(max(0.0, ndl), 4.0) * granite * 0.24;
    lit += uSunGlowColor * cliffSpec;

    // Luminous Fresnel silhouette rim along ridge crests backlit by the sun/moon
    float fresnel = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.8);
    float backLit = 0.32 + 0.68 * pow(max(0.0, dot(-v, sun)), 1.6);
    float ridgeElevation = smoothstep(1.5, 13.0, vWorldPos.y);
    lit += uRimColor * fresnel * backLit * ridgeElevation * uRimStrength * 0.58;

    // Volumetric Aerial Perspective + Height Fog + Sun In-Scattering (separates 4-5 mountain layers!)
    float heightFactor = exp(-max(0.0, vWorldPos.y) * 0.052);
    float distFog = 1.0 - exp(-dist * uFogDensity * (0.88 + 0.45 * heightFactor));
    float farHorizon = smoothstep(55.0, 195.0, dist);
    float fogAmount = clamp(max(distFog, farHorizon * 0.88), 0.0, 0.96);

    float sunScatter = pow(max(0.0, dot(-v, sun)), 5.0);
    vec3 aerialTint = mix(uFogColor, uSunGlowColor, sunScatter * 0.42);

    vec3 finalRgb = mix(lit, aerialTint, fogAmount);
    gl_FragColor = vec4(finalRgb, 1.0);
  }
`;

/**
 * Guanabara Bay Specular Sun-Path Water Shader:
 * Multi-harmonic wave normals + Fresnel sky reflection + sparkling sun/moon light path + gentle click ripple.
 */
export const RIO_WATER_VERTEX = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

export const RIO_WATER_FRAGMENT = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uWaterDeep;
  uniform vec3 uWaterShallow;
  uniform vec3 uWaterSpecular;
  uniform vec3 uSkyHorizon;
  uniform vec3 uFogColor;
  uniform vec3 uSunGlowColor;
  uniform float uFogDensity;
  uniform vec3 uRippleWorld; // x, z, age (0..1, <0 inactive)

  varying vec3 vWorldPos;

  void main() {
    vec3 viewVec = cameraPosition - vWorldPos;
    float dist = length(viewVec);
    vec3 v = viewVec / max(0.0001, dist);
    vec3 sun = normalize(uSunDir);

    // Distance-damped multi-harmonic wave slope for clean anti-aliased water shimmer
    float detailFade = 1.0 - smoothstep(28.0, 155.0, dist);
    vec2 p = vWorldPos.xz;
    float t = uTime;

    float dX =
      cos(p.x * 0.42 + p.y * 0.68 - t * 0.95) * 0.036 +
      cos(p.x * 1.18 - p.y * 0.92 + t * 1.35) * 0.022 * detailFade +
      cos(p.x * 2.45 + p.y * 1.85 - t * 1.9) * 0.012 * detailFade;
    float dZ =
      sin(p.y * 0.56 - p.x * 0.31 + t * 0.88) * 0.042 +
      sin(p.y * 1.32 + p.x * 0.78 - t * 1.45) * 0.024 * detailFade +
      sin(p.y * 2.8 - p.x * 1.45 + t * 2.1) * 0.014 * detailFade;

    // Optional soft interactive water ripple ring on click
    if (uRippleWorld.z >= 0.0 && uRippleWorld.z < 1.0) {
      vec2 toR = p - uRippleWorld.xy;
      float rDist = length(toR);
      float ringPos = uRippleWorld.z * 26.0;
      float ringEnv = exp(-abs(rDist - ringPos) * 0.55) * (1.0 - uRippleWorld.z);
      float waveSlope = cos((rDist - ringPos) * 2.2) * ringEnv * 0.09;
      vec2 rDir = toR / max(0.05, rDist);
      dX += rDir.x * waveSlope;
      dZ += rDir.y * waveSlope;
    }

    vec3 n = normalize(vec3(-dX, 1.0, -dZ));

    // Schlick Fresnel sky reflection
    float fresnel = 0.06 + 0.94 * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.2);
    float coveMask = exp(-length(p - vec2(2.0, -14.0)) * 0.026);
    vec3 waterBody = mix(uWaterDeep, uWaterShallow, coveMask * 0.55);
    vec3 baseReflect = mix(waterBody, uSkyHorizon, clamp(fresnel * 0.86, 0.0, 0.92));

    // Dual-lobe specular Sun/Moon shimmering light path across Guanabara Bay
    vec3 halfVec = normalize(sun + v);
    float ndh = max(0.0, dot(n, halfVec));
    float broadPath = pow(ndh, 28.0) * 0.42;
    float crispGlint = pow(ndh, 210.0) * 1.15;
    vec3 color = baseReflect + uWaterSpecular * (broadPath + crispGlint);

    // Distance atmospheric horizon blend with sun in-scattering
    float fogAmount = clamp(1.0 - exp(-dist * uFogDensity * 1.06), 0.0, 0.97);
    float sunScatter = pow(max(0.0, dot(-v, sun)), 5.0);
    vec3 aerialTint = mix(uFogColor, uSunGlowColor, sunScatter * 0.44);

    color = mix(color, aerialTint, fogAmount);
    gl_FragColor = vec4(color, 1.0);
  }
`;
