import type { MarineConfig } from '../world/layout';
// The same three directional spectra feed buoyancy and near-water vertex displacement.
export function surface(
  waves: MarineConfig['waves'],
  x: number,
  z: number,
  t: number,
  wind: number,
) {
  let height = 0;
  for (const [a, kx, kz, speed] of waves)
    height += a * Math.sin(kx * x + kz * z - speed * t);
  return height * wind * Math.min(1, Math.max(0, -z / 30));
}
export const swell = `
uniform vec4 waves[3];
uniform float wind;
float surface(vec2 v){
 float y=0.;
 for(int i=0;i<3;++i)y+=waves[i].x*sin(dot(v,waves[i].yz)-waves[i].w*clock);
 return wind*y*clamp(-v.y/30.,0.,1.);
}`;
