export const common = `
uniform vec4 climate;
uniform float clock;
uniform float pixelScale;
float hash(vec2 p){
 vec3 v=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
 v+=dot(v,v.yzx+33.33);
 return fract((v.x+v.y)*v.z);
}
float noise2(vec2 p){
 vec2 i=floor(p),f=fract(p);
 f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float haze(vec3 p){
 float t=max(0.,length(cameraPosition-p)-180.)*.00034*climate.x;
 float fog=max(0.,climate.x-1.)*exp(-max(p.y,0.)*.012);
 float bank=noise2(p.xz*.0016+vec2(clock*.009,clock*.002));
 return 1.-exp(-t*t*.72-fog*bank*min(2.,t*2.8));
}
vec3 fogColor(vec3 p){
 return mix(vec3(.32,.411,.515),vec3(.446,.534,.615),clamp(1.-p.y*.002,0.,1.))*climate.w;
}
vec3 air(vec3 rgb,vec3 p){return mix(rgb,fogColor(p),haze(p));}
`;
export const vertex = `
#if defined(PALM) || defined(HOIST)
uniform float clock,wind;
#endif
varying vec3 P,N;
#ifdef YARD
varying vec2 dock;
#endif
#ifdef BLOCK
attribute vec3 info;
varying vec3 V;
#endif
void main(){
 mat4 transform=modelMatrix;
 #ifdef USE_INSTANCING
 transform=transform*instanceMatrix;
 #ifdef YARD
 dock=(instanceMatrix*vec4(position,1.)).xz;
 #endif
 #endif
 vec4 pos=transform*vec4(position,1.);
 #ifdef PALM
 float lengthAlong=position.y+.5;
 pos.y+=sin(lengthAlong*3.14159)*.83-.48*lengthAlong;
 float gust=sin(clock*1.82+pos.z*.097)+.4*sin(clock*3.42+pos.x);
 pos.xyz+=vec3(.24,.12,.07)*gust*wind*(position.y+.5);
 #endif
 #ifdef HOIST
 float phase=instanceMatrix[3].x*.043+clock*.17;
 float rise=9.*sin(phase*1.7);
 float weight=clamp((58.-pos.y)/22.,0.,1.);
 pos.xyz+=mat3(modelMatrix)*vec3(16.*cos(phase),rise*weight,0.);
 #endif
 P=pos.xyz;
 N=normalize(mat3(transform)*normal);
 #ifdef BLOCK
 V=info;
 #endif
 gl_Position=projectionMatrix*viewMatrix*pos;
}
`;
