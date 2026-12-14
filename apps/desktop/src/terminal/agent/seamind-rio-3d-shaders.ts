import {
  BackSide,
  Color,
  DoubleSide,
  FogExp2,
  MeshStandardMaterial,
  Mesh,
  PlaneGeometry,
  RepeatWrapping,
  ShaderMaterial,
  SphereGeometry,
  Texture,
  Vector3,
  type Scene,
  type DirectionalLight,
  type HemisphereLight,
} from 'three';
import type { AsciiWorldPalette } from './seamind-ascii-scene';
import type { DitherColorMode } from './seamind-dither-engine';

export function resolveRioAtmosphere(
  palette: AsciiWorldPalette,
  mode: DitherColorMode,
) {
  const isNight = mode === 'cobalt' || (mode === 'theme' && palette.isDark);
  const dawn = mode === 'emerald';
  return {
    isNight,
    sunDir: new Vector3(
      ...(isNight
        ? [-0.55, 0.22, -0.79]
        : dawn
          ? [0.38, 0.46, -0.79]
          : [0.56, 0.82, -0.44]),
    ).normalize(),
    sunColor: isNight ? 0xffcba5 : dawn ? 0xffe4bf : 0xfff2de,
    intensity: isNight ? 0.68 : dawn ? 3.27 : 3.15,
    fogColor: isNight ? 0x687797 : dawn ? 0xcbdadf : 0xb9d5e4,
    fogDensity: isNight ? 0.000145 : 0.000107,
    environment: isNight ? 0.065 : 0.255,
    windowEmissiveIntensity: isNight ? 1.12 : 0,
  };
}

type Atmosphere = ReturnType<typeof resolveRioAtmosphere>;

export function skyAndWater(
  scene: Scene,
  sun: DirectionalLight,
  hemi: HemisphereLight,
  field: Texture,
) {
  const sky = { value: new Texture() };
  const night = { value: 0 };
  const sunDir = { value: new Vector3() };
  const haze = { value: new Color() };
  const ripple = { value: new Vector3(0, 0, -1) };
  const clock = { value: 0 };
  const uniforms = {
    sky,
    night,
    sunDir,
    haze,
    clock,
    ripple,
    field: { value: field },
  };
  const common = /*glsl*/ `
  uniform sampler2D sky;
  uniform vec3 sunDir;
  uniform vec3 haze;
  uniform float night;
  uniform float clock;
  varying vec3 point;
  const float PI2 = 6.28318530718;
  vec3 skyColor(vec3 d, float skyTime) {
    float phi = atan(d.z,d.x)/PI2+.5;
    vec2 uv=vec2(fract(phi+.15+skyTime*.000022),.5+asin(clamp(d.y*.91+.038,0.,1.))/3.14159265);
    vec3 hdr=min(vec3(3.),texture2D(sky,uv).rgb);
    vec3 skyBase=mix(hdr*vec3(.49,.66,.84),hdr*vec3(.115,.174,.305),night);
    float sun=clamp(dot(d,sunDir),0.,1.);
    return mix(haze,skyBase,smoothstep(-.08,.22,d.y))+
      vec3(1.,.83,.58)*(.45*pow(sun,18.)+1.7*pow(sun,460.))*(1.-.8*night);
  }
  `;
  const vertexShader = /*glsl*/ `
    varying vec3 point;
    void main(){
      point=(modelMatrix*vec4(position,1.)).xyz;
      gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
    }
  `;
  const end = /*glsl*/ `
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
  const dome = new Mesh(
    new SphereGeometry(38000, 36, 20),
    new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      uniforms,
      vertexShader,
      fragmentShader:
        common +
        `
    void main(){
      gl_FragColor=vec4(skyColor(normalize(point-cameraPosition),clock),1.);
    ` +
        end,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = -2;
  const water = new Mesh(
    new PlaneGeometry(62000, 62000).rotateX(-Math.PI / 2),
    new ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader:
        common +
        /*glsl*/ `
    uniform sampler2D field;
    uniform vec3 ripple;
    vec2 groundUv(vec2 p){return (p+vec2(2048.,5120.)+2.5)/10245.;}
    void main(){
      vec3 view=cameraPosition-point;
      float dist=length(view);
      vec3 v=view/dist;
      vec2 p=point.xz;
      vec2 uv=groundUv(p);
      float coast=all(lessThan(abs(uv-.5),vec2(.5)))?max(0.,1.-2.*texture2D(field,uv).a):1.;
      // Fade the moving normal field into a still distant reflection. Reject
      // frequencies above the screen footprint, especially at grazing angles.
      float wind=1.-smoothstep(95.,640.,dist);
      vec2 wave=vec2(0.);
      vec2 q=p*.51+sin(p.yx*.087)+1.2*cos(p*.051+p.yx*.04);
      float footprint=max(length(dFdx(q)),length(dFdy(q)));
      float strength=.011*wind;
      for(int k=0;k<5;k++){
        float amp=strength*(1.-smoothstep(.48,1.8,footprint));
        if(amp<=0.)break;
        float t=clock*(.34+.19*float(k));
        wave+=amp*vec2(sin(q.x+t+sin(q.y*.78)),cos(q.y-t+.8*cos(q.x*.48)));
        q=mat2(1.57,-1.21,1.21,1.57)*q;
        footprint*=1.98;
        strength*=.83;
      }
      if(ripple.z>=0.){
        vec2 dif=p-ripple.xy;
        float r=length(dif);
        float delta=r-ripple.z*46.;
        wave+=dif/max(.1,r)*cos(delta*2.)*exp(-abs(delta)*.35)*.14*(1.-ripple.z);
      }
      vec3 n=normalize(vec3(wave.x,1.,wave.y));
      vec3 ref=reflect(-v,n);
      float fres=.04+.59*pow(max(0.,1.-dot(n,v)),4.);
      vec3 body=mix(vec3(.023,.139,.141),vec3(.006,.064,.091),smoothstep(0.,.93,coast));
      body*=mix(1.,.24,night);
      vec3 mirror=mix(skyColor(vec3(ref.x,abs(ref.y),ref.z),0.)*.49,vec3(.029,.121,.172)*(1.-night*.72),smoothstep(300.,3200.,dist));
      float spec=max(0.,dot(n,normalize(v+sunDir)));
      vec2 swell=sin(p*.012+sin(p.yx*.005)*2.5+cos(p*.003)*3.);
      vec3 c=mix(body,mirror,fres)+vec3(.003,.008,.011)*swell.x*swell.y*(1.-night*.84);
      c+=vec3(1.,.82,.61)*(pow(spec,96.)*.35+pow(spec,420.)*.75*wind)*(1.-night*.83);
      // Static shallows follow bathymetry, without a travelling stripe on land.
      c+=vec3(.013,.022,.024)*(1.-smoothstep(0.,.066,coast))*(1.-night*.8);
      c=mix(c,haze,1.-exp(-pow(dist*.000086,1.97)));
      gl_FragColor=vec4(c,1.);
    ` +
        end,
    }),
  );
  water.receiveShadow = false;
  scene.add(dome, water);
  return {
    ripple: ripple.value,
    update(pos: Vector3, time: number) {
      dome.position.copy(pos);
      clock.value = time;
    },
    light(atmo: Atmosphere, environment: Texture) {
      sky.value = environment;
      night.value = Number(atmo.isNight);
      sunDir.value.copy(atmo.sunDir);
      sun.color.set(atmo.sunColor);
      sun.intensity = atmo.intensity;
      hemi.color.set(atmo.isNight ? 0x779bd7 : 0xc5dfff);
      hemi.groundColor.set(atmo.isNight ? 0x525574 : 0xa0917c);
      hemi.intensity = atmo.isNight ? 0.72 : 1.21;
      scene.environment = environment;
      scene.environmentIntensity = atmo.environment;
      haze.value.set(atmo.fogColor);
      scene.fog = new FogExp2(atmo.fogColor, atmo.fogDensity);
    },
  };
}

export function terrainMaterial(
  field: Texture,
  rock: Texture,
  bump: Texture,
  soil: Texture,
) {
  for (const t of [rock, bump, soil]) {
    t.wrapS = t.wrapT = RepeatWrapping;
    t.anisotropy = 4;
  }
  const mat = new MeshStandardMaterial({ roughness: 0.93 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      field: { value: field },
      rock: { value: rock },
      bumpTex: { value: bump },
      soil: { value: soil },
    });
    shader.vertexShader =
      'varying vec3 pt;varying vec3 norm;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n pt=position;norm=normal;',
      );
    shader.fragmentShader =
      'varying vec3 pt; varying vec3 norm; uniform sampler2D field,rock,bumpTex,soil;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          /*glsl*/ `
        vec3 N=normalize(norm);
        vec2 uv=(pt.xz+vec2(2050.5,5122.5))/10245.;
        vec4 land=texture2D(field,uv);
        float cliff=max(smoothstep(.35,.78,1.-max(N.y,0.)),land.g);
        vec3 weights=pow(abs(N),vec3(4.));
        weights/=max(.001,dot(weights,vec3(1.)));
        vec3 sampleAt=pt/53.;
        vec3 r=texture2D(rock,sampleAt.zy).rgb*weights.x+
          texture2D(rock,sampleAt.xz).rgb*weights.y+texture2D(rock,sampleAt.xy).rgb*weights.z;
        r=mix(vec3(dot(r,vec3(.33))),r,.38)*.76;
        vec2 rockUv=sampleAt.xy+sampleAt.z*vec2(.79,.34);
        vec3 f=texture2D(soil,pt.xz/63.).rgb;
        vec3 cover=vec3(.024,.068,.035)*(.50+f.g*4.4);
        vec3 city=mix(vec3(.063,.069,.066),vec3(.44,.326,.21),pow(land.b,1.7));
        city*=.58+f.g*2.4;
        vec3 albedo=mix(city,cover,land.r);
        albedo*=1.-.18*smoothstep(5.,54.,pt.y);
        albedo=mix(albedo,r*vec3(.94,1.01,1.05)+vec3(.034),cliff*.94);
        diffuseColor.rgb=albedo*(.18+.82*max(0.,2.*land.a-1.));
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          /*glsl*/ `
        vec3 perturb=texture2D(bumpTex,rockUv).rgb*2.-1.;
        normal=normalize(normal+mat3(viewMatrix)*vec3(perturb.x,perturb.y,perturb.x)*cliff*.42);
      `,
        );
  };
  return mat;
}

export function facadeMaterial() {
  const mat = new MeshStandardMaterial({
    flatShading: true,
    side: DoubleSide,
    roughness: 0.74,
  });
  const lights = { value: 0 };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.night = lights;
    shader.vertexShader =
      'attribute vec3 facade; varying vec3 wall;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nwall=facade;',
      );
    shader.fragmentShader =
      'uniform float night; varying vec3 wall;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          /*glsl*/ `
      float key=abs(wall.z);
      float type=mod(key,8.);
      float seed=fract(key*.6180339);
      vec3 plaster=mix(vec3(.18,.192,.175),vec3(.66,.634,.565),seed);
      if(type<2.)plaster*=vec3(.9,.98,1.12);
      if(type==3.)plaster*=vec3(1.08,.79,.6);
      if(type==6.)plaster=vec3(.21,.29,.31);
      vec2 facadeUv=wall.xy/vec2(22.+type*1.8,31.);
      vec2 cell=fract(facadeUv);
      vec2 aa=max(fwidth(facadeUv),vec2(.001));
      vec2 opening=smoothstep(vec2(.0),aa,min(cell,1.-cell)-vec2(.09+.04*mod(type,3.),.175));
      float windowPane=opening.x*opening.y;
      float lod=smoothstep(.16,.74,max(aa.x,aa.y));
      float pane=wall.y<0.?0.:mix(windowPane,.51,lod);
      float individual=fract(sin(dot(floor(facadeUv),vec2(17.5,81.9))+key)*138.7);
      vec3 glass=vec3(.04,.088,.113)*(.55+individual*.86);
      float lit=step(.62,individual)*night;
      vec3 roof=mix(vec3(.12,.147,.131),vec3(.51,.48,.412),seed);
      if(type<1.5)roof=vec3(.4,.16,.084);
      diffuseColor.rgb=wall.z<0.?roof:mix(plaster,glass,pane);
      diffuseColor.rgb*=(1.-.49*night);
      if(wall.z>0.) {
        diffuseColor.rgb*=.43+.57*smoothstep(1.,5.,facadeUv.y);
        if(type>4.) diffuseColor.rgb*=1.-.58*(1.-lod)*step(.84,cell.y);
        float glow=(.016+.075*pow(seed,4.))*night;
        totalEmissiveRadiance+=vec3(1.,.57,.22)*pane*mix(.82*lit,glow,lod);
      }
      `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\n if(wall.z>0.) roughnessFactor-=.46*pane;',
        );
  };
  return { mat, lights };
}
