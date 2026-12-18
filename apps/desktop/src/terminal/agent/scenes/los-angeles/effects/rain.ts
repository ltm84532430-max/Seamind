import {
  BufferGeometry,
  Float32BufferAttribute,
  LineSegments,
  ShaderMaterial,
} from 'three';
import { random } from '../world/layout';
import { common } from '../shaders/common';
import type { Environment } from '../weather/state';
export function shower(env: Environment) {
  const rng = random(19045),
    verts = [];
  for (let i = 0; i < 4600; i++) {
    const x = rng() * 104 - 52,
      y = rng() * 48 - 24,
      z = rng() * 104 - 52;
    verts.push(x, y, z, x, y, z);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(verts, 3));
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: env,
    vertexShader:
      common +
      `
 varying float opacity;
 void main(){
 float tip=float(gl_VertexID%2);
 float seed=hash(position.xz);
 vec3 p=position+vec3(clock*3.4,-clock*(14.+seed*6.),clock*.65);
 p=mod(p-cameraPosition,vec3(104.,48.,104.))-vec3(52.,24.,52.);
 float dist=length(p);
 p+=cameraPosition+vec3(-.087,.47,-.013)*tip;
 opacity=step(0.,p.y)*climate.y*(1.-smoothstep(12.,51.,dist))*(.07+.17*seed)*(1.-tip*.88);
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
 }`,
    fragmentShader: `varying float opacity;void main(){gl_FragColor=vec4(.79,.87,1.,opacity);}`,
  });
  const rain = new LineSegments(g, mat);
  rain.frustumCulled = false;
  return rain;
}
