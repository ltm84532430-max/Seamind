import * as THREE from 'three';

/**
 * Institutional GLSL ES 3D Surface Material with:
 * - Screen-space derivative (`fwidth`) 2-tier anti-aliased iso-contour lines + adaptive ink contrast
 * - Fine orthogonal parametric micro-graticule ribs (`fwidth`)
 * - Screen-space mean curvature cavity/ridge cue (`dFdx`/`dFdy`) for clear saddle & basin perception
 * - Perceptual scientific colormap (Indigo -> Teal -> Emerald -> Amber)
 * - Calibrated matte hemisphere studio lighting + quiet Fresnel rim (zero plastic specular blob)
 */
export function createSurfaceContourShaderMaterial(options: {
  zMin: number;
  zMax: number;
  dark: boolean;
  showContours: boolean;
  contourCount?: number;
  showGrid?: boolean;
}): THREE.ShaderMaterial {
  const {
    zMin,
    zMax,
    dark,
    showContours,
    contourCount = 12,
    showGrid = true,
  } = options;

  return new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    uniforms: {
      uZMin: { value: zMin },
      uZMax: { value: Math.max(zMin + 1e-4, zMax) },
      uDark: { value: dark ? 1.0 : 0.0 },
      uShowContours: { value: showContours ? 1.0 : 0.0 },
      uContourCount: { value: contourCount },
      uShowGrid: { value: showGrid ? 1.0 : 0.0 },
      uLightDir: { value: new THREE.Vector3(0.55, 0.78, 0.42).normalize() },
      uFillDir: { value: new THREE.Vector3(-0.58, 0.34, -0.45).normalize() },
    },
    vertexShader: /* glsl */ `
      attribute float aRawZ;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vModelPos;
      varying float vRawZ;

      void main() {
        vRawZ = aRawZ;
        vModelPos = position;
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
      uniform float uShowGrid;
      uniform vec3 uLightDir;
      uniform vec3 uFillDir;

      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vModelPos;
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

      float aaLine(float coord, float widthPx) {
        float fw = max(fwidth(coord), 1e-4);
        float d = abs(fract(coord - 0.5) - 0.5) / fw;
        return 1.0 - smoothstep(widthPx * 0.55, widthPx * 1.45, d);
      }

      void main() {
        float normZ = clamp((vRawZ - uZMin) / max(1e-5, uZMax - uZMin), 0.0, 1.0);
        vec3 baseCol = scientificColormap(normZ, uDark);

        vec3 N = normalize(vNormalView);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(vViewPos);
        vec3 L = normalize(uLightDir);
        vec3 L2 = normalize(uFillDir);
        vec3 H = normalize(L + V);

        // Screen-space curvature cavity/ridge cue
        vec3 dNx = dFdx(N);
        vec3 dNy = dFdy(N);
        vec3 dPx = dFdx(-vViewPos);
        vec3 dPy = dFdy(-vViewPos);
        float pSpan = max(length(dPx) + length(dPy), 1e-4);
        float curv = clamp((dot(dNx, dPx) + dot(dNy, dPy)) / (pSpan * pSpan) * 0.15, -1.0, 1.0);
        float cavity = 1.0 + curv * mix(0.055, 0.08, uDark);

        // Calibrated studio hemisphere + two-point matte lighting
        float hemi = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 hemiCol = mix(
          mix(vec3(0.84, 0.85, 0.88), vec3(0.50, 0.54, 0.62), uDark),
          mix(vec3(0.98, 0.99, 1.0), vec3(0.84, 0.90, 0.98), uDark),
          hemi
        );
        float diff = max(dot(N, L), 0.0);
        float fill = max(dot(N, L2), 0.0);
        float mineralSheen = pow(max(dot(N, H), 0.0), 22.0) * 0.075;
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8) * mix(0.07, 0.13, uDark);

        vec3 shadeMul = hemiCol * mix(0.54, 0.46, uDark) + vec3(diff * 0.46 + fill * 0.14);
        if (!gl_FrontFacing) shadeMul *= mix(0.84, 0.76, uDark);
        vec3 shaded = baseCol * shadeMul * cavity + vec3(mineralSheen) + vec3(0.65, 0.84, 1.0) * fresnel;

        float luma = dot(shaded, vec3(0.299, 0.587, 0.114));
        vec3 adaptiveInk = mix(vec3(0.95, 0.98, 1.0), vec3(0.09, 0.11, 0.15), smoothstep(0.46, 0.72, luma));

        // Fine orthogonal parametric micro-graticule ribs
        if (uShowGrid > 0.5) {
          float gx = aaLine(vModelPos.x * 2.0, 0.75);
          float gz = aaLine(vModelPos.z * 2.0, 0.75);
          shaded = mix(shaded, adaptiveInk, max(gx, gz) * 0.09);
        }

        // Analytic 2-tier anti-aliased iso-contour lines
        if (uShowContours > 0.5) {
          float level = normZ * uContourCount;
          float majorAlpha = aaLine(level, 1.05);
          float minorAlpha = aaLine(level * 2.0, 0.75);
          shaded = mix(shaded, adaptiveInk, minorAlpha * 0.12);
          shaded = mix(shaded, adaptiveInk, majorAlpha * 0.36);
        }

        gl_FragColor = vec4(shaded, 0.92);
      }
    `,
  });
}
