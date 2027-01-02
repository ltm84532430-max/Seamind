import {
  CanvasTexture,
  DoubleSide,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  WebGLRenderer,
  BufferAttribute,
} from 'three';
import { papers, shapeLeaf, type DeskPaper } from './desk-motion';
import { sampleBookTrim } from './desk-trim';
import type { DeskPrint } from './desk-snapshots';
import type { DeskDirection } from './desk-page-turn';

const columns = 56;
const rows = 32;
const baseStride = 2 * columns + 1;

// The DOM keeps the same running head, paper fibre, gutter and lamp light
// throughout the turn. The GPU adds only shadows and reflections from lift.
// The flat pages and the moving leaf share two sRGB spreads. Keep colours
// in display space so the endpoint is identical to the native text layer.
const baseVertex = `
  attribute vec3 edge;
  varying vec3 shadow;
  varying vec2 vUv;
  void main() {
    shadow = edge;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`;
const common = `
  uniform sampler2D beforeTurn, afterTurn;
  uniform float side, spread, lift, light;
  uniform bool simpleShadow;
  varying vec2 vUv;
  varying vec3 shadow;
  vec3 illuminate(vec3 paper, float x, float z) {
    if (simpleShadow) {
      float gap = min(x * side - shadow.x, shadow.y - x * side);
      return paper * (1. - lift * .18 * clamp(.5 + gap * 12., 0., 1.) * (1. - smoothstep(0.,.08,z)));
    }
    float blur = .006 + .087 * shadow.z;
    float area = smoothstep(shadow.x-blur,shadow.x+blur,x*side)
      * (1.-smoothstep(shadow.y-blur,shadow.y+blur,x*side));
    float contact = 1.-smoothstep(0.,max(.001,shadow.z*.85),z);
    return paper * (1.-lift * contact * area * (.26 - light * .04));
  }
`;
const baseFragment =
  common +
  `
  void main() {
    float x = 2. * vUv.x - 1.;
    vec3 ink = x * side < 0. && spread > .5 ? texture2D(beforeTurn,vUv).rgb : texture2D(afterTurn,vUv).rgb;
    gl_FragColor = vec4(illuminate(ink,x,0.),1.);
  }`;
const sheetVertex = `
  attribute vec3 edge;
  varying vec3 shadow;
  varying vec2 vUv;
  varying vec3 pos;
  varying vec3 surfaceNormal;
  void main() {
    shadow = edge;
    vUv = uv;
    pos = position;
    surfaceNormal = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }`;
const sheetFragment =
  common +
  `
  uniform float gloss, transmission;
  varying vec3 pos;
  varying vec3 surfaceNormal;
  void main() {
    bool front = gl_FrontFacing == (side > 0.);
    float u = vUv.x;
    float width = mix(1., .5, spread);
    float spine = .5 - side * .5 * (1.-spread);
    vec3 recto = texture2D(beforeTurn, vec2(spine + side * width * u, vUv.y)).rgb;
    vec3 verso = texture2D(afterTurn, vec2(.5 - side * .5 * u, vUv.y)).rgb;
    if (spread < .5) verso = mix(texture2D(beforeTurn, vec2(.01,.98)).rgb, recto, transmission);
    vec3 paper = front ? recto : verso;
    vec3 through = front ? verso : recto;
    vec3 n = normalize(surfaceNormal) * (gl_FrontFacing ? 1. : -1.);
    vec3 lamp = normalize(vec3(-.68, .46, 1.));
    float diffuse = dot(n,lamp) - lamp.z;
    float sheen = pow(max(0.,dot(n,normalize(lamp+vec3(0.,0.,1.)))),14.);
    float edge = 1.-smoothstep(0.,max(fwidth(u)*1.4,.002),1.-u);
    paper = mix(paper,through,spread * lift * transmission);
    paper *= 1. + lift * (.245 * diffuse - .075 * (1.-n.z));
    paper += lift * (gloss * sheen + .15 * edge) * (.58 + .42 * light);
    gl_FragColor = vec4(illuminate(paper,pos.x,pos.z),1.);
  }`;

export class DeskSheet {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 8);
  private leaf = new PlaneGeometry(1, 1, columns, rows);
  private base = new PlaneGeometry(2, 2, 2 * columns, rows);
  private shadow = new BufferAttribute(
    new Float32Array((rows + 1) * baseStride * 3),
    3,
  );
  private contact = new BufferAttribute(
    new Float32Array((rows + 1) * (columns + 1) * 3),
    3,
  );
  private uniforms = {
    beforeTurn: { value: new CanvasTexture<HTMLCanvasElement | null>(null) },
    afterTurn: { value: new CanvasTexture<HTMLCanvasElement | null>(null) },
    simpleShadow: { value: false },
    spread: { value: 1 },
    side: { value: 1 },
    lift: { value: 0 },
    transmission: { value: 0 },
    gloss: { value: 0 },
    light: { value: 1 },
  };
  private baseMaterial = new ShaderMaterial({
    uniforms: this.uniforms,
    vertexShader: baseVertex,
    fragmentShader: baseFragment,
    depthWrite: false,
  });
  private leafMaterial = new ShaderMaterial({
    uniforms: this.uniforms,
    vertexShader: sheetVertex,
    fragmentShader: sheetFragment,
    side: DoubleSide,
  });
  private aspect = 1;
  private bend = 1;
  private broken = false;
  // Remember uploads without retaining canvases evicted from the CPU cache.
  private uploads = new WeakMap<
    CanvasTexture<HTMLCanvasElement | null>,
    WeakRef<HTMLCanvasElement>
  >();
  constructor(private stage: HTMLElement) {
    this.renderer = new WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: 'low-power',
    });
    const canvas = this.renderer.domElement;
    canvas.className = 'folio-turn-sheet';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.addEventListener('webglcontextlost', this.fail);
    this.renderer.debug.onShaderError = this.fail;
    this.camera.position.z = 4;
    this.base.setAttribute('edge', this.shadow);
    this.leaf.setAttribute('edge', this.contact);
    const base = new Mesh(this.base, this.baseMaterial);
    const leaf = new Mesh(this.leaf, this.leafMaterial);
    leaf.frustumCulled = false;
    leaf.renderOrder = 1;
    this.scene.add(base, leaf);
  }
  private fail = () => {
    this.broken = true;
    this.hide();
  };
  begin(
    print: DeskPrint,
    direction: DeskDirection,
    spread: boolean,
    paper: DeskPaper,
  ) {
    const { current, target } = print;
    const { width, height } = current;
    const u = this.uniforms;
    if (this.broken) return false;
    const canvas = this.renderer.domElement;
    u.simpleShadow.value = false;
    // Let the lifted edge clear the standing book. The transparent guard
    // bands do not change the pixel scale of the text on the resting pages.
    const pad = Math.ceil(height * 0.06);
    // A single leaf can cross the outer binding before it folds behind it.
    const margin = spread ? 0 : Math.ceil(width * 0.12);
    if (
      canvas.width !== width + 2 * margin ||
      canvas.height !== height + 2 * pad
    ) {
      u.beforeTurn.value.dispose();
      u.afterTurn.value.dispose();
      this.uploads = new WeakMap();
      this.renderer.setSize(width + 2 * margin, height + 2 * pad, false);
    }
    canvas.style.left = `${(-100 * margin) / width}%`;
    canvas.style.width = `${100 + (200 * margin) / width}%`;
    canvas.style.top = `${(-100 * pad) / height}%`;
    canvas.style.height = `${100 + (200 * pad) / height}%`;
    this.aspect = height / width;
    this.camera.right = (width + 2 * margin) / width;
    this.camera.left = -this.camera.right;
    this.camera.top = (height + 2 * pad) / width;
    this.camera.bottom = -this.camera.top;
    this.camera.updateProjectionMatrix();
    u.side.value = direction === 'next' ? 1 : -1;
    u.spread.value = Number(spread);
    u.light.value =
      this.stage.parentElement?.dataset.folioLighting === 'night' ? 0.28 : 1;
    this.bend = papers[paper].bend;
    u.gloss.value = papers[paper].gloss;
    u.transmission.value = papers[paper].transmission;
    // When turning again the previous verso is usually the next recto.
    if (this.uploads.get(u.afterTurn.value)?.deref() === current) {
      [u.beforeTurn.value, u.afterTurn.value] = [
        u.afterTurn.value,
        u.beforeTurn.value,
      ];
    }
    const upload = (
      texture: CanvasTexture<HTMLCanvasElement | null>,
      image: HTMLCanvasElement,
    ) => {
      texture.image = image;
      if (this.uploads.get(texture)?.deref() === image) return;
      this.uploads.set(texture, new WeakRef(image));
      texture.minFilter = LinearFilter;
      texture.generateMipmaps = false;
      texture.needsUpdate = true;
    };
    upload(u.beforeTurn.value, current);
    upload(u.afterTurn.value, target);
    const binding = this.stage.parentElement?.querySelector<HTMLElement>(
      ':scope > .epub-folio-desk-overlay',
    );
    const trim = sampleBookTrim(
      columns,
      Number(binding?.dataset.fraction ?? 0.5),
      spread,
    );
    const position = this.base.getAttribute('position');
    const uv = this.base.getAttribute('uv');
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i < baseStride; i++) {
        const k = j * baseStride + i;
        const v = trim.head[i] + ((trim.foot[i] - trim.head[i]) * j) / rows;
        position.setY(k, (2 * v - 1) * this.aspect);
        uv.setY(k, v);
      }
    }
    position.needsUpdate = uv.needsUpdate = true;
    this.draw(0, 0);
    if (this.broken) return false;
    this.stage.append(canvas);
    return true;
  }
  get canvas() {
    return this.renderer.domElement;
  }
  draw(progress: number, grip: number, simpleShadow = false, grabY = 1) {
    if (this.broken) return;
    this.uniforms.simpleShadow.value = simpleShadow;
    const u = this.uniforms;
    const side = u.side.value;
    const position = this.leaf.getAttribute('position');
    const xyz = position.array as Float32Array;
    shapeLeaf(
      xyz,
      columns,
      rows,
      this.aspect,
      side,
      !!u.spread.value,
      progress,
      this.bend,
      grip,
      grabY,
    );
    // Morph the trim in paper space. A mask fixed in screen space would
    // slice off the crown of the curl as soon as it rises above the stack.
    const uv = this.leaf.getAttribute('uv');
    const baseUv = this.base.getAttribute('uv');
    const blend = progress * progress * (3 - 2 * progress);
    const rise = this.aspect * (u.spread.value ? 0.065 : 0.0325);
    u.lift.value = Math.sin(progress * Math.PI);
    for (let j = 0; j <= rows; j++) {
      const centre = j * baseStride + columns;
      let lo = 1,
        hi = -1,
        height = 0;
      for (let i = 0; i <= columns; i++) {
        const k = j * (columns + 1) + i;
        const idx = k * 3;
        const from = baseUv.getY(centre + side * i);
        const to = baseUv.getY(centre - side * i);
        const v = from + (to - from) * blend;
        uv.setY(k, v);
        const z = xyz[idx + 2];
        const t = i / columns;
        xyz[idx + 1] +=
          2 * this.aspect * (v - (1 - j / rows)) +
          rise * z * (1 + 2 * t * (1 - t));
        let x = side * xyz[idx];
        if (!u.spread.value && x < -1) {
          // Foreshorten the back as it wraps around the single-page spine.
          // The visible overhang falls to zero as the leaf settles.
          const over = -1 - x;
          const reach = z * 0.4;
          x = -1 - (over * reach) / (over + reach);
          xyz[idx] = side * x;
        }
        if (z < 0.0001) continue;
        const cast = x + side * z * 0.36;
        lo = Math.min(lo, x, cast);
        hi = Math.max(hi, x, cast);
        height = Math.max(height, z);
      }
      for (let i = 0; i < baseStride; i++) {
        this.shadow.setXYZ(j * baseStride + i, lo, hi, height);
      }
      for (let i = 0; i <= columns; i++) {
        this.contact.setXYZ(j * (columns + 1) + i, lo, hi, height);
      }
    }
    position.needsUpdate = uv.needsUpdate = true;
    this.leaf.computeVertexNormals();
    this.contact.needsUpdate = true;
    this.shadow.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  }
  hide() {
    this.canvas.remove();
    this.uniforms.beforeTurn.value.image = null;
    this.uniforms.afterTurn.value.image = null;
  }
  dispose() {
    this.hide();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.fail);
    this.uniforms.beforeTurn.value.dispose();
    this.uniforms.afterTurn.value.dispose();
    this.leaf.dispose();
    this.base.dispose();
    this.baseMaterial.dispose();
    this.leafMaterial.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
