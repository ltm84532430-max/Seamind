import {
  BufferGeometry,
  Float32BufferAttribute,
  Points,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { Environment } from '../weather/state';
import { swell } from '../ocean/waves';
import { common } from '../shaders/common';
import { random } from '../world/layout';

// Persist world-space samples along the actual path so a turn leaves a curved wake.
export function wake(env: Environment, width: number, stern: number) {
  const count = 1200,
    coords = new Float32BufferAttribute(new Float32Array(count * 3), 3);
  const params = new Float32BufferAttribute(new Float32Array(count * 4), 4);
  const g = new BufferGeometry();
  g.setAttribute('position', coords);
  g.setAttribute('foam', params);
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: env,
    vertexShader:
      common +
      swell +
      `
 attribute vec4 foam;
 varying float opacity;
 void main(){
 float age=max(0.,clock-foam.x);
 vec3 p=position+vec3(foam.y,0.,foam.z)*age;
 p.y=surface(p.xz)+.055+max(0.,foam.w*age-4.9*age*age);
 vec4 mv=viewMatrix*vec4(p,1.);
 gl_Position=projectionMatrix*mv;
 gl_PointSize=clamp((.12+age*.14)*pixelScale*projectionMatrix[1][1]/max(1.,-mv.z),1.25,36.);
 opacity=step(.001,foam.x)*(1.-smoothstep(.15,4.6,age))*(1.-haze(p));
 }`,
    fragmentShader:
      common +
      `varying float opacity;void main(){
 float d=length(gl_PointCoord-.5);
 float foam=noise2(gl_PointCoord*10.);
 gl_FragColor=vec4(.64,.76,.79,opacity*(1.-smoothstep(.05,.5,d))*(.085+.39*foam));
 }`,
  });
  const particles = new Points(g, mat);
  particles.frustumCulled = false;
  const rng = random(220);
  let next = 0,
    previous = -1;
  function update(pos: Vector3, heading: Vector3, speed: number, impact = 0) {
    const t = env.clock.value;
    if (t === previous) return;
    const dt = Math.max(0, Math.min(0.1, t - previous));
    previous = t;
    if (speed < 0.4 && impact < 0.1) return;
    const amount = Math.ceil(
      dt * (85 + Math.min(1, speed / 10) * 140 + impact * 160),
    );
    for (let i = 0; i < amount; i++) {
      const side = rng() * 2 - 1,
        offset = side * width * 0.48;
      const dist = impact > 0.3 ? -stern : stern + rng() * dt * speed;
      const lateral =
        side * (0.65 + rng() * 1.36) * Math.min(1, speed / 2 + impact);
      coords.setXYZ(
        next,
        pos.x - heading.x * dist - heading.z * offset,
        0,
        pos.z - heading.z * dist + heading.x * offset,
      );
      params.setXYZW(
        next,
        t,
        -heading.z * lateral,
        heading.x * lateral,
        rng() * (Math.min(speed * 0.23, 3) + impact * 6),
      );
      next = (next + 1) % count;
    }
    coords.needsUpdate = params.needsUpdate = true;
  }
  return { particles, update };
}
