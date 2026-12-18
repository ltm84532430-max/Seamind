import {
  BoxGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  ShaderMaterial,
} from 'three';
import type { Environment } from '../weather/state';
import { common } from '../shaders/common';
import { random, type City } from '../world/layout';

export function routes(world: City['world']) {
  const { bridge: b, ground, traffic: settings } = world;
  const rng = random(settings.seed),
    lanes: number[][] = [];
  // Keep one speed per lane. Stratified offsets keep adjacent vehicles separated.
  for (const side of [-1, 1]) {
    for (let lane = 0; lane < 3; lane++) {
      const n = settings.bridgeCarsPerLane + lane * 8;
      for (let j = 0; j < n; j++)
        lanes.push([
          ((j + 0.67 * rng()) * 2 * b.end) / n,
          b.deck + 0.28,
          (3 + lane * 4) * side,
          side > 0 ? 2 : 3,
          side * (17 + lane * 2.7),
        ]);
    }
    for (let x = -896; x <= 896; x += world.blockSize)
      for (let lane = 0; lane < 2; lane++) {
        if (x === 0) continue;
        const n = settings.cityCarsPerLane + 4 * lane;
        for (let j = 0; j < n; j++)
          lanes.push([
            x + side * (2.1 + lane * 4),
            ground,
            ((j + 0.75 * rng()) * settings.cityLength) / n,
            side === 1 ? 4 : 5,
            side * (8 + lane * 2.3),
          ]);
      }
  }
  return lanes;
}
export function traffic(env: Environment, world: City['world']) {
  const { bridge: b, traffic: settings } = world;
  const lanes = routes(world);
  const g = new BoxGeometry(1, 1, 1);
  const speed = new Float32Array(lanes.length * 4);
  const mat = new ShaderMaterial({
    uniforms: {
      ...env,
      origin: { value: b.origin },
      end: { value: b.end },
      yaw: { value: b.yaw },
      cityLength: { value: settings.cityLength },
    },
    vertexShader:
      common +
      `
 attribute vec4 lane;
 uniform vec3 origin;uniform float yaw,end,cityLength;
 varying vec3 colorOut;
 void main(){
 vec3 p=lane.xyz,off=position;
 float id=hash(vec2(lane.x,lane.z));
 float h=1.36+id*.44;
 off.y=(off.y+.5)*h;
 off.z*=1.94;
 off.x*=4.55;
 if(position.y>0.){off.x*=.62;off.z*=.84;}
 if(p.y>20.){
 float x=mod(p.x+clock*lane.w,2.*end)-end+off.x;
 p=origin+vec3(x*cos(yaw)+(p.z+off.z)*sin(yaw),p.y+off.y,(p.z+off.z)*cos(yaw)-x*sin(yaw));
 }else{
 p.z=mod(p.z+clock*lane.w,cityLength);
 p+=off.zyx;
 }
 colorOut=air(mix(vec3(.042,.05,.059),vec3(.35,.37,.395),id*id)*(.46+.42*normal.y),p);
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
 }`,
    fragmentShader: `varying vec3 colorOut;void main(){gl_FragColor=vec4(colorOut,1.);}`,
  });
  const cars = new InstancedMesh(g, mat, lanes.length);
  const identity = new Matrix4();
  lanes.forEach(([x, y, z, , v], i) => {
    speed.set([x, y, z, v], i * 4);
    cars.setMatrixAt(i, identity);
  });
  g.setAttribute('lane', new InstancedBufferAttribute(speed, 4));
  cars.frustumCulled = false;
  return cars;
}
