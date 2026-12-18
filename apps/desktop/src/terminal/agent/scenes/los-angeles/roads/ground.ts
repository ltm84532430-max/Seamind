import {
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  type Texture,
} from 'three';
import { common, vertex } from '../shaders/common';
import type { Environment } from '../weather/state';
export function avenue(
  env: Environment,
  reflection: Texture,
  size: Vector2,
  grid: number,
  height: number,
) {
  const mat = new ShaderMaterial({
    uniforms: {
      ...env,
      reflection: { value: reflection },
      size: { value: size },
      grid: { value: grid },
    },
    vertexShader: vertex,
    fragmentShader:
      common +
      `
 varying vec3 P;
 uniform sampler2D reflection;
 uniform vec2 size;uniform float grid;
 void main(){
 vec2 pq=abs(mod(P.xz+grid*.5,grid)-grid*.5);
 float d=min(pq.x,pq.y);
 float f=max(pq.x,pq.y);
 float along=pq.x<pq.y?P.z:P.x;
 float grit=hash(floor(P.xz*1.9));
 float puddle=noise2(P.xz*vec2(.39,.11))*.64+grit*.36;
 float wet=climate.z;
 vec2 cells=P.xz*1.16;
 float age=fract(clock*1.95+hash(floor(cells)));
 float ring=(1.-smoothstep(0.,.07,abs(length(fract(cells)-.5)-age*.44)))*(1.-age);
 puddle+=ring*climate.y*.35*(1.-smoothstep(.1,.75,fwidth(P.z)));
 vec2 st=gl_FragCoord.xy/size;
 vec3 image=texture2D(reflection,vec2(st.x,1.-st.y)+vec2(grit-.5,puddle-.5)*vec2(.002,.046)).rgb;
 vec3 road=vec3(.094,.1,.113)*climate.w*(.7+.37*grit);
 float stripe=(1.-smoothstep(.08,.25,abs(d-4.)))*step(.46,fract(along/8.));
 stripe+=1.-smoothstep(.085,.23,d);
 stripe+=1.-smoothstep(.1,.3,abs(d-9.));
 if(f<11.)stripe=0.;
 if(f>12.&&f<15.&&d<9.)stripe=step(.55,fract(d));
 road+=vec3(.22,.2,.17)*stripe;
 if(d>10.)road=vec3(.19,.206,.219)*climate.w*(.82+.16*grit);
 if(d>15.5)road*=.42;
 float bulbs=pow(max(0.,1.-abs(d-9.)*.12),2.)*(.55+.45*cos(along*.19635));
 road+=vec3(.23,.135,.066)*bulbs;
 road+=vec3(.14,.17,.175)*ring*climate.y*wet*(1.-smoothstep(.1,.65,fwidth(P.z)));
 float fresnel=pow(1.-abs(normalize(cameraPosition-P).y),1.5);
 road=mix(road,image,(d>10.?.22:.87)*(.13+.78*wet)*(.39+.58*fresnel)*(.54+.46*puddle));
 gl_FragColor=vec4(air(road,P),1.);
 }`,
  });
  const road = new Mesh(
    new PlaneGeometry(6144, 3072).rotateX(-Math.PI / 2),
    mat,
  );
  road.position.set(0, height, 1536);
  return road;
}
