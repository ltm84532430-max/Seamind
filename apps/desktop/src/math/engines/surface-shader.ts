import * as T from 'three';

export interface SurfaceShaderSteps {
  xStep: number;
  yStep: number;
  zStep: number;
}

/**
 * Institutional Thermodynamic Thermal 3D Manifold ShaderMaterial:
 * - Perceptually uniform scientific Blackbody / Thermal-IR colormap
 *   (cryogenic indigo -> deep cobalt -> thermal crimson-violet -> vermilion -> molten orange -> radiant gold)
 * - Crisp screen-space anti-aliased (`fwidth`) iso-Z isotherm contour rings aligned 1:1 to Z ticks,
 *   with adaptive dark/light ink contrast across cold troughs vs hot luminous peaks
 * - Fine orthogonal X/Y parametric graticule ribs aligned to X/Y ticks
 * - Soft architectural studio lighting + grazing rim definition + darkened underside
 * - Native Three.js clippingPlanes compatibility
 */
export function createInstitutionalSurfaceMaterial(
  zMin: number,
  zMax: number,
  steps: SurfaceShaderSteps,
  isDark: boolean,
  graph: boolean,
): T.ShaderMaterial {
  const mat = new T.ShaderMaterial({
    uniforms: {
      uZMin: { value: zMin },
      uZMax: { value: Math.max(zMax, zMin + 1e-6) },
      uStep: { value: new T.Vector3(steps.xStep, steps.yStep, steps.zStep) },
      uIsDark: { value: isDark ? 1.0 : 0.0 },
      uIsGraph: { value: graph ? 1.0 : 0.0 },
      uLightDirA: { value: new T.Vector3(0.42, 0.62, 0.66).normalize() },
      uLightDirB: { value: new T.Vector3(-0.62, 0.28, 0.5).normalize() },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <clipping_planes_pars_vertex>

      attribute vec3 aMathPos;
      varying vec3 vMathPos;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      void main() {
        vMathPos = aMathPos;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
        #include <clipping_planes_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <clipping_planes_pars_fragment>

      uniform float uZMin;
      uniform float uZMax;
      uniform vec3 uStep;
      uniform float uIsDark;
      uniform float uIsGraph;
      uniform vec3 uLightDirA;
      uniform vec3 uLightDirB;

      varying vec3 vMathPos;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      // Scientific Thermodynamic / Thermal-IR Colormap (Cold Indigo -> Cobalt -> Crimson -> Vermilion -> Molten Orange -> Peak Gold)
      vec3 sampleThermalRamp(float t, float isDark) {
        vec3 c0 = mix(vec3(0.11, 0.16, 0.40), vec3(0.07, 0.11, 0.30), isDark); // cryogenic indigo
        vec3 c1 = mix(vec3(0.15, 0.34, 0.68), vec3(0.11, 0.27, 0.60), isDark); // deep thermal cobalt
        vec3 c2 = mix(vec3(0.55, 0.18, 0.46), vec3(0.50, 0.15, 0.44), isDark); // thermal violet-crimson
        vec3 c3 = mix(vec3(0.81, 0.24, 0.18), vec3(0.82, 0.24, 0.17), isDark); // radiant vermilion red
        vec3 c4 = mix(vec3(0.92, 0.52, 0.13), vec3(0.95, 0.55, 0.13), isDark); // molten thermal orange
        vec3 c5 = mix(vec3(0.96, 0.84, 0.44), vec3(0.99, 0.89, 0.54), isDark); // incandescent gold-white peak

        float s = clamp(t, 0.0, 1.0) * 5.0;
        if (s < 1.0) return mix(c0, c1, s);
        if (s < 2.0) return mix(c1, c2, s - 1.0);
        if (s < 3.0) return mix(c2, c3, s - 2.0);
        if (s < 4.0) return mix(c3, c4, s - 3.0);
        return mix(c4, c5, s - 4.0);
      }

      // Screen-space anti-aliased hairline distance to integer multiples of stepSize
      float aaGridLine(float coord, float stepSize, float widthPx) {
        if (stepSize <= 1e-9) return 0.0;
        float scaled = coord / stepSize;
        float dist = abs(fract(scaled - 0.5) - 0.5);
        float fw = max(fwidth(scaled), 1e-5);
        return 1.0 - smoothstep(widthPx * 0.55 * fw, widthPx * 1.45 * fw, dist);
      }

      // Screen-space anti-aliased line strictly at coord == 0
      float aaZeroLine(float coord, float widthPx) {
        float fw = max(fwidth(coord), 1e-5);
        return 1.0 - smoothstep(widthPx * 0.55 * fw, widthPx * 1.55 * fw, abs(coord));
      }

      void main() {
        #include <clipping_planes_fragment>

        float zFrac = clamp((vMathPos.z - uZMin) / max(uZMax - uZMin, 1e-6), 0.0, 1.0);
        vec3 baseColor = sampleThermalRamp(zFrac, uIsDark);

        // Calibrated architectural two-point matte lighting (preserves thermal hue without glossy plastic sheen)
        vec3 N = normalize(vViewNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(vViewDir);

        float diffA = max(dot(N, uLightDirA), 0.0);
        float diffB = max(dot(N, uLightDirB), 0.0);
        float ndotv = max(dot(N, V), 0.0);
        float fresnel = pow(1.0 - ndotv, 3.0);

        float ambient = mix(0.62, 0.52, uIsDark);
        float shade = ambient + diffA * 0.42 + diffB * 0.14;
        if (!gl_FrontFacing) shade *= mix(0.84, 0.74, uIsDark);

        vec3 color = baseColor * shade;

        // Subtle matte mineral sheen (controlled, zero plastic highlight blob)
        vec3 H = normalize(uLightDirA + V);
        float sheen = pow(max(dot(N, H), 0.0), 20.0) * 0.06;
        color += vec3(1.0, 0.96, 0.92) * sheen;

        // Quiet rim definition against dark canvas
        vec3 rimTint = mix(vec3(0.20, 0.24, 0.34), vec3(0.76, 0.82, 0.92), uIsDark);
        color = mix(color, rimTint, fresnel * mix(0.06, 0.13, uIsDark));

        // 1. Adaptive-contrast iso-Z thermal isotherms aligned to Z major ticks
        float zMajor = aaGridLine(vMathPos.z, uStep.z, 1.05);
        float zSub = aaGridLine(vMathPos.z, uStep.z * 0.5, 0.8);
        float zZero = aaZeroLine(vMathPos.z, 1.4);

        // 2. Fine orthogonal X/Y parametric ribs
        float xRib = aaGridLine(vMathPos.x, uStep.x, 0.82);
        float yRib = aaGridLine(vMathPos.y, uStep.y, 0.82);
        float graticule = max(xRib, yRib) * mix(0.07, 0.14, uIsGraph);

        // Adaptive isotherm ink: light ink on cold dark troughs, crisp dark ink on hot bright peaks!
        float luma = dot(color, vec3(0.299, 0.587, 0.114));
        vec3 isothermInk = mix(vec3(0.95, 0.97, 1.0), vec3(0.14, 0.10, 0.08), smoothstep(0.45, 0.72, luma));
        vec3 ribInk = mix(vec3(0.04, 0.06, 0.11), vec3(0.12, 0.09, 0.07), smoothstep(0.4, 0.7, luma));

        color = mix(color, ribInk, graticule);
        color = mix(color, isothermInk, zSub * 0.07);
        color = mix(color, isothermInk, zMajor * 0.24);
        color = mix(color, vec3(0.98, 0.98, 1.0), zZero * 0.38);

        gl_FragColor = vec4(color, 1.0);
      }
    `,
    side: T.DoubleSide,
    clipping: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });

  return mat;
}

export function updateSurfaceShaderUniforms(
  mat: T.ShaderMaterial,
  zMin: number,
  zMax: number,
  steps: SurfaceShaderSteps,
  isDark: boolean,
  graph: boolean,
) {
  mat.uniforms.uZMin.value = zMin;
  mat.uniforms.uZMax.value = Math.max(zMax, zMin + 1e-6);
  (mat.uniforms.uStep.value as T.Vector3).set(
    steps.xStep,
    steps.yStep,
    steps.zStep,
  );
  mat.uniforms.uIsDark.value = isDark ? 1.0 : 0.0;
  mat.uniforms.uIsGraph.value = graph ? 1.0 : 0.0;
}
