import {
  AdditiveBlending,
  BufferGeometry,
  Float32BufferAttribute,
  Points,
  ShaderMaterial,
} from 'three';
import { bridgePoint, random, type City, type XYZ } from '../world/layout';
import { routes } from '../traffic/routes';
import { common } from '../shaders/common';
import type { Environment } from '../weather/state';
// Each point contains a physical anchor, lamp type, angular falloff and velocity.
export function lights(env: Environment, city: City) {
  const pos: number[] = [],
    data: number[] = [],
    r = random(city.world.lighting.seed);
  function put(xyz: XYZ, type: number, power: number, speed = 0) {
    pos.push(...xyz);
    data.push(type, power, speed);
  }
  const { bridge: b, plots, ground, lighting } = city.world;
  for (const side of [-1, 1]) {
    for (let x = -b.end; x < b.end; x += lighting.bridgeLampSpacing)
      put(bridgePoint(b, x, b.deck + 8, 16 * side), 0, 1.4);
    for (const x of [-b.span / 2, b.span / 2])
      put(bridgePoint(b, x, b.tower + 4, side * 21), 1, 2.2);
    for (let x = -1080; x <= 1080; x += lighting.bridgeWarningSpacing) {
      const d = Math.abs(x),
        half = b.span / 2;
      const y =
        d <= half
          ? b.deck + 21 + (b.tower - b.deck - 21) * (d / half) ** 2
          : b.deck +
            10 +
            (b.tower - b.deck - 10) * Math.max(0, 1 - (d - half) / 700) ** 1.7;
      put(bridgePoint(b, x, y + 1.5, 21 * side), 1, 1.28);
    }

    for (let x = -896; x <= 896; x += city.world.blockSize) {
      for (let z = 16; z < 1560; z += lighting.streetLampSpacing)
        put([x + side * 9, ground + 6, z], 0, 0.61);
    }
  }
  for (const [x, y, z, type, speed] of routes(city.world)) {
    const dir = Math.sign(speed);
    if (type < 4)
      put([x + 2.25 * dir, y + 0.88, z], type, 0.64 + r() * 0.25, speed);
    else
      for (const offset of [-0.72, 0.72])
        put([x + offset, y + 0.84, z + 2.49], type, 0.48 + r() * 0.19, speed);
  }
  for (const p of plots)
    put(
      [p.x + (p.asset === 'wilshire' ? 34 : 0), ground + p.h + 1, p.z],
      1,
      1.2,
    );
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('bulb', new Float32BufferAttribute(data, 3));
  const mat = new ShaderMaterial({
    uniforms: {
      ...env,
      yaw: { value: b.yaw },
      origin: { value: b.origin },
      end: { value: b.end },
      cityLength: { value: city.world.traffic.cityLength },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader:
      common +
      `
  attribute vec3 bulb;varying vec3 tint;varying float gain;
  uniform float yaw,end,cityLength;uniform vec3 origin;
  void main(){
   float t=bulb.x;vec3 p=position;
   if(t>=2.&&t<4.){
    float x=mod(p.x+clock*bulb.z,2.*end)-end;
    p=origin+vec3(x*cos(yaw)+p.z*sin(yaw),p.y,p.z*cos(yaw)-x*sin(yaw));
   }else if(t>=4.) p.z=mod(p.z+clock*bulb.z,cityLength);
   vec4 mv=viewMatrix*vec4(p,1.);
   gl_Position=projectionMatrix*mv;
   float size=clamp(pixelScale*projectionMatrix[1][1]/max(-mv.z,1.),.34,3.2);
   gl_PointSize=clamp((5.+size*5.)*bulb.y,2.,46.);
   tint=t==1.||t==3.||t==5.?vec3(1.,.106,.045):t==0.?vec3(1.,.74,.48):vec3(.94,.94,1.);
   gain=(t>3.5?.71:bulb.y)*(1.-.76*haze(p));
 if(t==1.)gain*=.46+.65*smoothstep(.15,.81,sin(clock*3.1+p.y*.14));
 gl_PointSize*=1.+.47*climate.y+.4*max(climate.x-1.,0.);
 gain*=1.+climate.z*.09;
  }`,
    fragmentShader: `varying vec3 tint;varying float gain;
  void main(){
   float d=length(gl_PointCoord-.5)*2.;
   float v=(1.-smoothstep(.68,1.,d))*(exp(-5.8*d)*.51+exp(-74.*d*d)*1.37)*gain;
   gl_FragColor=vec4(tint*v,1.);
  }`,
  });
  const lamps = new Points(g, mat);
  lamps.frustumCulled = false;
  return lamps;
}
