import { Color } from 'three';

// Both viewports write display-space RGB directly. Keep the legend in that space too.
const stops = [
  [0.105, 0.23, 0.58],
  [0.02, 0.59, 0.77],
  [0.2, 0.78, 0.65],
  [1.0, 0.73, 0.255],
];
const tintWeight = 0.12;
export const defaultSurfaceTint = '#0ea5e9';

export function surfaceLegend(tint = defaultSurfaceTint, flat = false) {
  const ink = new Color(tint).convertLinearToSRGB();
  const colors = stops.map(([r, g, b]) =>
    new Color(r, g, b).lerp(ink, tintWeight),
  );
  const css = (color: Color) => '#' + color.getHexString('srgb-linear');
  if (flat) return css(colors[1].lerp(colors[2], 0.5));
  return `linear-gradient(to right, ${colors.map(css).join(', ')})`;
}

const rgb = stops.map(
  (stop) => `vec3(${stop.map((v) => v.toFixed(3)).join(',')})`,
);
export const surfaceStyleGLSL = /* glsl */ `
  vec3 shadeSurface(float h, vec3 tint, float dark, vec3 normalView, vec3 toEye) {
    float t = clamp(h, 0.0, 1.0) * 3.0;
    vec3 low = mix(${rgb[0]}, ${rgb[1]}, min(1.0, t));
    vec3 mid = mix(low, ${rgb[2]}, clamp(t - 1.0, 0.0, 1.0));
    vec3 base = mix(mix(mid, ${rgb[3]}, max(0.0, t - 2.0)), tint, ${tintWeight});
    vec3 N = normalize(normalView);
    vec3 V = normalize(toEye);
    // Sample curvature before face-forwarding, so silhouettes do not form
    // an artificial crease. Bound its contrast at low zoom.
    float curvature = min(length(dFdx(N)) + length(dFdy(N)), 0.2);
    if (dot(N,V) < 0.0) N = -N;
    vec3 L = normalize(vec3(-0.45,0.72,0.58));
    float diffuse = dot(N,L)*0.5+0.5;
    float spec = pow(max(dot(N,normalize(L+V)),0.0),32.0);
    float rim = pow(clamp(1.0-dot(N,V),0.0,1.0),3.0);
    float hemiAmbient = mix(0.47, 0.55, N.y*0.5+0.5);
    return base * (hemiAmbient + 0.57*diffuse + 0.05*dark - 0.3*curvature)
      + vec3(0.13*spec) + vec3(0.08,0.15,0.18)*rim;
  }

  // Width in screen pixels, faded before curves alias at grazing angles.
  float isoline(float level, float radius) {
    float w = fwidth(level);
    float d = abs(fract(level + 0.5) - 0.5) / max(w, 1e-7);
    return (1.0 - smoothstep(radius - 0.5, radius + 0.5, d))
      * smoothstep(0.0, 1e-6, w) * (1.0 - smoothstep(0.25, 0.55, w));
  }
`;
