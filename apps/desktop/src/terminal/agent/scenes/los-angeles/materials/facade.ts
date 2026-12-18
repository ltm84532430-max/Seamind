import { ShaderMaterial, Vector3 } from 'three';
import { common, vertex } from '../shaders/common';
import type { Environment } from '../weather/state';
// Metre-space curtain walls. Integrate subpixel panes rather than changing their seed with distance.
const facade =
  common +
  `
varying vec3 P,N;
#ifdef YARD
varying vec2 dock;
vec3 apron(vec3 n,float light){
 vec2 uv=vec2(abs(dock.x),dock.y);
 vec2 lane=abs(mod(uv-vec2(1360.,161.),vec2(87.,37.))-vec2(43.5,18.5));
 vec2 aa=max(vec2(.001),fwidth(uv));
 vec2 lines=1.-smoothstep(vec2(.12),vec2(.12)+aa,abs(lane-vec2(3.,7.)));
 lines*=min(vec2(1.),.25/aa);
 float wet=climate.z*noise2(uv*.13);
 vec3 c=vec3(.115,.133,.154)*light*climate.w*(.79+noise2(uv*.7)*.26+wet*.25);
 if(n.y<.5)return c*.7;
 float markings=max(lines.x,lines.y)*(1.-smoothstep(442.,444.,uv.y))*smoothstep(120.,122.,uv.y);
 c+=vec3(.52,.39,.18)*markings*climate.w;
 float quay=abs(uv.y-607.);
 c+=step(quay,1.3)*mix(vec3(.02),vec3(.68,.43,.11),step(.5,fract((uv.x+uv.y)*.19)));
 vec2 pole=vec2(mod(uv.x-1317.,87.)-43.5,mod(uv.y-67.,148.)-74.);
 float glow=exp(-.0016*dot(pole,pole))*step(67.,uv.y)*step(uv.x,2013.);
 return c+vec3(.29,.206,.115)*glow*(.63+.44*wet);
}
#endif
#ifdef BLOCK
varying vec3 V;
#else
uniform vec3 style;
#define V style
#endif
float pane(float p,float size,float dx){
 float coverage=1.-smoothstep(size-dx*.5,size+dx*.5,abs(fract(p)-.5));
 return mix(coverage,2.*size,smoothstep(.42,1.2,dx));
}
vec3 curtains(float type,float seed,vec3 n){
 vec3 view=normalize(cameraPosition-P);
 float office=step(type,3.5);
 float fins=step(.5,type)*step(type,1.5);
 float stone=step(3.5,type);
 float face=step(abs(n.z),abs(n.x));
 float s=mix(P.x,P.z,face)+seed*.043;
 float moduleWidth=mix(3.25,2.18,office)+hash(vec2(seed,1.))*.54;
 vec2 q=vec2(s/moduleWidth,(P.y-4.)/4.);
 vec2 fw=max(fwidth(q),vec2(.001));
 vec2 cell=floor(q);
 float floorSeed=hash(vec2(seed+face,cell.y));
 float section=hash(vec2(floor(cell.x*.23),cell.y)+seed);
 float room=hash(cell+seed);
 float variation=hash(vec2(cell.x,seed));
 float occupancy=mix(.18,.34,office)+.017*type;
 float lit=step(1.-occupancy,.34*section+.22*room+.44*floorSeed);
 lit=max(lit,office*step(.915,floorSeed)*step(.12,room));
 float gap=mix(.22,.337,office)-fins*.12;
 float aperture=pane(q.x,gap,fw.x)*pane(q.y,mix(.245,.258,office),fw.y);
 float slat=pane(q.x,.46,fw.x);
 vec3 tint=mix(vec3(1.,.667,.415),vec3(.82,.905,1.),smoothstep(.41,.9,section*.58+room*.42));
 vec3 reflection=reflect(-view,n);
 float mirror=clamp(.34+reflection.y*.85+.09*variation,0.,1.);
 float skyBand=noise2(vec2(reflection.x+reflection.z,reflection.y)*vec2(14.,3.)+variation*.15);
 float exposure=.52+clamp(.44*n.x+.24*n.z+.45,0.,1.)*.52;
 vec3 glass=vec3(.019,.029,.041)+vec3(.092,.151,.212)*mirror*mirror*skyBand;
 vec3 frame=mix(vec3(.042,.052,.069),vec3(.335,.369,.397),max(fins,stone*.69));
 frame*=exposure*(.8+.27*variation);
 if(type>1.5 && type<2.5)frame*=3.;
 vec3 c=mix(frame,glass,slat*mix(.64,.88,office)*(1.-.44*fins));
 c+=vec3(.013,.017,.021)*floorSeed*aperture;
 c*=climate.w*(.53+.58*smoothstep(0.,145.,P.y));
 c+=vec3(.053,.065,.081)*climate.w*pow(1.-abs(dot(view,n)),4.)*mirror;
 float shift=smoothstep(.15,.85,.5+.5*sin(clock*.048+6.28*floorSeed));
 float lights=mix(.79,1.,shift)*lit*(.15+.62*room+.3*floorSeed)*(.7+.3*pane(q.y,.245,fw.y));
 lights=mix(lights,.105+floorSeed*.03,smoothstep(.69,1.8,max(fw.x,fw.y)));
 c+=tint*lights*aperture*(.71+.25*office);
 c+=vec3(.079,.044,.024)*(1.-smoothstep(0.,6.,abs(P.y-8.)))*aperture;
 return c;
}
void main(){
 vec3 n=normalize(N);float type=floor(V.x+.5);float seed=floor(V.y+.5);
 float light=.48+.35*max(0.,dot(n,vec3(-.42,.76,.48)))+.12*n.z;
 vec3 c;
 #ifdef YARD
 c=apron(n,light);
 #else
 if(type<6. && n.y<.5){
  c=curtains(type,seed,n);
 }else if(type<7.){
  c=mix(vec3(.062,.08,.103),vec3(.247,.272,.292),hash(vec2(seed,0.)));
  c*=light*climate.w*(.75+.18*noise2(P.xz*.22)+.1*noise2(P.xz*.53));
 }else if(type<11.){
  c=type<8.?vec3(.42,.448,.5):type<9.?vec3(.257,.28,.30):type<10.?vec3(.115,.134,.14):vec3(.054,.067,.078);
  c*=light*climate.w;
  if(type==9.)c+=vec3(.46,.165,.055)*pow(max(0.,1.-abs(P.y-31.)/120.),3.)*(.42+.4*n.z);
 }else {
  if(type>19.5)c=vec3(.07,.157,.118)*(.8+.44*n.y)*climate.w;
  else if(type>18.5)c=vec3(.64,.56,.4)*climate.w;
  else if(type>17.5)c=vec3(.102,.12,.141)*light*climate.w*(.85+.35*noise2(P.xz*4.))+climate.z*vec3(.02,.026,.039);
  else if(type>16.5)c=mix(vec3(.045,.105,.079),vec3(.165,.18,.15),noise2(P.xz*.066))*climate.w*(.55+.73*noise2(P.xz*.54));
  else if(type>14.5)c=(type<15.5?vec3(.65,.21,.096):vec3(.094,.36,.46))*light*climate.w*(.84+.16*sin((P.x+P.z)*31.)*(1.-smoothstep(.02,.15,fwidth(P.x+P.z))));
  else if(type>13.5){
    vec2 uv=vec2(P.z+P.x*step(.5,abs(n.z)),n.y>.5?P.x:P.y);
    float salt=noise2(uv*3.)*.34+noise2(uv*.67)*.53+noise2(uv*22.)*.13;
    float seams=smoothstep(.0,.022,abs(fract(uv.x/6.)-.5));
    float wet=smoothstep(.1,1.85,P.y+salt*.57);
    c=vec3(.29,.31,.327)*(.48+salt*.86)*(.6+.4*seams)*(.58+.42*wet)*light*climate.w;
    float stripe=step(.49,fract((P.z+P.y)*1.35));
    if(P.y>4.11&&P.y<4.33&&abs(n.x)>.9)c=mix(c,vec3(.81,.51,.121)*stripe,.74);
  }else c=type<12.?vec3(1.,.76,.51):type<13.?vec3(1.,.067,.026):vec3(.86,.9,1.);
 }
 if(type==12.) c*=.76+.24*smoothstep(-.4,.6,sin(clock*2.4+P.y*.42+P.z*.003));
 #endif
 gl_FragColor=vec4(air(c,P),1.);
}
`;
const codes: Record<string, number> = {
  Glass: 2,
  Smoke: 0,
  Pale: 1,
  Roof: 6,
  Quay: 14,
  Rust: 15,
  Freight: 16,
  Hillside: 17,
  Asphalt: 18,
  Mark: 19,
  Hoist: 9,
  Palm: 20,
  Alloy: 7,
  Concrete: 8,
  Steel: 9,
  Wire: 10,
  Amber: 11,
  Red: 12,
  Pearl: 13,
};
export function cityMaterial(env: Environment, mat?: string, seed = 10) {
  return new ShaderMaterial({
    defines:
      mat === 'Apron'
        ? { YARD: 1 }
        : mat === 'Palm'
          ? { PALM: 1 }
          : mat === 'Hoist'
            ? { HOIST: 1 }
            : mat
              ? {}
              : { BLOCK: 1 },
    uniforms: {
      ...env,
      style: { value: new Vector3(codes[mat ?? ''] ?? 6, seed, 0) },
    },
    vertexShader: vertex,
    fragmentShader: facade,
  });
}
