import {
  ASCII_ATLAS_COUNT,
  ASCII_CELL_HEIGHT,
  ASCII_CELL_WIDTH,
  ASCII_DIRECTION_BINS,
  ASCII_FIELD_CELL_HEIGHT,
  ASCII_FIELD_CELL_WIDTH,
  ASCII_RAMP_COUNT,
} from './seamind-ascii-atlas';

export const ASCII_RIBBON_SEGMENTS = 7;
export const ASCII_WHALE_POSE_POINTS = 21;

const fieldCell = `vec2(${ASCII_FIELD_CELL_WIDTH}.0, ${ASCII_FIELD_CELL_HEIGHT}.0)`;
const glyphCell = `vec2(${ASCII_CELL_WIDTH}.0, ${ASCII_CELL_HEIGHT}.0)`;
const scene = /* glsl */ `
  uniform float uAngle, uAspect, uHorizon;
  uniform vec3 uSun, uLantern;
  uniform vec4 uBeam, uPointer;
  uniform vec4 uRipples[4];
  uniform vec3 uInk, uSunCore, uSunCoral, uDusk, uHorizonRose, uWhale, uBelly, uDeep, uFoam, uBeacon, uAccent;

  float hash(vec2 p) {
    vec3 n = fract(vec3(p.xyx) * 0.1031);
    n += dot(n, n.yzx + 33.33);
    return fract((n.x + n.y) * n.z);
  }

  vec2 world(vec2 uv) { return vec2(uv.x * uAspect, 1.0 - uv.y); }

  float horizon(float x) {
    return uHorizon + 0.0085 * sin(x * 5.2 - 2.0 * uAngle)
                    + 0.0042 * sin(x * 9.8 + uAngle);
  }

  float beamAt(vec2 p) {
    vec2 d = p - uLantern.xy;
    vec2 axis = vec2(cos(uBeam.x), sin(uBeam.x));
    float along = dot(d, axis);
    float off = abs(d.x * axis.y - d.y * axis.x);
    float width = 0.002 + max(0.0, along) * uBeam.z;
    float radial = off / width;
    float penumbra = exp(-0.85 * radial * radial);
    float core = exp(-8.0 * radial * radial);
    return step(0.0, along) * (0.52 * penumbra + 0.48 * core)
      * (1.0 - smoothstep(0.02, uBeam.y, along)) * uLantern.z;
  }

  float interaction(vec2 p) {
    float energy = 0.0;
    if (uPointer.z > 0.001) {
      float d = max(0.0, 1.0 - length(p - uPointer.xy) / max(0.001, uPointer.w));
      energy = d * d * uPointer.z;
    }
    for (int i = 0; i < 4; ++i) {
      vec4 ripple = uRipples[i];
      if (ripple.w > 0.0) {
        float offset = (length(p - ripple.xy) - ripple.z) / max(0.001, uPointer.w * 0.16);
        energy += exp(-offset * offset) * ripple.w;
      }
    }
    return clamp(energy, 0.0, 1.0);
  }
`;

const water = /* glsl */ `
  // Y displacement, its lateral derivative, and crests on the same surface.
  vec3 swellAt(float x, float distance) {
    float depth = sqrt(max(0.0, distance));
    float bend = x * 4.8 + depth * 8.0;
    float swell = x * 9.2 + depth * 64.0 + 2.2 * sin(bend) - 2.0 * uAngle;
    float chop = -x * 23.0 + depth * 98.0 + 3.0 * uAngle;
    float longWave = x * 5.5 - depth * 20.0 + uAngle;
    float broad = 0.002 + depth * 0.011;
    float shortWave = depth * 0.0036;
    float lift = sin(swell) * broad + sin(chop) * shortWave + sin(longWave) * 0.004;
    float slope = cos(swell) * broad * (9.2 + 10.56 * cos(bend))
      - cos(chop) * shortWave * 23.0 + cos(longWave) * 0.022;
    float bank = smoothstep(-0.85, 0.75, sin(longWave + sin(chop) * 0.35));
    float crest = 0.5 + 0.5 * cos(swell);
    crest *= crest;
    return vec3(lift, slope, crest * (0.22 + 0.78 * bank));
  }

  float brokenReflection(float x, float depth, float crest) {
    float split = sin(depth * 63.0 - uAngle) * (0.006 + 0.036 * depth);
    float distance = abs(x - uSun.x + split);
    return exp(-distance / (0.018 + 0.20 * depth)) * crest;
  }
`;

export const ASCII_QUAD_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.99, 1.0);
  }
`;

export const ASCII_SKY_FRAGMENT = /* glsl */ `
  ${scene}
  ${water}
  varying vec2 vUv;
  uniform vec2 uFieldSize;
  uniform vec3 uSpray;

  float bird(vec2 p, vec2 center, float beat) {
    vec2 d = (p - center) * vec2(77.0, 130.0);
    float arc = -sin(abs(d.x) * 2.1) * (0.27 + 0.14 * beat);
    return (1.0 - smoothstep(0.13, 0.24, abs(d.y - arc))) * (1.0 - smoothstep(0.7, 1.0, abs(d.x)));
  }

  void main() {
    vec2 p = world(vUv);
    vec2 cell = floor(vUv * uFieldSize / ${fieldCell});
    float seed = hash(cell);
    float edge = horizon(p.x);
    vec3 color;
    if (p.y < edge) {
      float dist = length(p - uSun.xy) / uSun.z;
      float disk = 1.0 - smoothstep(0.89, 1.015, dist);
      float halo = exp(-2.7 * dist) * (0.25 + 0.12 * seed);
      float stars = step(0.9972, seed) * (0.035 + 0.037 * sin(uAngle * 2.0 + seed * 391.0));
      float cloudLine = 0.30 + 0.042 * sin(p.x * 7.0 + uAngle) + 0.021 * cos(p.x * 13.0 - 2.0 * uAngle);
      float cloud = exp(-abs(p.y - cloudLine) / 0.022)
        * smoothstep(-0.48, 0.83, cos(p.x * 11.0 - uAngle)) * (0.11 + 0.035 * seed);
      float hazeLine = 0.48 + 0.027 * sin(p.x * 9.0 - uAngle);
      float haze = exp(-abs(p.y - hazeLine) / 0.038) * (0.07 + 0.018 * seed);
      float sunBand = 0.90 + 0.085 * sin((p.y - uSun.y) * 135.0 + sin(p.x * 19.0));
      float veil = cloud * smoothstep(0.35, 0.91, dist);
      float birds = bird(p, vec2(uAspect * 0.49 + sin(uAngle) * 0.027, 0.12), sin(5.0 * uAngle))
        + 0.65 * bird(p, vec2(uAspect * 0.63 + sin(uAngle + 0.3) * 0.027, 0.17), sin(5.0 * uAngle + 1.1));
      color = mix(uSunCore, uSunCoral, smoothstep(0.27, 1.15, dist))
        * (disk * (0.46 * sunBand + 0.058 * seed - veil * 0.75) + halo)
        + uDusk * cloud + uHorizonRose * haze + uInk * (stars + birds * 0.28);
    } else {
      float depth = clamp((p.y - edge) / (1.0 - edge), 0.0, 1.0);
      float crest = swellAt(p.x, depth).z;
      float reflect = brokenReflection(p.x, depth, crest);
      float lanternWake = exp(-abs(p.x - uLantern.x + sin(depth * 38.0 - uAngle) * 0.012) / (0.013 + 0.055 * depth))
        * exp(-4.0 * depth) * crest;
      color = uDeep * (0.018 + 0.12 * crest) + uSunCore * reflect * 0.11
        + mix(uBeacon, uSunCore, 0.74) * lanternWake * 0.09;
    }
    vec2 droplet = (p - uSpray.xy) / vec2(0.15, 0.09);
    float plumeOffset = droplet.y + 0.33 * droplet.x - 0.24 * droplet.x * droplet.x;
    float plume = exp(-5.8 * plumeOffset * plumeOffset);
    float spray = exp(-dot(droplet, droplet) * 2.7) * plume * step(0.925, seed) * uSpray.z;
    float glint = sin(seed * 383.0 + uAngle * 3.0);
    color += uFoam * spray * (0.16 + 0.28 * glint * glint);
    color += mix(uBeacon, uSunCore, 0.67) * beamAt(p) * (0.12 + 0.12 * seed);
    color += uAccent * interaction(p) * smoothstep(0.5, 0.95, seed) * 0.20;
    gl_FragColor = vec4(color, 1.0);
  }
`;

export const ASCII_RIBBON_VERTEX = /* glsl */ `
  ${scene}
  ${water}
  attribute vec4 aRoot;
  attribute vec2 aRibbon;
  uniform vec4 uSpine[${ASCII_WHALE_POSE_POINTS}];
  uniform vec2 uFins[12];
  uniform float uWhaleScale, uPixel;
  varying vec2 vDirection;
  varying vec3 vColor;
  varying float vWeight, vSide, vWhale;

  vec2 offsetAt(vec2 head, float angle, float reach, float bend, float s) {
    float turn = angle + bend * s;
    return head + vec2(cos(turn), sin(turn)) * reach * s;
  }

  void main() {
    float part = aRoot.z;
    float seed = aRoot.w;
    vec2 root;
    vec2 tangent;
    vec3 color;
    float reach;
    float width;
    float depth;
    float sheen;
    if (part < 0.5) {
      float x = aRoot.x * uAspect;
      float nearField = aRoot.y;
      float edge = horizon(x);
      vec3 wave = swellAt(x, nearField);
      root = vec2(x, mix(edge, 1.008, nearField) + wave.x);
      tangent = normalize(vec2(1.0, wave.y + 0.085 * sin(x * 21.0 + nearField * 34.0 - uAngle)));
      float crest = wave.z;
      float reflect = brokenReflection(x, nearField, crest);
      color = mix(uDeep, uFoam, crest * 0.67 + seed * 0.07) * (0.13 + 0.39 * crest);
      color += uSunCore * reflect * (0.19 + 0.27 * seed);
      reach = mix(0.004, 0.025, nearField) * (0.58 + seed * 0.64 + crest * 0.42);
      width = max(uPixel * 0.58, 0.00034 + nearField * 0.00052);
      depth = 0.56 - nearField * 0.13 - seed * 0.10;
      sheen = 0.05 * (0.5 * crest + reflect);
    } else {
      float s = aRoot.x;
      float across = aRoot.y;
      if (part < 1.5) {
        float spineIndex = s * ${ASCII_WHALE_POSE_POINTS - 1}.0;
        int i = min(${ASCII_WHALE_POSE_POINTS - 2}, int(floor(spineIndex)));
        vec4 a = uSpine[i];
        vec4 b = uSpine[i + 1];
        vec4 spine = mix(a, b, spineIndex - float(i));
        tangent = normalize(b.xy - a.xy);
        vec2 normal = vec2(-tangent.y, tangent.x);
        float caudal = smoothstep(0.64, 0.96, s);
        float bellyDepth = mix(1.16, 0.97, caudal);
        root = spine.xy + normal * across * spine.z * (across < 0.0 ? bellyDepth : 0.94);
        tangent = normalize(tangent + normal * (0.25 * across * sin(8.0 * s - 3.0 * across) + 0.16 * sin(17.0 * s + 3.0 * across)));
      } else {
        int start = (int(part) - 2) * 3;
        vec2 a = uFins[start];
        vec2 b = uFins[start + 1];
        vec2 c = uFins[start + 2];
        root = mix(mix(a, b, s), mix(b, c, s), s);
        tangent = normalize(mix(b - a, c - b, s));
        float taper = pow(max(0.0, 1.0 - s), 0.64);
        float widthFactor = part < 3.5 ? 0.019 : 0.041;
        root += vec2(-tangent.y, tangent.x) * across * taper * uWhaleScale * widthFactor;
      }
      float rim = smoothstep(0.66, 1.0, across);
      float belly = smoothstep(-0.04, 0.76, -across);
      float shape = sqrt(max(0.0, 1.0 - across * across));
      float body = 1.0 - step(1.5, part);
      float fleck = sin(50.0 * s + sin(across * 10.0)) * sin(9.0 * across - 14.0 * s);
      float fold = 0.5 + 0.5 * cos(across * 72.0 + 6.5 * sin(s * 7.0) + 3.0 * s);
      float throat = body * belly * (1.0 - smoothstep(0.36, 0.53, s));
      float mouth = body * (1.0 - smoothstep(0.24, 0.32, s)) * smoothstep(0.026, 0.063, s)
        * (1.0 - smoothstep(0.015, 0.083, abs(across + 0.26 + 0.16 * sin(s * 11.0))));
      vec3 skin = mix(uWhale, uBelly, 0.64 * belly + 0.08 * fleck);
      float volume = (0.25 + 0.72 * shape) * (0.63 + 0.37 * smoothstep(-0.65, 0.64, across));
      color = skin * volume * (0.81 + 0.19 * seed + 0.12 * fleck);
      color *= max(0.14, 1.0 - 0.56 * fold * throat - 0.50 * mouth);
      color = mix(color, uSunCore * (0.45 + 0.12 * fleck), rim * (0.28 + 0.26 * shape));
      reach = (0.0037 + 0.009 * seed) * uWhaleScale * (0.44 + 0.56 * shape);
      width = max(uPixel * 0.66, 0.00066) * (0.70 + 0.55 * seed);
      depth = -0.24 - seed * 0.13;
      sheen = 0.04 + 0.065 * rim;
    }
    float s = aRibbon.y;
    float wave = sin(root.x * 8.5 - root.y * 6.0 - uAngle * 2.0);
    float group = sin(root.x * 23.0 + root.y * 15.0 - 3.0 * uAngle + s * 1.8);
    float bend = 0.30 * wave + 0.22 * group + 0.12 * sin(uAngle * 4.0 + seed * 6.28);
    float angle = atan(tangent.y, tangent.x) + 0.18 * wave;
    vec2 p = offsetAt(root, angle, reach, bend, s);
    vec2 dir = normalize(offsetAt(root, angle, reach, bend, s + 0.04) - p);
    p += vec2(-dir.y, dir.x) * aRibbon.x * width * mix(1.0, 0.33, s);
    float sunGlint = pow(abs(dir.x * 0.45 - dir.y * 0.89), 7.0) * (0.6 + 0.4 * wave);
    vColor = color * (0.81 + 0.31 * s + 0.12 * seed) + uSunCore * sunGlint * sheen;
    vDirection = dir;
    vSide = aRibbon.x;
    vWeight = mix(0.30, 0.98, s);
    vWhale = step(0.5, part);
    gl_Position = vec4(p.x / uAspect * 2.0 - 1.0, 1.0 - p.y * 2.0, depth, 1.0);
  }
`;

export const ASCII_RIBBON_COLOR = /* glsl */ `
  ${scene}
  uniform vec2 uFieldSize, uEye;
  uniform float uWhaleScale;
  varying vec3 vColor;
  varying float vSide, vWhale;
  void main() {
    vec2 p = world(gl_FragCoord.xy / uFieldSize);
    vec3 color = vColor * (1.0 - 0.27 * vSide * vSide)
      + mix(uBeacon, uSunCore, 0.62) * beamAt(p) * 0.17 + uAccent * interaction(p) * 0.19;
    if (vWhale > 0.5) {
      vec2 eye = (p - uEye) / (vec2(0.009, 0.0058) * uWhaleScale);
      float distance = length(eye);
      float iris = 1.0 - smoothstep(0.58, 1.28, distance);
      float socket = smoothstep(0.65, 1.0, distance) * (1.0 - smoothstep(1.40, 1.72, distance));
      float glint = 1.0 - smoothstep(0.12, 0.51, length(eye - vec2(0.27, -0.23)));
      color = color * (1.0 - 0.84 * iris) + uBelly * socket * 0.085 + uSunCore * glint * 0.48;
    }
    gl_FragColor = vec4(color, 1.0);
  }
`;

export const ASCII_RIBBON_DIRECTION = /* glsl */ `
  varying vec2 vDirection;
  varying float vWeight, vWhale;
  void main() {
    vec2 d = normalize(vDirection);
    gl_FragColor = vec4(vWeight * vec2(d.x * d.x - d.y * d.y, 2.0 * d.x * d.y), vWeight, vWhale);
  }
`;

export const ASCII_REDUCE_FRAGMENT = /* glsl */ `
  uniform sampler2D uColor, uDirection;
  uniform vec2 uFieldSize;
  void main() {
    vec2 start = floor(gl_FragCoord.xy) * ${fieldCell};
    vec3 color = vec3(0.0);
    vec3 peak = vec3(0.0);
    vec4 heading = vec4(0.0);
    for (int y = 0; y < ${ASCII_FIELD_CELL_HEIGHT}; ++y) {
      for (int x = 0; x < ${ASCII_FIELD_CELL_WIDTH}; ++x) {
        vec2 uv = (start + vec2(float(x), float(y)) + 0.5) / uFieldSize;
        vec3 c = texture2D(uColor, uv).rgb;
        color += c;
        peak = max(peak, c);
        heading += texture2D(uDirection, uv);
      }
    }
    // The doubled-angle mean follows living-ascii's direction pass.
    float agreement = length(heading.xy) / max(heading.z, 0.0001);
    float coherence = agreement * smoothstep(0.65, 5.8, heading.z);
    float angle = 0.5 * atan(heading.y, heading.x + 1e-8);
    float bins = ${ASCII_DIRECTION_BINS}.0;
    float bin = mod(floor(angle * bins / 3.14159265359 + 0.5) + bins, bins);
    vec3 mass = mix(color / ${ASCII_FIELD_CELL_WIDTH * ASCII_FIELD_CELL_HEIGHT}.0, peak, 0.12);
    float whale = step(2.0, heading.w);
    gl_FragColor = vec4(mass, whale * bins + bin + 0.8 * clamp(coherence, 0.0, 1.0));
  }
`;

export const ASCII_OUTPUT_FRAGMENT = /* glsl */ `
  ${scene}
  varying vec2 vUv;
  uniform sampler2D uCells, uAtlas, uBook, uLighthouse, uBoat, uFisherman;
  uniform vec2 uGrid, uCssSize;
  uniform vec4 uBookRect, uLighthouseRect, uBoatRect, uFishermanRect;
  uniform vec2 uBoatRotation, uBobber;
  uniform float uCoverage[${ASCII_ATLAS_COUNT}], uDark, uLighthouseWaterline;
  uniform vec3 uBackground;

  vec2 lineArt(sampler2D image, vec4 rect, vec2 p) {
    vec2 uv = (p - rect.xy) / rect.zw;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThanEqual(uv, vec2(1.0)))) return vec2(0.0);
    vec2 mark = texture2D(image, uv).rg;
    return vec2(mark.r, floor(mark.g * 255.0 + 0.5));
  }

  vec3 lighthouseMasks(vec2 p) {
    vec2 uv = (p - uLighthouseRect.xy) / uLighthouseRect.zw;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThanEqual(uv, vec2(1.0)))) return vec3(0.0);
    return texture2D(uLighthouse, uv).rgb;
  }

  void main() {
    vec2 p = world(vUv);
    vec2 gridPosition = min(vUv * uGrid, uGrid - 0.0001);
    vec2 cell = floor(gridPosition);
    vec4 info = texture2D(uCells, (cell + 0.5) / uGrid);
    vec2 glyphUv = fract(gridPosition);
    vec2 local = floor(vec2(glyphUv.x, 1.0 - glyphUv.y) * ${glyphCell});
    local = min(local, ${glyphCell} - 1.0);
    float magnitude = max(info.r, max(info.g, info.b));
    float tonalStrength = magnitude * mix(3.6, 1.0, uDark);
    float bin = mod(floor(info.a), ${ASCII_DIRECTION_BINS}.0);
    float coherence = fract(info.a);
    float grain = hash(cell + 31.0);
    float weight = min(3.0, floor(sqrt(tonalStrength) * 5.4 + 0.48 * grain));
    float glyph = ${ASCII_RAMP_COUNT}.0 + weight * ${ASCII_DIRECTION_BINS}.0 + bin;
    if (coherence < (0.24 + 0.055 * grain) || tonalStrength < 0.023) {
      glyph = min(${ASCII_RAMP_COUNT - 1}.0, floor(sqrt(tonalStrength) * 7.0 + 0.6 * grain));
    }
    vec2 atlasUv = vec2((glyph * ${ASCII_CELL_WIDTH}.0 + local.x + 0.5) /
      ${ASCII_ATLAS_COUNT * ASCII_CELL_WIDTH}.0, (local.y + 0.5) / ${ASCII_CELL_HEIGHT}.0);
    float mark = texture2D(uAtlas, atlasUv).r;
    float coverage = uCoverage[int(glyph)];
    float target = min(0.72, tonalStrength / (0.98 + 0.61 * tonalStrength) * (0.81 + 0.09 * uDark));
    float ink = min(0.94, min(target * 3.85, target / max(coverage, 0.03)));
    float paper = max(0.0, (target - ink * coverage) / (1.0 - coverage));
    vec3 hue = mix(info.rgb / max(magnitude, 0.0001), vec3(0.78), 0.095);
    float amber = smoothstep(0.13, 0.54, hue.r - hue.b);
    vec3 inkOnLight = mix(mix(uInk, hue * 0.28, 0.53), mix(uSunCoral, uInk, 0.27), amber);
    hue = mix(inkOnLight, hue, uDark);
    float alpha = mix(paper, ink, mark);

    float sunDist = length(p - uSun.xy);
    float aura = exp(-sunDist * 5.5);
    float sea = smoothstep(-0.014, 0.058, p.y - horizon(p.x));
    float lantern = exp(-length(p - uLantern.xy) * 36.0);
    float beam = beamAt(p);
    float rimHaze = exp(-abs(p.y - uHorizon) * 7.5);
    vec3 dusk = mix(uDusk, uHorizonRose, rimHaze * 0.72);
    vec3 color = mix(uBackground, mix(dusk, uDeep, sea), mix(0.09, 0.14, uDark));
    color = mix(color, uSunCoral, aura * (0.12 + uDark * 0.07));
    color = mix(color, mix(uBeacon, uSunCore, 0.77), (lantern * 0.23 + beam * 0.095) * uLantern.z);
    vec2 grid = abs(mod(vUv * uCssSize - uCssSize * 0.5 + 12.0, 24.0) - 12.0);
    color = mix(color, uInk, (1.0 - smoothstep(0.15, 0.8, min(grid.x, grid.y))) * 0.012 * (1.0 - sea));
    color = mix(color, hue, alpha);

    vec2 book = lineArt(uBook, uBookRect, p);
    vec2 folio = (p - uBookRect.xy) / uBookRect.zw;
    float spread = abs(folio.x - 0.5);
    float pages = smoothstep(0.025, 0.055, spread) * (1.0 - smoothstep(0.38, 0.46, spread))
      * smoothstep(0.20, 0.36, folio.y - spread * 0.14)
      * (1.0 - smoothstep(0.78, 0.84, folio.y + spread * 0.14));
    vec3 page = mix(uInk, uSunCore, 0.18 + 0.29 * clamp(folio.x, 0.0, 1.0));
    if (book.y == 77.0 || book.y == 67.0) page = mix(page, uSunCoral, 0.54);
    if (book.y == 42.0) page = mix(uInk, uSunCore, 0.62);
    float bookVisible = 1.0 - step(${ASCII_DIRECTION_BINS}.0, info.a);
    color = mix(color, page, pages * (0.035 + 0.040 * spread) * bookVisible);
    color = mix(color, page, bookVisible * book.x * (0.64 + 0.25 * smoothstep(0.04, 0.24, spread)));

    float reflectionDepth = p.y - uLighthouseWaterline;
    if (reflectionDepth > 0.0 && reflectionDepth < 0.13 && abs(p.x - uLantern.x) < uLighthouseRect.z * 0.55) {
      float ripple = sin(p.y * 180.0 + p.x * 21.0 - 2.0 * uAngle);
      vec3 reflection = lighthouseMasks(vec2(p.x + (0.003 + reflectionDepth * 0.15) * ripple,
        uLighthouseWaterline - reflectionDepth * 1.5));
      float broken = smoothstep(0.05, 0.87, ripple) * (1.0 - smoothstep(0.01, 0.13, reflectionDepth));
      color = mix(color, mix(uSunCore, uFoam, 0.44), (reflection.r * 0.18 + reflection.g * 0.35) * broken);
    }
    vec3 tower = lighthouseMasks(p);
    vec3 stone = mix(uInk, uSunCore, 0.25 + 0.15 * smoothstep(0.0, uLighthouseRect.z * 0.28, p.x - uLantern.x));
    vec3 brass = mix(uSunCore, uInk, 0.16);
    color = mix(color, mix(uDeep, uInk, 0.42), tower.b * 0.73);
    color = mix(color, stone, tower.r * 0.87);
    color = mix(color, brass, tower.g * (0.72 + 0.28 * uLantern.z));

    vec2 pivot = uBoatRect.xy + uBoatRect.zw * vec2(0.52, 0.64);
    vec2 d = p - pivot;
    vec2 rock = pivot + vec2(d.x * uBoatRotation.x + d.y * uBoatRotation.y,
                             d.y * uBoatRotation.x - d.x * uBoatRotation.y);
    vec2 figureUv = (rock - uFishermanRect.xy) / uFishermanRect.zw;
    if (all(greaterThanEqual(figureUv, vec2(0.0))) && all(lessThan(figureUv, vec2(1.0)))) {
      vec4 figure = texture2D(uFisherman, figureUv);
      color = mix(color, mix(figure.rgb, uSunCore, 0.12 * beam), figure.a);
    }
    vec2 boat = lineArt(uBoat, uBoatRect, rock);
    vec3 hull = mix(uInk, uSunCore, 0.27);
    if (boat.y == 87.0) hull = mix(uDeep, uFoam, 0.55);
    if (boat.y == 65.0 || boat.y == 83.0) hull = mix(uInk, uHorizonRose, 0.23);
    color = mix(color, mix(hull, uBeacon, beam * 0.18), boat.x * 0.90);
    float bobber = 1.0 - smoothstep(0.001, 0.0037, distance(p, uBobber));
    vec2 wakeDelta = (p - uBobber) * vec2(1.0, 4.8);
    float wakeDist = length(wakeDelta);
    float wake = (1.0 - smoothstep(0.003, 0.047, wakeDist))
      * smoothstep(0.72, 0.98, cos(wakeDist * 280.0 - 2.0 * uAngle));
    color = mix(color, uFoam, wake * 0.14);
    color = mix(color, uSunCore, bobber * 0.62);

    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;
