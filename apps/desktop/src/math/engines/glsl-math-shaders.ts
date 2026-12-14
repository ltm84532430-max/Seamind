import * as THREE from 'three';

/**
 * Institutional GLSL ES 3D Surface Material with:
 * - Screen-space derivative (`fwidth`) anti-aliased iso-contour lines
 * - Per-pixel grid contour shading (Wolfram / MATLAB / Desmos 3D style)
 * - Perceptual scientific colormap (Indigo -> Teal -> Emerald -> Amber)
 * - Blinn-Phong key lighting + soft Fresnel rim highlight
 */
export function createSurfaceContourShaderMaterial(options: {
  zMin: number;
  zMax: number;
  dark: boolean;
  showContours: boolean;
  contourCount?: number;
}): THREE.ShaderMaterial {
  const { zMin, zMax, dark, showContours, contourCount = 12 } = options;

  return new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    uniforms: {
      uZMin: { value: zMin },
      uZMax: { value: Math.max(zMin + 1e-4, zMax) },
      uDark: { value: dark ? 1.0 : 0.0 },
      uShowContours: { value: showContours ? 1.0 : 0.0 },
      uContourCount: { value: contourCount },
      uLightDir: { value: new THREE.Vector3(0.55, 0.78, 0.42).normalize() },
    },
    vertexShader: /* glsl */ `
      attribute float aRawZ;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying float vRawZ;

      void main() {
        vRawZ = aRawZ;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uZMin;
      uniform float uZMax;
      uniform float uDark;
      uniform float uShowContours;
      uniform float uContourCount;
      uniform vec3 uLightDir;

      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying float vRawZ;

      vec3 scientificColormap(float t, float dark) {
        float x = clamp(t, 0.0, 1.0);
        vec3 c0 = mix(vec3(0.14, 0.24, 0.56), vec3(0.11, 0.22, 0.52), dark);
        vec3 c1 = mix(vec3(0.06, 0.52, 0.68), vec3(0.08, 0.58, 0.72), dark);
        vec3 c2 = mix(vec3(0.10, 0.72, 0.48), vec3(0.14, 0.76, 0.52), dark);
        vec3 c3 = mix(vec3(0.95, 0.64, 0.14), vec3(0.98, 0.68, 0.18), dark);
        if (x < 0.35) return mix(c0, c1, x / 0.35);
        if (x < 0.70) return mix(c1, c2, (x - 0.35) / 0.35);
        return mix(c2, c3, (x - 0.70) / 0.30);
      }

      void main() {
        float normZ = clamp((vRawZ - uZMin) / max(1e-5, uZMax - uZMin), 0.0, 1.0);
        vec3 baseCol = scientificColormap(normZ, uDark);

        vec3 N = normalize(vNormalView);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(vViewPos);
        vec3 L = normalize(uLightDir);
        vec3 H = normalize(L + V);

        float diff = max(dot(N, L), 0.0);
        float spec = pow(max(dot(N, H), 0.0), 32.0) * 0.22;
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.5) * 0.14;
        vec3 shaded = baseCol * (0.48 + 0.58 * diff) + vec3(spec) + vec3(0.55, 0.80, 1.0) * fresnel;

        // Analytic anti-aliased iso-contour lines using screen-space derivatives
        if (uShowContours > 0.5) {
          float level = normZ * uContourCount;
          float df = fwidth(level);
          float distToLine = abs(fract(level - 0.5) - 0.5) / max(df, 1e-4);
          float lineAlpha = 1.0 - smoothstep(0.65, 1.45, distToLine);
          vec3 lineColor = uDark > 0.5 ? vec3(0.06, 0.09, 0.15) : vec3(1.0, 1.0, 1.0);
          shaded = mix(shaded, lineColor, lineAlpha * 0.42);
        }

        gl_FragColor = vec4(shaded, 0.90);
      }
    `,
  });
}
