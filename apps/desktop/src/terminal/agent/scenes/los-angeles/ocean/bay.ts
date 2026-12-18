import {
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  type Vector2,
  type Texture,
} from 'three';
import { swell } from './waves';
import { common } from '../shaders/common';
import type { Environment } from '../weather/state';
// One anchored surface. Only perturb reflected light, never vertex height or the coast.
export function bay(env: Environment, reflection: Texture, size: Vector2) {
  const mat = new ShaderMaterial({
    uniforms: {
      ...env,
      reflection: { value: reflection },
      size: { value: size },
    },
    vertexShader:
      common +
      swell +
      `
 varying vec3 P;
 void main(){
   // Dense sampling near the lens, sparse flat horizon. All phases stay in world space.
   vec2 local=position.xz;
   P=vec3(cameraPosition.x+local.x,0.,cameraPosition.z+local.y);
   P.y=surface(P.xz)*(1.-smoothstep(65.,295.,length(cameraPosition-P)));
   gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
 }`,
    fragmentShader:
      common +
      `
 varying vec3 P;
 uniform float wind;
 uniform sampler2D reflection;
 uniform vec2 size;
 void main(){
 vec2 uv=gl_FragCoord.xy/size;
 float wave=noise2(P.xz*vec2(.032,.267)+clock*vec2(.08,.225))-.5;
 float micro=noise2(P.xz*vec2(.18,.87)-clock*.32)-.5;
 float farBlend=1.-smoothstep(1.,6.,fwidth(P.z));
 float n=wave*.72+micro*farBlend*.41;
 vec2 cell=P.xz*1.43;
 float age=fract(clock*1.6+hash(floor(cell)));
 float rings=1.-smoothstep(.01,.07,abs(length(fract(cell)-.5)-age*.49));
 n+=climate.y*(rings-.1)*(1.-age)*.18*farBlend;
 float closeWater=1.-smoothstep(65.,380.,length(P-cameraPosition));
 vec2 off=vec2(wave*.012,n*(.085+climate.y*.024))*wind;
 off+=closeWater*vec2(dFdx(P.y),dFdy(P.y))*.29;
 vec3 refl=texture2D(reflection,vec2(uv.x,1.-uv.y)+off).rgb;
 vec3 water=vec3(.102,.168,.229)*climate.w;
 water+=climate.w*(n*.032+.022*noise2(P.xz*.004));
 float grazing=1.-abs(normalize(cameraPosition-P).y);
 vec3 c=mix(water,refl,.17+.17*grazing);
 c+=max(vec3(0.),refl-.47)*.41;
 c+=vec3(.07,.128,.168)*closeWater*(.6+n);
 c+=vec3(.37,.46,.53)*pow(max(0.,n+.22),6.)*farBlend;
 c+=max(0.,rings)*climate.y*.076*(1.-age)*closeWater;
 gl_FragColor=vec4(mix(c,fogColor(P),haze(P)*.63),1.);
 }`,
  });
  const g = new PlaneGeometry(2, 2, 216, 216).rotateX(-Math.PI / 2);
  const a = g.attributes.position;
  const expand = (n: number) => n * 68 + Math.pow(n, 7) * 8500;
  for (let i = 0; i < a.count; i++)
    a.setXYZ(i, expand(a.getX(i)), 0, expand(a.getZ(i)));
  const mesh = new Mesh(g, mat);
  mesh.frustumCulled = false;
  return mesh;
}
