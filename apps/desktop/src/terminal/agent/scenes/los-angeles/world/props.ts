import { Mesh, ShaderMaterial, Vector3, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { read, release } from '../../core/resource-manager';
import type { Environment } from '../weather/state';
import { common, vertex } from '../shaders/common';
import { base } from './streaming';
import type { City } from './layout';
export const paint: Record<string, number[]> = {
  Ivory: [0.82, 0.855, 0.86],
  Teal: [0.038, 0.43, 0.49],
  Fender: [0.065, 0.08, 0.097],
  Canopy: [0.09, 0.165, 0.23],
  Timber: [0.56, 0.348, 0.21],
  Hull: [0.1, 0.16, 0.22],
  Safety: [0.93, 0.36, 0.084],
  Port: [1, 0.05, 0.017],
  Starboard: [0.065, 1, 0.74],
  Chrome: [0.56, 0.62, 0.67],
  Cabin: [1, 0.77, 0.425],
  Silver: [0.8, 0.92, 1],
};
export async function prop(
  city: City,
  id: string,
  level: number,
  signal: AbortSignal,
) {
  const raw = await read(base + city.props[id][level], signal);
  signal.throwIfAborted();
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(raw, base);
  if (signal.aborted) {
    release(scene);
    signal.throwIfAborted();
  }
  scene.updateMatrixWorld(true);
  return scene;
}
export function finish(obj: Object3D, env: Environment) {
  obj.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const name = node.material.name;
    node.material.dispose();
    const tint = paint[name] ?? paint.Ivory;
    node.material = new ShaderMaterial({
      uniforms: {
        ...env,
        paint: { value: new Vector3(...tint) },
        glass: { value: name === 'Canopy' ? 1 : 0 },
        glow: {
          value: ['Cabin', 'Silver', 'Port', 'Starboard'].includes(name)
            ? 1
            : 0,
        },
      },
      vertexShader: vertex,
      fragmentShader:
        common +
        `
 uniform vec3 paint;uniform float glass,glow;varying vec3 P,N;
 void main(){
 vec3 n=normalize(N),v=normalize(cameraPosition-P);
 float rim=pow(1.-abs(dot(v,n)),3.);
 float sky=.54+.38*n.y+.19*n.x+.11*n.z;
 float gleam=pow(max(0.,dot(reflect(-v,n),normalize(vec3(.38,.67,-.54)))),20.);
 vec3 c=paint*sky*(.37+.51*climate.w)+rim*vec3(.15,.19,.21)+gleam*.24;
 c+=glass*vec3(.08,.18,.22)*(.4+rim);
 c+=vec3(.055,.036,.019)*max(0.,-n.z);
 c=mix(c,paint*(1.+.4*sin(clock*2.+P.y)*step(.95,paint.r)),glow);
 gl_FragColor=vec4(air(c,P),1.);
 }`,
    });
  });
}
