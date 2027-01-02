import * as T from 'three';
import { defaultSurfaceTint, surfaceStyleGLSL } from './surface-style';

export interface SurfaceShaderSteps {
  xStep: number;
  yStep: number;
  zStep: number;
}

/** Same surface as the object editor, with contours locked to the analysis axes. */
export function createInstitutionalSurfaceMaterial(
  zMin: number,
  zMax: number,
  steps: SurfaceShaderSteps,
  isDark: boolean,
  graph: boolean,
  tint = defaultSurfaceTint,
): T.ShaderMaterial {
  const mat = new T.ShaderMaterial({
    uniforms: {
      uZMin: { value: zMin },
      uZMax: { value: zMax },
      uStep: { value: new T.Vector3(steps.xStep, steps.yStep, steps.zStep) },
      uIsDark: { value: isDark ? 1.0 : 0.0 },
      uIsGraph: { value: graph ? 1.0 : 0.0 },
      uTint: { value: new T.Color(tint).convertLinearToSRGB() },
      uProbePos: { value: new T.Vector3(0, 0, 0) },
      uHasProbe: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <clipping_planes_pars_vertex>

      attribute vec3 aMathPos;
      varying vec3 vMathPos;
      varying vec3 vViewNormal;

      void main() {
        vMathPos = aMathPos;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewNormal = normalize(normalMatrix * normal);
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
      uniform vec3 uTint;
      uniform vec3 uProbePos;
      uniform float uHasProbe;

      varying vec3 vMathPos;
      varying vec3 vViewNormal;

      ${surfaceStyleGLSL}

      void main() {
        #include <clipping_planes_fragment>
        float span = uZMax - uZMin;
        float h = span > 0.0 ? (vMathPos.z - uZMin) / span : 0.5;
        // The analysis camera is orthographic, so all viewing rays are parallel.
        vec3 color = shadeSurface(h, uTint, uIsDark, vViewNormal, vec3(0.0,0.0,1.0));

        vec3 cell = vMathPos / max(uStep, vec3(1e-30));
        float grid = max(isoline(cell.x,0.51), isoline(cell.y,0.51));
        color = mix(color, vec3(0.03,0.12,0.24), mix(0.05,0.10,uIsGraph)*grid);
        if (span > 0.0) {
          float lines = max(0.17*isoline(cell.z*2.0,0.55), 0.36*isoline(cell.z,0.75));
          color = mix(color, vec3(0.98,1.0,1.0), lines);
        }

        float luma = dot(color, vec3(0.299, 0.587, 0.114));
        if (uHasProbe > 0.5) {
          vec2 stepXY = max(uStep.xy, vec2(1e-4));
          vec2 relNorm = (vMathPos.xy - uProbePos.xy) / stepXY;
          float dProbe = length(relNorm);
          float fwProbe = max(fwidth(dProbe), 1e-4);
          float outerRing = 1.0 - smoothstep(0.75 * fwProbe, 1.85 * fwProbe, abs(dProbe - 0.22));
          float innerGlow = exp(-dProbe * dProbe * 28.0) * 0.16;
          vec3 reticleInk = mix(vec3(0.99, 0.99, 1.0), vec3(0.10, 0.12, 0.16), smoothstep(0.55, 0.80, luma));
          color = mix(color, reticleInk, clamp(outerRing * 0.62 + innerGlow, 0.0, 0.78));
        }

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

export function setSurfaceShaderProbe(
  mat: T.ShaderMaterial,
  probePoint: readonly [number, number, number] | null | undefined,
): void {
  if (probePoint) {
    (mat.uniforms.uProbePos.value as T.Vector3).set(
      probePoint[0],
      probePoint[1],
      probePoint[2],
    );
    mat.uniforms.uHasProbe.value = 1.0;
  } else {
    mat.uniforms.uHasProbe.value = 0.0;
  }
}

export function updateSurfaceShaderUniforms(
  mat: T.ShaderMaterial,
  zMin: number,
  zMax: number,
  steps: SurfaceShaderSteps,
  isDark: boolean,
  graph: boolean,
  probePoint?: readonly [number, number, number] | null,
) {
  mat.uniforms.uZMin.value = zMin;
  mat.uniforms.uZMax.value = zMax;
  (mat.uniforms.uStep.value as T.Vector3).set(
    steps.xStep,
    steps.yStep,
    steps.zStep,
  );
  mat.uniforms.uIsDark.value = isDark ? 1.0 : 0.0;
  mat.uniforms.uIsGraph.value = graph ? 1.0 : 0.0;
  if (probePoint !== undefined) {
    setSurfaceShaderProbe(mat, probePoint);
  }
}
