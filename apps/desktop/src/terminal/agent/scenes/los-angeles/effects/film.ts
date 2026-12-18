import {
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  type Texture,
  type Vector2,
} from 'three';
import type { City } from '../world/layout';
import { common } from '../shaders/common';
import type { Environment } from '../weather/state';
export function film(
  env: Environment,
  color: Texture,
  depth: Texture,
  size: Vector2,
  style: City['world']['film'],
) {
  const scene = new Scene(),
    camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const focus = { value: 0 };
  const material = new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      ...env,
      grade: { value: [style.bloom, style.rain, style.vignette, style.grain] },
      frame: { value: color },
      focus,
      depthMap: { value: depth },
      size: { value: size },
    },
    vertexShader: `varying vec2 coord;void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:
      common +
      `
 uniform sampler2D depthMap;uniform float focus;
 uniform vec4 grade;uniform vec2 size;uniform sampler2D frame;varying vec2 coord;
 float drops(vec2 p,float scale,float speed){
 p.x+=p.y*.124;p*=scale;
 float seed=hash(vec2(floor(p.x),4.));
 p.y+=clock*speed*mix(.7,1.25,seed);
 float a=hash(floor(p));
 vec2 d=abs(fract(p)-.5);
 return step(.7,a)*max(0.,1.-d.x*9.)*max(0.,1.-d.y*2.);
 }
 void main(){
 vec3 c=texture2D(frame,coord).rgb;
 vec3 bloom=vec3(0.);
 vec3 blur=vec3(0.);
 float coc=0.;
 if(focus>0.){
   float depth=texture2D(depthMap,coord).x;
   float distanceM=.88/(1.-depth*(1.-.88/18000.));
   coc=.57*smoothstep(.48,1.92,abs(1.-focus/distanceM));
 }
 for(int i=0;i<8;i++){
 float a=float(i)*2.4;
 vec2 offset=vec2(cos(a),sin(a))*(1.+float(i)*.55)/size;
 vec3 light=texture2D(frame,coord+offset).rgb;
 blur+=light*.125;
 bloom+=max(light-.46,vec3(0.));
 }
 c=mix(c,blur,coc)+bloom*grade.x;
 if(climate.y>.001){
 vec2 p=gl_FragCoord.xy/vec2(6.,36.);
 c+=climate.y*(drops(p,1.,17.)*grade.y+drops(p,1.74,25.)*.071);
 }
 vec2 center=coord-.5;
 c*=1.035-dot(center,center)*grade.z;
 c+=(hash(gl_FragCoord.xy)-.5)*grade.w;
 gl_FragColor=vec4(c,1.);
 }`,
  });
  scene.add(new Mesh(new PlaneGeometry(2, 2), material));
  return { scene, camera, focus };
}
