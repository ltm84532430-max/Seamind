import {
  BufferAttribute,
  CanvasTexture,
  Color,
  DataTexture,
  DoubleSide,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  NearestFilter,
  NoBlending,
  OrthographicCamera,
  PlaneGeometry,
  RedFormat,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import {
  ASCII_CELL_HEIGHT,
  ASCII_FIELD_CELL_HEIGHT,
  ASCII_FIELD_CELL_WIDTH,
  buildAsciiStrokeAtlas,
} from './seamind-ascii-atlas';
import {
  ASCII_WORLD_LINE_ART,
  ASCII_WORLD_LOOP_SECONDS,
  buildSceneFrameContext,
  type AsciiScenePreset,
  type AsciiWorldPalette,
  type FishermanBoatPose,
  type LighthousePose,
  type RgbColor,
  type WhalePose,
} from './seamind-ascii-scene';
import {
  ASCII_OUTPUT_FRAGMENT,
  ASCII_QUAD_VERTEX,
  ASCII_REDUCE_FRAGMENT,
  ASCII_RIBBON_COLOR,
  ASCII_RIBBON_DIRECTION,
  ASCII_RIBBON_SEGMENTS,
  ASCII_RIBBON_VERTEX,
  ASCII_SKY_FRAGMENT,
  ASCII_WHALE_POSE_POINTS,
} from './seamind-ascii-shaders';
import { FISHERMAN_FIGURE_BOX, paintFisherman } from './seamind-fisherman-art';
import {
  LIGHTHOUSE_ART,
  paintLighthouseMasks,
  positionLighthouseArt,
} from './seamind-lighthouse-art';

export interface AsciiWorldPoint {
  x: number;
  y: number;
}

export interface AsciiWorldPointer extends AsciiWorldPoint {
  strength: number;
}

export interface AsciiWorldRipple extends AsciiWorldPoint {
  age: number;
}

const targetOptions = {
  type: HalfFloatType,
  minFilter: NearestFilter,
  magFilter: NearestFilter,
  stencilBuffer: false,
};

function makeRibbonGeometry() {
  const geometry = new InstancedBufferGeometry();
  const vertices = (ASCII_RIBBON_SEGMENTS + 1) * 2;
  const surface = new Float32Array(vertices * 2);
  const indices: number[] = [];
  for (let step = 0; step <= ASCII_RIBBON_SEGMENTS; step += 1) {
    const i = step * 2;
    const fraction = step / ASCII_RIBBON_SEGMENTS;
    surface.set([-1, fraction, 1, fraction], step * 4);
    if (step < ASCII_RIBBON_SEGMENTS) {
      indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    }
  }
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(vertices * 3), 3),
  );
  geometry.setAttribute('aRibbon', new BufferAttribute(surface, 2));
  geometry.setIndex(indices);
  geometry.instanceCount = 0;
  return geometry;
}

function makeRibbonRoots(count: number, aspect: number, withWhale: boolean) {
  const roots = new Float32Array(count * 4);
  let state = 6127;
  const next = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const seaCount = withWhale ? Math.ceil(count * 0.67) : count;
  const columns = Math.max(1, Math.ceil(Math.sqrt(seaCount * aspect * 2.4)));
  const rows = Math.ceil(seaCount / columns);
  for (let i = 0; i < seaCount; i += 1) {
    roots.set(
      [
        ((i % columns) + next()) / columns,
        (Math.floor(i / columns) + next()) / rows,
        0,
        next(),
      ],
      i * 4,
    );
  }
  for (let i = seaCount; i < count; i += 1) {
    const part = next();
    const id = part < 0.8 ? 1 : 2 + Math.floor(((part - 0.8) / 0.2) * 4);
    roots.set([next(), next() * 2 - 1, id, next()], i * 4);
  }
  return new InstancedBufferAttribute(roots, 4);
}

function rasterizeLineArt(source: {
  glyphs: readonly string[];
  parts: readonly string[];
}) {
  const columns = Math.max(...source.glyphs.map((row) => row.length));
  const rows = source.glyphs.length;
  const glyphWidth = 8;
  const glyphHeight = 12;
  const width = columns * glyphWidth;
  const height = rows * glyphHeight;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('ASCII line art atlas requires Canvas 2D');
  context.font = '10px "Cascadia Mono", Consolas, monospace';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = 'white';
  source.glyphs.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] !== ' ') {
        context.fillText(
          row[x],
          (x + 0.5) * glyphWidth,
          (y + 0.5) * glyphHeight,
        );
      }
    }
  });
  const image = context.getImageData(0, 0, width, height).data;
  const pixels = new Uint8Array(image.length);
  for (let y = 0; y < height; y += 1) {
    const parts = source.parts[Math.floor(y / glyphHeight)];
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      pixels[i] = image[i + 3];
      pixels[i + 1] = parts?.charCodeAt(Math.floor(x / glyphWidth)) || 0;
    }
  }
  const texture = new DataTexture(pixels, width, height);
  texture.needsUpdate = true;
  return { texture, columns, rows };
}

function updatePaletteColor(color: Color, source: RgbColor) {
  color.setRGB(source.r / 255, source.g / 255, source.b / 255, SRGBColorSpace);
}

export function measureAsciiField(
  width: number,
  height: number,
  maxTexture: number,
  reduced: boolean,
) {
  const budget = reduced ? 750_000 : 1_500_000;
  const scale = Math.min(
    1,
    Math.sqrt(budget / width / height),
    maxTexture / Math.max(width, height),
  );
  const cols = Math.max(
    1,
    Math.floor((width * scale) / ASCII_FIELD_CELL_WIDTH),
  );
  const rows = Math.max(
    1,
    Math.floor((height * scale) / ASCII_FIELD_CELL_HEIGHT),
  );
  return {
    budget,
    cols,
    rows,
    width: cols * ASCII_FIELD_CELL_WIDTH,
    height: rows * ASCII_FIELD_CELL_HEIGHT,
  };
}

export function createGpuAsciiWorld(
  canvas: HTMLCanvasElement,
  preset: AsciiScenePreset,
) {
  const context = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
  });
  if (!context?.getExtension('EXT_color_buffer_float')) {
    throw new Error(
      'ASCII scene requires WebGL 2 floating-point render targets',
    );
  }
  const renderer = new WebGLRenderer({ canvas, context, alpha: false });
  renderer.setClearColor(0, 0);
  renderer.outputColorSpace = SRGBColorSpace;
  let shaderError = false;
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    shaderError = true;
    console.error(
      'Agent ASCII shader failed',
      gl.getProgramInfoLog(program),
      gl.getShaderInfoLog(vertex),
      gl.getShaderInfoLog(fragment),
    );
  };
  const textureLimit = renderer.capabilities.maxTextureSize;
  const quad = new PlaneGeometry(2, 2);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const colorTarget = new WebGLRenderTarget(1, 1, targetOptions);
  const directionTarget = new WebGLRenderTarget(1, 1, targetOptions);
  const cellsTarget = new WebGLRenderTarget(1, 1, {
    ...targetOptions,
    depthBuffer: false,
  });
  const masks = buildAsciiStrokeAtlas();
  const atlas = new DataTexture(
    masks.data,
    masks.width,
    ASCII_CELL_HEIGHT,
    RedFormat,
  );
  atlas.needsUpdate = true;
  const largeBook = rasterizeLineArt(ASCII_WORLD_LINE_ART.book);
  const compactBook = rasterizeLineArt(ASCII_WORLD_LINE_ART.compactBook);
  const lighthouse = new DataTexture(
    paintLighthouseMasks(),
    LIGHTHOUSE_ART.width,
    LIGHTHOUSE_ART.height,
  );
  lighthouse.minFilter = LinearFilter;
  lighthouse.magFilter = LinearFilter;
  lighthouse.needsUpdate = true;
  const boat = rasterizeLineArt(ASCII_WORLD_LINE_ART.boat);
  const fishermanCanvas = document.createElement('canvas');
  const fisherman = new CanvasTexture(fishermanCanvas);
  fisherman.flipY = false;
  fisherman.colorSpace = SRGBColorSpace;

  const uniforms = {
    uAngle: { value: 0 },
    uAspect: { value: 1 },
    uHorizon: { value: 0 },
    uSun: { value: new Vector3() },
    uLantern: { value: new Vector3() },
    uBeam: { value: new Vector4() },
    uSpray: { value: new Vector3() },
    uPointer: { value: new Vector4() },
    uRipples: { value: Array.from({ length: 4 }, () => new Vector4()) },
    uFieldSize: { value: new Vector2() },
    uCssSize: { value: new Vector2() },
    uGrid: { value: new Vector2() },
    uSpine: {
      value: Array.from(
        { length: ASCII_WHALE_POSE_POINTS },
        () => new Vector4(),
      ),
    },
    uFins: { value: Array.from({ length: 12 }, () => new Vector2()) },
    uEye: { value: new Vector2() },
    uWhaleScale: { value: 1 },
    uPixel: { value: 0 },
    uInk: { value: new Color() },
    uBackground: { value: new Color() },
    uSunCore: { value: new Color() },
    uSunCoral: { value: new Color() },
    uDusk: { value: new Color() },
    uHorizonRose: { value: new Color() },
    uWhale: { value: new Color() },
    uBelly: { value: new Color() },
    uDeep: { value: new Color() },
    uFoam: { value: new Color() },
    uBeacon: { value: new Color() },
    uAccent: { value: new Color() },
    uDark: { value: 0 },
    uColor: { value: colorTarget.texture },
    uDirection: { value: directionTarget.texture },
    uCells: { value: cellsTarget.texture },
    uAtlas: { value: atlas },
    uCoverage: { value: masks.coverage },
    uBook: { value: largeBook.texture },
    uBookRect: { value: new Vector4() },
    uLighthouse: { value: lighthouse },
    uLighthouseRect: { value: new Vector4() },
    uLighthouseWaterline: { value: 0 },
    uBoat: { value: boat.texture },
    uFisherman: { value: fisherman },
    uBoatRect: { value: new Vector4() },
    uFishermanRect: { value: new Vector4() },
    uBoatRotation: { value: new Vector2() },
    uBobber: { value: new Vector2() },
  };
  const material = (
    vertexShader: string,
    fragmentShader: string,
    depth: boolean,
  ) =>
    new ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader,
      blending: NoBlending,
      side: DoubleSide,
      depthTest: depth,
      depthWrite: depth,
      toneMapped: false,
    });

  const skyMaterial = material(ASCII_QUAD_VERTEX, ASCII_SKY_FRAGMENT, false);
  const ribbonColor = material(ASCII_RIBBON_VERTEX, ASCII_RIBBON_COLOR, true);
  const ribbonDirection = material(
    ASCII_RIBBON_VERTEX,
    ASCII_RIBBON_DIRECTION,
    true,
  );
  const reduce = material(ASCII_QUAD_VERTEX, ASCII_REDUCE_FRAGMENT, false);
  const output = material(ASCII_QUAD_VERTEX, ASCII_OUTPUT_FRAGMENT, false);
  const geometry = makeRibbonGeometry();
  const ribbons = new Mesh(geometry, ribbonColor);
  ribbons.frustumCulled = false;
  ribbons.renderOrder = 1;
  const sky = new Mesh(quad, skyMaterial);
  sky.frustumCulled = false;
  const field = new Scene();
  field.add(sky, ribbons);
  const fullscreen = new Scene();
  const pass = new Mesh(quad, reduce);
  pass.frustumCulled = false;
  fullscreen.add(pass);

  let cssHeight = 1;
  let cssWidth = 1;
  let lastPalette: AsciiWorldPalette | null = null;
  let viewportChanged = false;

  function resize(
    width: number,
    height: number,
    dpr: number,
    reduced: boolean,
  ) {
    cssWidth = width;
    cssHeight = height;
    const ratio = Math.min(dpr, 1.5, textureLimit / Math.max(width, height));
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    const size = measureAsciiField(
      canvas.width,
      canvas.height,
      textureLimit,
      reduced,
    );
    colorTarget.setSize(size.width, size.height);
    directionTarget.setSize(size.width, size.height);
    cellsTarget.setSize(size.cols, size.rows);
    uniforms.uFieldSize.value.set(size.width, size.height);
    uniforms.uCssSize.value.set(width, height);
    uniforms.uGrid.value.set(size.cols, size.rows);
    uniforms.uPixel.value = 1 / size.height;
    const count = Math.min(
      Math.floor(size.budget / 17),
      Math.ceil((size.width * size.height) / 17),
    );
    geometry.dispose();
    geometry.setAttribute(
      'aRoot',
      makeRibbonRoots(count, width / height, preset === 'sunset-whale'),
    );
    geometry.instanceCount = count;
    viewportChanged = true;
  }

  function setWhale(pose: WhalePose | null) {
    if (!pose) return;
    pose.spine.forEach((point, i) => {
      uniforms.uSpine.value[i].set(point.x, point.y, point.r, 0);
    });
    const dorsalMid = uniforms.uFins.value[4];
    const points = [
      pose.pecBase,
      pose.pecMid,
      pose.pecTip,
      pose.dorsalBase,
      null,
      pose.dorsalTip,
      pose.flukeCenter,
      pose.flukeLeftMid,
      pose.flukeLeftTip,
      pose.flukeCenter,
      pose.flukeRightMid,
      pose.flukeRightTip,
    ];
    points.forEach((point, i) => {
      if (point) uniforms.uFins.value[i].set(point.x, point.y);
    });
    dorsalMid.copy(uniforms.uFins.value[3]).lerp(uniforms.uFins.value[5], 0.55);
    uniforms.uEye.value.set(pose.eye.x, pose.eye.y);
    uniforms.uWhaleScale.value = pose.scale;
    uniforms.uSpray.value.set(
      pose.flukeCenter.x,
      pose.flukeCenter.y + 0.052,
      pose.breachIntensity,
    );
  }

  function placeArt(
    aspect: number,
    bookX: number,
    bookY: number,
    light: LighthousePose,
    boatPose: FishermanBoatPose,
  ) {
    const pitch = Math.max(0.76, Math.min(1, cssWidth / 680));
    const width = (6.1 * pitch) / cssHeight;
    const height = (7.9 * pitch) / cssHeight;
    const book =
      cssWidth / (pitch * 6.1) >= 96 && cssHeight / (pitch * 7.9) >= 40
        ? largeBook
        : compactBook;
    const bookW = Math.min(aspect * 0.92, width * book.columns);
    const bookH = (height * book.rows * bookW) / (width * book.columns);
    uniforms.uBook.value = book.texture;
    uniforms.uBookRect.value.set(
      Math.max(0, Math.min(aspect - bookW, bookX - bookW / 2)),
      Math.max(0, bookY - bookH / 2),
      bookW,
      bookH,
    );
    const tower = positionLighthouseArt(light, aspect);
    uniforms.uLighthouseRect.value.set(
      tower.x,
      tower.y,
      tower.width,
      tower.height,
    );
    uniforms.uLighthouseWaterline.value = light.islandBaseY;
    const boatW = Math.min(aspect * 0.94, boat.columns * width);
    const boatH = (height * boat.rows * boatW) / (width * boat.columns);
    uniforms.uBoatRect.value.set(
      Math.max(
        0,
        Math.min(
          aspect - boatW,
          boatPose.x -
            (boatW * (ASCII_WORLD_LINE_ART.boat.anchorCol + 0.5)) /
              boat.columns,
        ),
      ),
      boatPose.waterY -
        (boatH * (ASCII_WORLD_LINE_ART.boat.anchorRow + 0.5)) / boat.rows,
      boatW,
      boatH,
    );
    uniforms.uBoatRotation.value.set(boatPose.rockCos, boatPose.rockSin);
    const figure = FISHERMAN_FIGURE_BOX;
    const boatRect = uniforms.uBoatRect.value;
    const cellX = boatW / boat.columns;
    const cellY = boatH / boat.rows;
    uniforms.uFishermanRect.value.set(
      boatRect.x + figure.col * cellX,
      boatRect.y + figure.row * cellY,
      figure.cols * cellX,
      figure.rows * cellY,
    );
    uniforms.uBobber.value.set(boatPose.bobberX, boatPose.bobberY);
  }

  function setTarget(target: WebGLRenderTarget | null) {
    renderer.setRenderTarget(target);
    if (
      target &&
      viewportChanged &&
      context!.checkFramebufferStatus(context!.FRAMEBUFFER) !==
        context!.FRAMEBUFFER_COMPLETE
    ) {
      throw new Error('Agent ASCII framebuffer is incomplete');
    }
  }

  function render(
    time: number,
    palette: AsciiWorldPalette,
    pointer: AsciiWorldPointer,
    ripples: readonly AsciiWorldRipple[],
  ) {
    const frame = buildSceneFrameContext(
      time,
      cssWidth / cssHeight,
      preset,
      palette,
      true,
    );
    const { aspect, lighthouse: light } = frame;
    uniforms.uAngle.value =
      (frame.time / ASCII_WORLD_LOOP_SECONDS) * (2 * Math.PI);
    uniforms.uAspect.value = aspect;
    uniforms.uHorizon.value = frame.horizonY;
    uniforms.uSun.value.set(frame.sunX, frame.sunY, frame.sunR);
    uniforms.uLantern.value.set(light.lanternX, light.lanternY, light.pulse);
    uniforms.uBeam.value.set(
      light.beamAngle,
      light.beamRange,
      light.beamHalfAngleBase + light.beamSpread * 0.6,
      0,
    );
    uniforms.uPointer.value.set(
      pointer.x * aspect,
      pointer.y,
      pointer.strength,
      130 / cssHeight,
    );
    uniforms.uRipples.value.forEach((value, i) => {
      const ripple = ripples[i];
      if (ripple)
        value.set(
          ripple.x * aspect,
          ripple.y,
          (ripple.age * 280) / cssHeight,
          Math.max(0, 1 - ripple.age / 2) * 0.46,
        );
      else value.set(0, 0, 0, 0);
    });
    if (palette !== lastPalette) {
      lastPalette = palette;
      paintFisherman(fishermanCanvas, palette);
      fisherman.needsUpdate = true;
      uniforms.uDark.value = Number(palette.isDark);
      updatePaletteColor(uniforms.uBackground.value, palette.background);
      updatePaletteColor(uniforms.uInk.value, palette.ink);
      updatePaletteColor(uniforms.uSunCore.value, palette.sunCore);
      updatePaletteColor(uniforms.uSunCoral.value, palette.sunCoral);
      updatePaletteColor(uniforms.uDusk.value, palette.duskViolet);
      updatePaletteColor(uniforms.uHorizonRose.value, palette.duskRose);
      updatePaletteColor(uniforms.uWhale.value, palette.whaleBody);
      updatePaletteColor(uniforms.uBelly.value, palette.whaleBelly);
      updatePaletteColor(uniforms.uDeep.value, palette.oceanDeep);
      updatePaletteColor(uniforms.uFoam.value, palette.oceanFoam);
      updatePaletteColor(uniforms.uBeacon.value, palette.beamGlow);
      updatePaletteColor(uniforms.uAccent.value, palette.accent);
    }
    setWhale(frame.whale);
    placeArt(aspect, frame.bookCenterX, frame.bookCenterY, light, frame.boat);
    sky.visible = true;
    ribbons.material = ribbonColor;
    setTarget(colorTarget);
    renderer.render(field, camera);
    sky.visible = false;
    ribbons.material = ribbonDirection;
    setTarget(directionTarget);
    renderer.render(field, camera);
    pass.material = reduce;
    setTarget(cellsTarget);
    renderer.render(fullscreen, camera);
    pass.material = output;
    setTarget(null);
    renderer.render(fullscreen, camera);
    if (shaderError)
      throw new Error('Agent ASCII shader initialization failed');
    viewportChanged = false;
  }

  return {
    resize,
    render,
    dispose() {
      renderer.setRenderTarget(null);
      [colorTarget, directionTarget, cellsTarget].forEach((target) =>
        target.dispose(),
      );
      [skyMaterial, ribbonColor, ribbonDirection, reduce, output].forEach(
        (item) => item.dispose(),
      );
      [
        atlas,
        largeBook.texture,
        compactBook.texture,
        lighthouse,
        boat.texture,
        fisherman,
      ].forEach((texture) => texture.dispose());
      geometry.dispose();
      quad.dispose();
      renderer.dispose();
    },
  };
}

export type GpuAsciiWorld = ReturnType<typeof createGpuAsciiWorld>;
