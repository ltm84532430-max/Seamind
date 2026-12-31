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
import type { DeskPrint } from './desk-snapshots';
import type { DeskDirection } from './desk-page-turn';

const columns = 56;
const rows = 32;

// The flat pages and the moving leaf share two sRGB spreads. Keep colours
// in display space so the endpoint is identical to the native text layer.
const baseVertex = `
  attribute vec3 edge;
  varying vec3 shadow;
  varying vec2 vUv;
  void main() {
    shadow = edge;
    vUv = uv;
    gl_Position = vec4(position.xy, 0.98, 1.);
  }`;
const common = `
  uniform sampler2D beforeTurn, afterTurn;
  uniform float side, spread, lift, light;
  varying vec2 vUv;
  varying vec3 shadow;
  // Move the gutter below the sheet so it doesn't shine through the lifted corner.
  vec3 illuminate(vec3 paper, float x, float z) {
    float d = abs(x);
    float gutter = spread * (1. - smoothstep(0.,.06,z));
    paper *= 1. - gutter * (.16 * exp(-d*34.) + .43 * exp(-d*680.));
    paper += vec3(1.,.92,.74) * gutter * .16 * exp(-abs(x-.005)*195.);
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
  void main() {
    shadow = edge;
    vUv = uv;
    pos = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }`;
const sheetFragment =
  common +
  `
  uniform float gloss, transmission;
  varying vec3 pos;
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
    vec3 n = normalize(cross(dFdx(pos), dFdy(pos)));
    vec3 lamp = normalize(vec3(-.68, .46, 1.));
    float diffuse = dot(n,lamp) - lamp.z;
    float sheen = pow(max(0.,dot(n,normalize(lamp+vec3(0.,0.,1.)))),14.);
    float edge = 1.-smoothstep(0.,max(fwidth(u)*1.4,.002),1.-u);
    float grain = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711,.00583))))-.5;
    paper = mix(paper,through,spread * lift * transmission);
    paper *= 1. + lift * (.245 * diffuse - .075 * (1.-n.z));
    paper += lift * (gloss * sheen + .15 * edge + grain * .014) * (.58 + .42 * light);
    gl_FragColor = vec4(illuminate(paper,pos.x,pos.z),1.);
  }`;

export class DeskSheet {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 8);
  private leaf = new PlaneGeometry(1, 1, columns, rows);
  private base = new PlaneGeometry(2, 2, 1, rows);
  private shadow = new BufferAttribute(new Float32Array((rows + 1) * 6), 3);
  private contact = new BufferAttribute(
    new Float32Array((rows + 1) * (columns + 1) * 3),
    3,
  );
  private uniforms = {
    beforeTurn: { value: new CanvasTexture<HTMLCanvasElement | null>(null) },
    afterTurn: { value: new CanvasTexture<HTMLCanvasElement | null>(null) },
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
  constructor(private stage: HTMLElement) {
    this.renderer = new WebGLRenderer({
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
    if (
      this.renderer.domElement.width !== width ||
      this.renderer.domElement.height !== height
    ) {
      u.beforeTurn.value.dispose();
      u.afterTurn.value.dispose();
      this.renderer.setSize(width, height, false);
    }
    this.aspect = height / width;
    this.camera.top = this.aspect;
    this.camera.bottom = -this.aspect;
    this.camera.updateProjectionMatrix();
    u.side.value = direction === 'next' ? 1 : -1;
    u.spread.value = Number(spread);
    u.light.value =
      this.stage.parentElement?.dataset.folioLighting === 'night' ? 0.28 : 1;
    this.bend = papers[paper].bend;
    u.gloss.value = papers[paper].gloss;
    u.transmission.value = papers[paper].transmission;
    const upload = (
      texture: CanvasTexture<HTMLCanvasElement | null>,
      image: HTMLCanvasElement,
    ) => {
      texture.image = image;
      texture.minFilter = LinearFilter;
      texture.generateMipmaps = false;
      texture.needsUpdate = true;
    };
    upload(u.beforeTurn.value, current);
    upload(u.afterTurn.value, target);
    this.draw(0, 0);
    if (this.broken) return false;
    this.stage.append(this.renderer.domElement);
    return true;
  }
  draw(progress: number, grip: number) {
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
    );
    position.needsUpdate = true;
    u.lift.value = Math.sin(progress * Math.PI);
    for (let j = 0; j <= rows; j++) {
      let lo = 1,
        hi = -1,
        height = 0;
      for (let i = 0; i <= columns; i++) {
        const idx = (j * (columns + 1) + i) * 3;
        if (xyz[idx + 2] < 0.0001) continue;
        const x = side * (xyz[idx] + xyz[idx + 2] * 0.36);
        lo = Math.min(lo, x);
        hi = Math.max(hi, x);
        height = Math.max(height, xyz[idx + 2]);
      }
      this.shadow.setXYZ(j * 2, lo, hi, height);
      this.shadow.setXYZ(j * 2 + 1, lo, hi, height);
      for (let i = 0; i <= columns; i++) {
        this.contact.setXYZ(j * (columns + 1) + i, lo, hi, height);
      }
    }
    this.contact.needsUpdate = true;
    this.shadow.needsUpdate = true;
    this.renderer.render(this.scene, this.camera);
  }
  hide() {
    this.renderer.domElement.remove();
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
