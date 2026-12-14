import {
  BackSide,
  Color,
  DoubleSide,
  FogExp2,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  RepeatWrapping,
  ShaderMaterial,
  SphereGeometry,
  Texture,
  Vector3,
  type DirectionalLight,
  type HemisphereLight,
  type Scene,
} from 'three';
import type { AsciiWorldPalette } from './seamind-ascii-scene';
import type { DitherColorMode } from './seamind-dither-engine';
import {
  RIO_WEATHER_PRESETS,
  type RioWeatherParams,
} from './seamind-rio-3d-weather';

export interface RioWeatherUniforms {
  uCloudCover: { value: number };
  uCloudDarkness: { value: number };
  uRain: { value: number };
  uWind: { value: number };
  uWetness: { value: number };
  uMistDensity: { value: number };
  uMistColor: { value: Color };
  uFlash: { value: number };
  uFlashDir: { value: Vector3 };
  uFogDensity: { value: number };
  uClock: { value: number };
}

export function createRioWeatherUniforms(): RioWeatherUniforms {
  return {
    uCloudCover: { value: RIO_WEATHER_PRESETS.clear.cloudCover },
    uCloudDarkness: { value: RIO_WEATHER_PRESETS.clear.cloudDarkness },
    uRain: { value: 0 },
    uWind: { value: RIO_WEATHER_PRESETS.clear.windStrength },
    uWetness: { value: 0 },
    uMistDensity: { value: RIO_WEATHER_PRESETS.clear.mistDensity },
    uMistColor: { value: new Color(0xcbdadf) },
    uFlash: { value: 0 },
    uFlashDir: { value: new Vector3(0.4, 0.3, -0.85).normalize() },
    uFogDensity: { value: 0.000107 },
    uClock: { value: 0 },
  };
}

export function resolveRioAtmosphere(
  palette: AsciiWorldPalette,
  mode: DitherColorMode,
  weather: RioWeatherParams = RIO_WEATHER_PRESETS.clear,
) {
  const isNight = mode === 'cobalt' || (mode === 'theme' && palette.isDark);
  const dawn = mode === 'emerald';
  const darkCloud = weather.cloudDarkness;
  const mist = weather.mistDensity;

  const baseSunColor = new Color(
    isNight ? 0xffcba5 : dawn ? 0xffe4bf : 0xfff2de,
  );
  const stormSunColor = new Color(isNight ? 0x8da9cc : 0xa9bacb);
  baseSunColor.lerp(stormSunColor, darkCloud * 0.72);

  const baseFogColor = new Color(
    isNight ? 0x687797 : dawn ? 0xcbdadf : 0xb9d5e4,
  );
  const mistFogColor = new Color(
    isNight ? 0x45536c : dawn ? 0xd9e1df : 0xd3dfe6,
  );
  const stormFogColor = new Color(isNight ? 0x202a3b : 0x4c5c6e);
  baseFogColor.lerp(mistFogColor, mist * (1 - darkCloud) * 0.65);
  baseFogColor.lerp(stormFogColor, darkCloud * 0.85);

  const hemiSky = new Color(isNight ? 0x779bd7 : 0xc5dfff).lerp(
    new Color(isNight ? 0x2d3b54 : 0x66788c),
    darkCloud * 0.82,
  );
  const hemiGround = new Color(isNight ? 0x525574 : 0xa0917c).lerp(
    new Color(isNight ? 0x1d2330 : 0x434d56),
    darkCloud * 0.78,
  );

  const baseIntensity = isNight ? 0.68 : dawn ? 3.27 : 3.15;
  const baseFogDensity = isNight ? 0.000145 : 0.000107;
  const baseEnv = isNight ? 0.065 : 0.255;
  const baseHemiIntensity = isNight ? 0.72 : 1.21;

  return {
    isNight,
    sunDir: new Vector3(
      ...(isNight
        ? [-0.55, 0.22, -0.79]
        : dawn
          ? [0.38, 0.46, -0.79]
          : [0.56, 0.82, -0.44]),
    ).normalize(),
    sunColor: baseSunColor.getHex(),
    intensity: baseIntensity * weather.sunAttenuation,
    fogColor: baseFogColor.getHex(),
    fogDensity: baseFogDensity * weather.fogMultiplier,
    environment: baseEnv * (1 - darkCloud * 0.52),
    hemiSkyColor: hemiSky.getHex(),
    hemiGroundColor: hemiGround.getHex(),
    hemiIntensity: baseHemiIntensity * (1 - darkCloud * 0.34),
    windowEmissiveIntensity: Math.max(
      isNight ? 1.12 : 0,
      weather.windowBoost * (isNight ? 1.28 : 0.92),
    ),
    monumentUplightIntensity: isNight
      ? 2.8 + darkCloud * 0.7
      : darkCloud * 1.65 + mist * 0.35,
  };
}

type Atmosphere = ReturnType<typeof resolveRioAtmosphere>;

export function skyAndWater(
  scene: Scene,
  sun: DirectionalLight,
  hemi: HemisphereLight,
  field: Texture,
  weatherUniforms: RioWeatherUniforms = createRioWeatherUniforms(),
) {
  const sky = { value: new Texture() };
  const night = { value: 0 };
  const sunDir = { value: new Vector3() };
  const haze = { value: new Color() };
  const ripple = { value: new Vector3(0, 0, -1) };
  const clock = weatherUniforms.uClock;
  const uniforms = {
    sky,
    night,
    sunDir,
    haze,
    clock,
    ripple,
    field: { value: field },
    uCloudCover: weatherUniforms.uCloudCover,
    uCloudDarkness: weatherUniforms.uCloudDarkness,
    uRain: weatherUniforms.uRain,
    uWind: weatherUniforms.uWind,
    uMistDensity: weatherUniforms.uMistDensity,
    uFlash: weatherUniforms.uFlash,
    uFlashDir: weatherUniforms.uFlashDir,
    uFogDensity: weatherUniforms.uFogDensity,
  };

  const common = /*glsl*/ `
  uniform sampler2D sky;
  uniform vec3 sunDir;
  uniform vec3 haze;
  uniform float night;
  uniform float clock;
  uniform float uCloudCover;
  uniform float uCloudDarkness;
  uniform float uRain;
  uniform float uWind;
  uniform float uMistDensity;
  uniform float uFlash;
  uniform vec3 uFlashDir;
  uniform float uFogDensity;
  varying vec3 point;
  const float PI2 = 6.28318530718;

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbmClouds(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = rot * p * 2.05 + vec2(13.7, 7.3);
      a *= 0.48;
    }
    return v;
  }

  vec3 skyColor(vec3 d, float skyTime) {
    float phi = atan(d.z, d.x) / PI2 + 0.5;
    vec2 uv = vec2(fract(phi + 0.15 + skyTime * 0.000022), 0.5 + asin(clamp(d.y * 0.91 + 0.038, 0.0, 1.0)) / 3.14159265);
    vec3 hdr = min(vec3(3.0), texture2D(sky, uv).rgb);
    vec3 skyBase = mix(hdr * vec3(0.49, 0.66, 0.84), hdr * vec3(0.115, 0.174, 0.305), night);

    // Darken clear dome into moody slate-indigo under heavy overcast / storm clouds
    vec3 stormSky = mix(vec3(0.22, 0.28, 0.36), vec3(0.055, 0.075, 0.125), night);
    skyBase = mix(skyBase, stormSky, uCloudDarkness * 0.78);

    float sun = clamp(dot(d, sunDir), 0.0, 1.0);
    float sunVis = (1.0 - 0.8 * night) * (1.0 - uCloudDarkness * 0.9);
    vec3 baseCol = mix(haze, skyBase, smoothstep(-0.08, 0.22 + uMistDensity * 0.08, d.y)) +
      vec3(1.0, 0.83, 0.58) * (0.45 * pow(sun, 18.0) + 1.7 * pow(sun, 460.0)) * sunVis;

    // Perspective-curved animated stratocumulus / cumulonimbus cloud layer
    if (d.y > 0.01 && uCloudCover > 0.02) {
      vec2 drift = vec2(0.016 + 0.048 * uWind, 0.007 + 0.022 * uWind) * skyTime;
      vec2 cloudUv = d.xz / (d.y + 0.17) * 0.72 + drift;
      float c1 = fbmClouds(cloudUv);
      float c2 = fbmClouds(cloudUv * 2.15 - drift * 1.45);
      float density = c1 * 0.72 + c2 * 0.28;
      float threshold = mix(0.76, 0.24, uCloudCover);
      float cov = smoothstep(threshold, threshold + 0.32, density);
      float horizonFade = smoothstep(0.01, 0.19, d.y);
      float cloudAlpha = cov * horizonFade * clamp(uCloudCover * 1.2, 0.0, 0.96);

      // Cloud top/belly shading: sunlit cumulus vs brooding storm thunderheads
      vec3 litTop = mix(vec3(0.95, 0.96, 0.98), vec3(0.21, 0.25, 0.32), night);
      vec3 stormTop = mix(vec3(0.32, 0.37, 0.44), vec3(0.11, 0.14, 0.21), night);
      vec3 litBelly = mix(vec3(0.64, 0.71, 0.79), vec3(0.10, 0.13, 0.20), night);
      vec3 stormBelly = mix(vec3(0.13, 0.17, 0.23), vec3(0.04, 0.055, 0.095), night);

      vec3 topCol = mix(litTop, stormTop, uCloudDarkness);
      vec3 bellyCol = mix(litBelly, stormBelly, uCloudDarkness);
      float thickness = smoothstep(threshold, threshold + 0.44, density);
      vec3 cloudCol = mix(topCol, bellyCol, thickness * (0.52 + 0.45 * uCloudDarkness));

      // Silver-lining sun scattering through cloud edges
      float silver = pow(sun, 7.0) * (1.0 - thickness * 0.75) * (1.0 - night * 0.85) * (1.0 - uCloudDarkness * 0.55);
      cloudCol += vec3(1.0, 0.88, 0.70) * silver * 0.55;

      // In-cloud sheet lightning glow around strike azimuth
      float boltAlign = clamp(dot(d, uFlashDir), 0.0, 1.0);
      float sheetGlow = (0.28 + 1.35 * pow(boltAlign, 5.0)) * (0.45 + 0.55 * (1.0 - thickness * 0.5));
      cloudCol += vec3(0.72, 0.86, 1.0) * uFlash * sheetGlow;

      baseCol = mix(baseCol, cloudCol, cloudAlpha);
    }

    // Subtle global sky flash pulse during lightning strike
    baseCol += vec3(0.24, 0.34, 0.48) * uFlash * (0.35 + 0.65 * clamp(dot(d, uFlashDir), 0.0, 1.0));
    return baseCol;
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

    vec2 rainRipples(vec2 p, float t, float strength) {
      vec2 grad = vec2(0.0);
      for (int layer = 0; layer < 2; layer++) {
        float scale = layer == 0 ? 0.42 : 0.74;
        vec2 gp = p * scale + vec2(float(layer) * 19.3, float(layer) * 7.1);
        vec2 cell = floor(gp);
        vec2 f = fract(gp) - 0.5;
        float h = hash21(cell + float(layer) * 41.0);
        float phase = fract(t * (1.35 + 0.45 * h) + h * 7.13);
        vec2 center = vec2(hash21(cell + 3.1) - 0.5, hash21(cell + 8.7) - 0.5) * 0.52;
        vec2 diff = f - center;
        float r = length(diff);
        float radius = phase * 0.46;
        float ring = exp(-abs(r - radius) * 26.0) * (1.0 - phase) * smoothstep(0.0, 0.08, phase);
        grad += (diff / max(0.02, r)) * cos((r - radius) * 34.0) * ring * strength;
      }
      return grad;
    }

    void main(){
      vec3 view=cameraPosition-point;
      float dist=length(view);
      vec3 v=view/dist;
      vec2 p=point.xz;
      vec2 uv=groundUv(p);
      float coast=all(lessThan(abs(uv-.5),vec2(.5)))?max(0.,1.-2.*texture2D(field,uv).a):1.;
      // Fade the moving normal field into a still distant reflection; windy storms carry swell farther.
      float windFade=1.-smoothstep(95.,640.+uWind*520.,dist);
      vec2 wave=vec2(0.);
      vec2 q=p*(.51+.14*uWind)+sin(p.yx*.087)+1.2*cos(p*.051+p.yx*.04);
      float footprint=max(length(dFdx(q)),length(dFdy(q)));
      float strength=(.011+.026*uWind)*windFade;
      float chopAccum=0.;
      for(int k=0;k<5;k++){
        float amp=strength*(1.-smoothstep(.48,1.85,footprint));
        if(amp<=0.)break;
        float t=clock*(.34+.19*float(k))*(1.+uWind*1.35);
        vec2 dw=amp*vec2(sin(q.x+t+sin(q.y*.78)),cos(q.y-t+.8*cos(q.x*.48)));
        wave+=dw;
        chopAccum+=length(dw);
        q=mat2(1.57,-1.21,1.21,1.57)*q;
        footprint*=1.98;
        strength*=.83;
      }
      // Raindrop impact concentric ripples on near/mid bay water
      if (uRain > 0.02 && dist < 520.0) {
        float rainDistFade = (1.0 - smoothstep(140.0, 520.0, dist)) * uRain;
        wave += rainRipples(p, clock, 0.085 * rainDistFade);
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
      body=mix(body,vec3(.018,.044,.062),uCloudDarkness*.68);
      body*=mix(1.,.24,night);
      vec3 farMirror=mix(vec3(.029,.121,.172),vec3(.075,.098,.125),uCloudDarkness*.75)*(1.-night*.72);
      vec3 mirror=mix(skyColor(vec3(ref.x,abs(ref.y),ref.z),clock*.15)*.52,farMirror,smoothstep(300.,3200.,dist));
      float spec=max(0.,dot(n,normalize(v+sunDir)));
      vec2 swell=sin(p*.012+sin(p.yx*.005)*2.5+cos(p*.003)*3.);
      vec3 c=mix(body,mirror,fres)+vec3(.003,.008,.011)*swell.x*swell.y*(1.-night*.84)*(1.-uCloudDarkness*.55);
      float sunGlintMask=(1.-night*.83)*(1.-uCloudDarkness*.82);
      c+=vec3(1.,.82,.61)*(pow(spec,96.)*.35+pow(spec,420.)*.75*windFade)*sunGlintMask;

      // Storm whitecap foam along choppy crests
      float foam=smoothstep(.045,.115,chopAccum)*uWind*windFade;
      c+=mix(vec3(.58,.68,.75),vec3(.24,.31,.40),night)*foam*.45;

      // Electric-blue specular reflection across waves during lightning strike
      float boltSpec=max(0.,dot(n,normalize(v+uFlashDir)));
      c+=vec3(.74,.88,1.)*uFlash*(.16+pow(boltSpec,44.)*.85);

      // Static shallows follow bathymetry, without a travelling stripe on land.
      c+=vec3(.013,.022,.024)*(1.-smoothstep(0.,.066,coast))*(1.-night*.8)*(1.-uCloudDarkness*.45);
      float waterFog=1.-exp(-pow(dist*max(0.000086, uFogDensity*0.84),1.88));
      c=mix(c,haze,clamp(waterFog+uMistDensity*0.22*(1.-exp(-dist*0.00045)),0.,0.96));
      gl_FragColor=vec4(c,1.);
    ` +
        end,
    }),
  );
  water.receiveShadow = false;
  scene.add(dome, water);

  const fog = new FogExp2(0xb9d5e4, 0.000107);
  scene.fog = fog;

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
      hemi.color.set(atmo.hemiSkyColor);
      hemi.groundColor.set(atmo.hemiGroundColor);
      hemi.intensity = atmo.hemiIntensity;
      scene.environment = environment;
      scene.environmentIntensity = atmo.environment;
      haze.value.set(atmo.fogColor);
      weatherUniforms.uMistColor.value.set(atmo.fogColor);
      weatherUniforms.uFogDensity.value = atmo.fogDensity;
      fog.color.set(atmo.fogColor);
      fog.density = atmo.fogDensity;
    },
  };
}

export function terrainMaterial(
  field: Texture,
  rock: Texture,
  bump: Texture,
  soil: Texture,
  weatherUniforms: RioWeatherUniforms = createRioWeatherUniforms(),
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
      uWetness: weatherUniforms.uWetness,
      uMistDensity: weatherUniforms.uMistDensity,
      uMistColor: weatherUniforms.uMistColor,
    });
    shader.vertexShader =
      'varying vec3 pt;varying vec3 norm;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n pt=position;norm=normal;',
      );
    shader.fragmentShader =
      'varying vec3 pt; varying vec3 norm; uniform sampler2D field,rock,bumpTex,soil; uniform float uWetness,uMistDensity; uniform vec3 uMistColor;\n' +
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
        // Rain-soaked terrain & granite darkening
        albedo*=mix(1.0, 0.56, uWetness * (0.48 + 0.52 * cliff));
        diffuseColor.rgb=albedo*(.18+.82*max(0.,2.*land.a-1.));
      `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /*glsl*/ `
        #include <roughnessmap_fragment>
        roughnessFactor *= mix(1.0, 0.36, uWetness * (0.35 + 0.65 * cliff));
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          /*glsl*/ `
        vec3 perturb=texture2D(bumpTex,rockUv).rgb*2.-1.;
        normal=normalize(normal+mat3(viewMatrix)*vec3(perturb.x,perturb.y,perturb.x)*cliff*.42);
      `,
        )
        .replace(
          '#include <fog_fragment>',
          /*glsl*/ `
        #include <fog_fragment>
        if (uMistDensity > 0.01) {
          float vDist = length(cameraPosition - pt);
          float hFog = exp(-max(0.0, pt.y - 16.0) / 145.0) * (1.0 - exp(-vDist * 0.00068)) * uMistDensity * 0.84;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uMistColor, clamp(hFog, 0.0, 0.84));
        }
      `,
        );
  };
  return mat;
}

export function facadeMaterial(
  weatherUniforms: RioWeatherUniforms = createRioWeatherUniforms(),
) {
  const mat = new MeshStandardMaterial({
    flatShading: true,
    side: DoubleSide,
    roughness: 0.74,
  });
  const lights = { value: 0 };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.night = lights;
    shader.uniforms.uWetness = weatherUniforms.uWetness;
    shader.uniforms.uMistDensity = weatherUniforms.uMistDensity;
    shader.uniforms.uMistColor = weatherUniforms.uMistColor;
    shader.vertexShader =
      'attribute vec3 facade; varying vec3 wall; varying vec3 wPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nwall=facade; wPos=(modelMatrix*vec4(transformed,1.0)).xyz;',
      );
    shader.fragmentShader =
      'uniform float night,uWetness,uMistDensity; uniform vec3 uMistColor; varying vec3 wall; varying vec3 wPos;\n' +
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
      diffuseColor.rgb*=(1.-.49*min(1.0, night));
      diffuseColor.rgb*=mix(1.0, 0.72, uWetness);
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
          `#include <roughnessmap_fragment>
          if(wall.z>0.) roughnessFactor-=.46*pane;
          roughnessFactor = max(0.08, roughnessFactor - 0.28 * uWetness);`,
        )
        .replace(
          '#include <fog_fragment>',
          /*glsl*/ `
          #include <fog_fragment>
          if (uMistDensity > 0.01) {
            float vDist = length(cameraPosition - wPos);
            float hFog = exp(-max(0.0, wPos.y - 16.0) / 145.0) * (1.0 - exp(-vDist * 0.00068)) * uMistDensity * 0.84;
            gl_FragColor.rgb = mix(gl_FragColor.rgb, uMistColor, clamp(hFog, 0.0, 0.84));
          }
        `,
        );
  };
  return { mat, lights };
}
