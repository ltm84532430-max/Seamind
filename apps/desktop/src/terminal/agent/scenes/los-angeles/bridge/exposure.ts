import {
  AdditiveBlending,
  DoubleSide,
  Group,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
} from 'three';
import type { Environment } from '../weather/state';
import type { Bridge } from '../world/layout';
import { common } from '../shaders/common';
// A short shutter interval integrated along each carriageway in local metres.
// Keep the bands depth-tested against the structural steel even in reflection passes.
export function exposure(b: Bridge, env: Environment) {
  const root = new Group();
  root.position.set(...b.origin);
  root.rotation.y = b.yaw;
  for (const direction of [-1, 1]) {
    const ribbon = new Mesh(
      new PlaneGeometry(2 * b.end, 5.5),
      new ShaderMaterial({
        side: DoubleSide,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        uniforms: { ...env, direction: { value: direction } },
        vertexShader: `varying vec2 local;varying vec3 P;
 void main(){
 local=position.xy;
 P=(modelMatrix*vec4(position,1.)).xyz;
 gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
 }`,
        fragmentShader:
          common +
          `
 uniform float direction; varying vec2 local;varying vec3 P;
 void main(){
 float x=local.x-clock*direction*19.7;
 float pulses=noise2(vec2(x*.031,direction))*.69+noise2(vec2(x*.14,13.))*.31;
 float y=abs(local.y);
 float lights=(.42+1.1*pulses)*(.68*exp(-5.*y*y)+.31*exp(-1.2*y));
 vec3 hue=direction>0.?vec3(.89,.89,1.):vec3(1.,.24,.071);
 lights*=.68+.34*climate.z+.19*climate.y;
 gl_FragColor=vec4(hue*lights*(1.-haze(P)*.64),1.);
 }`,
      }),
    );
    ribbon.position.set(0, b.deck + 1.47, direction * 14.5);
    root.add(ribbon);
  }
  return root;
}
