import {
  BackSide,
  DoubleSide,
  Mesh,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
} from 'three';
import { common, vertex } from '../shaders/common';
import type { Environment } from '../weather/state';
import { random, type City } from '../world/layout';
export function horizon(
  scene: Scene,
  env: Environment,
  { seed, terrain }: City['world'],
) {
  const sky = new Mesh(
    new SphereGeometry(11800, 48, 24),
    new ShaderMaterial({
      uniforms: env,
      side: BackSide,
      depthWrite: false,
      vertexShader: vertex,
      fragmentShader:
        common +
        `
 varying vec3 P;
 void main(){
 vec3 dir=normalize(P-cameraPosition);
 float v=clamp(dir.y*2.4,0.,1.);
 float wisps=noise2(dir.xz*5.+dir.y*10.+clock*.001)*.7+noise2(dir.xz*20.+dir.y*46.)*.3;
 vec3 c=mix(vec3(.392,.465,.562),vec3(.052,.088,.147),sqrt(v));
 c+=.053*(wisps-.5);
 float moon=length(dir-normalize(vec3(.045,.08,-1.)));
 c*=climate.w;
 c+=vec3(.44,.392,.32)*(1.-smoothstep(.006,.00665,moon)+.11*exp(-moon*36.))*(1.-.74*climate.y);
 gl_FragColor=vec4(c,1.);
 }`,
    }),
  );
  sky.renderOrder = -100;
  scene.add(sky);
  const r = random(seed);
  for (let k = 0; k < terrain.horizonLayers; k++) {
    const g = new PlaneGeometry(14500, 3100, 420, 51).rotateX(-Math.PI / 2);
    const a = g.attributes.position;
    for (let i = 0; i < a.count; i++) {
      const x = a.getX(i),
        z = a.getZ(i),
        t = (1550 - z) / 3100;
      const swell =
        Math.sin(x * 0.003 + k + 0.4 * t) * 0.31 +
        Math.sin(x * 0.0013 + k * 9 + t) * 0.51 +
        Math.sin(x * 0.009 + t * 6) * 0.1;
      const h = k === 0 ? 70 + swell * 73 : 154 + k * 59 + swell * 165;
      a.setXYZ(
        i,
        x,
        Math.sin(t * Math.PI) * h + r() * 8 - 5,
        -terrain.ridgeDistance -
          k * terrain.ridgeSpacing +
          z * 0.59 +
          Math.sin(x * 0.003) * 118,
      );
    }
    g.computeVertexNormals();
    scene.add(
      new Mesh(
        g,
        new ShaderMaterial({
          uniforms: { ...env, layer: { value: k } },
          side: DoubleSide,
          vertexShader: vertex,
          fragmentShader:
            common +
            `
  varying vec3 P,N;uniform float layer;
  void main(){
   float l=noise2(P.xz*.012)*.6+noise2(P.xz*.04)*.4;
   vec3 col=vec3(.058,.092,.129)*(.4+l+.37*N.z)*climate.w;
   float mist=clamp((.45+layer*.139+max(0.,.09-P.y*.0006))*climate.x,0.,.985);
   col=mix(col,fogColor(P),mist);
   vec2 uv=P.xz*vec2(.087,.044);
   float light=hash(floor(uv));
   float suburb=step(.52,l)*step(.64,light)*step(P.y,195.)*(1.-mist);
   col+=mix(vec3(.9,.6,.36),vec3(.83,.91,1.),light)*suburb*.64*exp(-dot(fract(uv)-.5,fract(uv)-.5)*58.);
   gl_FragColor=vec4(col,1.);
  }`,
        }),
      ),
    );
  }
}
