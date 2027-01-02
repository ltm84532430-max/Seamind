import * as THREE from 'three';

export type FolioLightingPreset = 'lamp' | 'daylight' | 'night';

export interface FolioLightingConfig {
  id: FolioLightingPreset;
  label: string;
  backgroundHex: string;
  paperTint: THREE.Color;
  gutterShadowStrength: number;
  lampColor: THREE.Color;
  lampDirection: THREE.Vector3;
  ambientLevel: number;
  diffuseLevel: number;
  paperEdgeHex: string;
  paperEdgeShadowHex: string;
}

export function getFolioLightingConfig(
  preset: FolioLightingPreset,
): FolioLightingConfig {
  if (preset === 'daylight') {
    return {
      id: 'daylight',
      label: '日光桌',
      backgroundHex: '#c8cdd3',
      paperTint: new THREE.Color('#fbfaf6'),
      gutterShadowStrength: 0.44,
      lampColor: new THREE.Color('#fffdf9'),
      lampDirection: new THREE.Vector3(-0.34, 0.86, 0.36).normalize(),
      ambientLevel: 0.66,
      diffuseLevel: 0.42,
      paperEdgeHex: '#ede9df',
      paperEdgeShadowHex: '#b9b4a8',
    };
  }
  if (preset === 'night') {
    return {
      id: 'night',
      label: '深夜桌',
      backgroundHex: '#17191e',
      paperTint: new THREE.Color('#dfd3be'),
      gutterShadowStrength: 0.56,
      lampColor: new THREE.Color('#ffdcb0'),
      lampDirection: new THREE.Vector3(-0.42, 0.82, 0.38).normalize(),
      ambientLevel: 0.44,
      diffuseLevel: 0.58,
      paperEdgeHex: '#c6ba9f',
      paperEdgeShadowHex: '#8d7f68',
    };
  }
  // Default: warm tungsten desk lamp matching Folio's museum-textbook warmth
  return {
    id: 'lamp',
    label: '暖台灯',
    backgroundHex: '#7d6c58',
    paperTint: new THREE.Color('#f4e8d2'),
    gutterShadowStrength: 0.52,
    lampColor: new THREE.Color('#ffeed4'),
    lampDirection: new THREE.Vector3(-0.46, 0.82, 0.34).normalize(),
    ambientLevel: 0.54,
    diffuseLevel: 0.52,
    paperEdgeHex: '#e7dac2',
    paperEdgeShadowHex: '#b3a388',
  };
}

const FOLIO_PAGE_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const FOLIO_PAGE_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uPageTex;
uniform float uHasTexture;
uniform vec3 uPaperTint;
uniform vec3 uLampColor;
uniform vec3 uLampDir;
uniform float uAmbient;
uniform float uDiffuse;
uniform float uGutterStrength;
/** 0.0 = right page (gutter at uv.x = 0), 1.0 = left page (gutter at uv.x = 1) */
uniform float uGutterSide;
/** Dynamic cast shadow from an active turning sheet [0..1] */
uniform float uTurnShadow;
uniform float uTurnShadowPos;
uniform float uTurnShadowWidth;
/** 1.0 when rendering the airborne turning sheet itself (enables curl highlight & paper translucency) */
uniform float uIsTurningSheet;
uniform float uTurnProgress;

varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// Oren-Nayar physically-based rough matte diffuse reflectance for uncoated cotton-rag book paper
float orenNayarDiffuse(vec3 N, vec3 L, vec3 V, float roughness) {
  float sigma2 = roughness * roughness;
  float A = 1.0 - 0.5 * (sigma2 / (sigma2 + 0.33));
  float B = 0.45 * (sigma2 / (sigma2 + 0.09));
  float ndl = clamp(dot(N, L), 0.0, 1.0);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float thetaL = acos(ndl);
  float thetaV = acos(ndv);
  float alpha = max(thetaL, thetaV);
  float beta = min(thetaL, thetaV);
  vec3 lProj = L - N * ndl;
  vec3 vProj = V - N * ndv;
  float cosPhi = max(0.0, dot(normalize(lProj + vec3(1e-5)), normalize(vProj + vec3(1e-5))));
  float wrapNdl = clamp((dot(N, L) + 0.28) / 1.28, 0.0, 1.0);
  return wrapNdl * (A + B * cosPhi * sin(alpha) * tan(min(beta, 1.45)));
}

void main() {
  // Sample crisp PDF page canvas (or clean warm book paper when loading/blank)
  vec3 rawTex = uHasTexture > 0.5
    ? texture2D(uPageTex, vUv).rgb
    : vec3(0.985, 0.98, 0.968);

  // Multi-octave anisotropic laid-paper & cotton-rag fiber microstructure (matte, zero plastic sheen)
  float grainFine = (hash21(floor(vUv * vec2(440.0, 620.0))) - 0.5) * 0.020;
  float grainFiberX = (hash21(floor(vUv * vec2(120.0, 560.0))) - 0.5) * 0.013;
  float grainBroad = (hash21(floor(vUv * vec2(44.0, 60.0))) - 0.5) * 0.014;
  float laidRibs = sin(vUv.y * 540.0) * 0.0035;
  vec3 paperBase = uPaperTint + vec3(grainFine + grainFiberX + grainBroad + laidRibs);

  // Ink-on-paper multiply blend keeps crisp dark PDF typography with warm paper substrate
  vec3 albedo = rawTex * paperBase;
  float paperLuma = dot(rawTex, vec3(0.299, 0.587, 0.114));

  // Distance from the central spine gutter [0 at spine .. 1 at outer fore-edge]
  float distFromSpine = mix(vUv.x, 1.0 - vUv.x, uGutterSide);

  // Asymmetric physical spine crease ambient occlusion:
  // Upper-left desk lamp casts a noticeably deeper, broader trough shadow on the
  // ascending inner wall of the right page (uGutterSide < 0.5) while catching a
  // subtle warm grazing highlight along each page's convex inner arch crest.
  float rightSideBias = 1.0 - uGutterSide;
  float creaseWidth = mix(0.155, 0.215, rightSideBias);
  float gutterCrease = 1.0 - smoothstep(0.0, creaseWidth, distFromSpine);
  float gutterDeep = 1.0 - smoothstep(0.0, 0.046, distFromSpine);
  float gutterAO = 1.0 - uGutterStrength * (
    gutterCrease * mix(0.46, 0.58, rightSideBias) +
    gutterDeep * mix(0.48, 0.54, rightSideBias)
  );

  // Delicate convex arch crest sheen catching overhead tungsten lamp
  float archCrest = exp(-pow((distFromSpine - 0.26) / 0.14, 2.0));
  float crestBoost = 1.0 + archCrest * mix(0.032, 0.046, rightSideBias);

  // Soft outer-edge wear vignette (almost imperceptible, frames the sheet like real paper)
  float outerEdge = smoothstep(0.93, 1.0, distFromSpine);
  float topBotEdge = smoothstep(0.465, 0.5, abs(vUv.y - 0.5));
  float edgeShade = 1.0 - (outerEdge * 0.068 + topBotEdge * 0.052);

  // Physically-based Oren-Nayar rough-paper diffuse from the warm overhead desk lamp
  vec3 N = normalize(gl_FrontFacing ? vWorldNormal : -vWorldNormal);
  vec3 L = normalize(uLampDir);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float roughDiffuse = orenNayarDiffuse(N, L, V, 0.52);

  // Subtle horizontal desk-lamp distance falloff (warmer/brighter near top-left lamp)
  float lampFalloff = clamp(1.06 - length(vWorldPos.xz - vec2(-1.55, -1.15)) * 0.072, 0.74, 1.08);

  vec3 lighting = (vec3(uAmbient) + uLampColor * (uDiffuse * roughDiffuse)) * lampFalloff * crestBoost;

  // Dynamic soft shadow band cast by a page currently arching overhead during a turn
  float castWidth = max(0.06, uTurnShadowWidth);
  float castDist = (distFromSpine - uTurnShadowPos) / castWidth;
  float castBand = exp(-castDist * castDist * 1.8) * uTurnShadow;
  float castFactor = 1.0 - castBand * 0.42;

  // Cylindrical curl specular sheen & view-dependent warm subsurface transmittance on turning leaves
  // (dark printed ink subtly attenuates transmitted light while blank paper margins glow softly)
  float turnArc = sin(3.14159265 * uTurnProgress);
  float ridgeSheen = uIsTurningSheet * turnArc * exp(-pow((distFromSpine - 0.58) / 0.24, 2.0)) * 0.075;
  float sssAngle = 0.42 + 0.58 * pow(clamp(dot(-L, V), 0.0, 1.0), 2.2);
  float inkTransmit = mix(0.28, 1.0, smoothstep(0.18, 0.85, paperLuma));
  vec3 backlitGlow = uIsTurningSheet * turnArc * uLampColor * (0.056 * sssAngle * inkTransmit) * smoothstep(0.0, 0.78, distFromSpine);
  float edgeRim = uIsTurningSheet * turnArc * smoothstep(0.955, 1.0, distFromSpine) * 0.085;

  vec3 finalColor = albedo * (lighting + vec3(ridgeSheen + edgeRim)) * gutterAO * edgeShade * castFactor + backlitGlow;
  gl_FragColor = vec4(finalColor, 1.0);

  #include <colorspace_fragment>
}
`;

export function createFolioPageMaterial(
  gutterSide: 'left' | 'right',
  lighting: FolioLightingConfig,
  texture: THREE.Texture | null = null,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FOLIO_PAGE_VERTEX_SHADER,
    fragmentShader: FOLIO_PAGE_FRAGMENT_SHADER,
    side: THREE.FrontSide,
    uniforms: {
      uPageTex: { value: texture },
      uHasTexture: { value: texture ? 1.0 : 0.0 },
      uPaperTint: { value: lighting.paperTint.clone() },
      uLampColor: { value: lighting.lampColor.clone() },
      uLampDir: { value: lighting.lampDirection.clone() },
      uAmbient: { value: lighting.ambientLevel },
      uDiffuse: { value: lighting.diffuseLevel },
      uGutterStrength: { value: lighting.gutterShadowStrength },
      uGutterSide: { value: gutterSide === 'left' ? 1.0 : 0.0 },
      uTurnShadow: { value: 0.0 },
      uTurnShadowPos: { value: 0.15 },
      uTurnShadowWidth: { value: 0.22 },
      uIsTurningSheet: { value: 0.0 },
      uTurnProgress: { value: 0.0 },
    },
  });
}

export function applyLightingToPageMaterial(
  material: THREE.ShaderMaterial,
  lighting: FolioLightingConfig,
): void {
  (material.uniforms.uPaperTint.value as THREE.Color).copy(lighting.paperTint);
  (material.uniforms.uLampColor.value as THREE.Color).copy(lighting.lampColor);
  (material.uniforms.uLampDir.value as THREE.Vector3).copy(
    lighting.lampDirection,
  );
  material.uniforms.uAmbient.value = lighting.ambientLevel;
  material.uniforms.uDiffuse.value = lighting.diffuseLevel;
  material.uniforms.uGutterStrength.value = lighting.gutterShadowStrength;
}
