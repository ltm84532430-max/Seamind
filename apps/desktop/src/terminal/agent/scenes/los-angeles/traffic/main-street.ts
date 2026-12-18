import {
  AdditiveBlending,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Points,
  ShaderMaterial,
  Vector3,
} from 'three';
import { release } from '../../core/resource-manager';
import type { Environment } from '../weather/state';
import type { City } from '../world/layout';
import { paint, prop } from '../world/props';
import { common } from '../shaders/common';
import { lengths, MainStreet, phase } from './queue';

// Bake quantization transforms and per-part colours once, one draw call per vehicle class.
async function batch(
  city: City,
  id: string,
  count: number,
  env: Environment,
  signal: AbortSignal,
) {
  const model = await prop(city, id, 1, signal);
  const xyz: number[] = [],
    colors: number[] = [];
  const v = new Vector3();
  model.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    const { geometry, material } = child;
    const p = geometry.attributes.position;
    const tint = paint[material.name] ?? paint.Ivory;
    for (let j = 0; j < (geometry.index?.count ?? p.count); j++) {
      v.fromBufferAttribute(p, geometry.index?.getX(j) ?? j).applyMatrix4(
        child.matrixWorld,
      );
      xyz.push(v.x, v.y, v.z);
      colors.push(...tint);
    }
  });
  release(model);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(xyz, 3));
  geo.setAttribute('tint', new Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new InstancedMesh(
    geo,
    new ShaderMaterial({
      uniforms: { ...env },
      vertexShader:
        common +
        `
 attribute vec3 tint; varying vec3 coat;
 void main(){
 vec3 p=(instanceMatrix*vec4(position,1.)).xyz;
 vec3 n=mat3(instanceMatrix)*normal;
 float sky=.38+.34*n.y+.14*n.x;
 coat=air(tint*sky*climate.w+vec3(.028,.036,.046),p);
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
 }`,
      fragmentShader: `varying vec3 coat;void main(){gl_FragColor=vec4(coat,1.);}`,
    }),
    count,
  );
  mesh.frustumCulled = false;
  return mesh;
}
export async function mainStreet(
  city: City,
  env: Environment,
  signal: AbortSignal,
) {
  const sim = new MainStreet(city.world);
  const vehicles = sim.lanes.flatMap((l) => l.cars);
  const count = vehicles.length * 4 + sim.signals.length * 2;
  const ground = city.world.ground;
  const root = new Group();
  const models = new Map<string, InstancedMesh>();
  try {
    for (const kind of [...Object.keys(lengths), 'signal']) {
      const n =
        kind === 'signal'
          ? sim.signals.length * 2
          : vehicles.filter((c) => c.kind === kind).length;
      const model = await batch(city, kind, n, env, signal);
      root.add(model);
      models.set(kind, model);
    }
  } catch (error) {
    release(root);
    throw error;
  }
  const geo = new BufferGeometry();
  const pos = new Float32BufferAttribute(new Float32Array(count * 3), 3);
  const tint = new Float32BufferAttribute(new Float32Array(count * 3), 3);
  geo.setAttribute('position', pos);
  geo.setAttribute('tint', tint);
  const light = new Points(
    geo,
    new ShaderMaterial({
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      uniforms: { ...env },
      vertexShader:
        common +
        `
   attribute vec3 tint;varying vec3 glow;
   void main(){
     vec4 v=viewMatrix*vec4(position,1.);
     gl_Position=projectionMatrix*v;
     float radius=clamp(pixelScale*projectionMatrix[1][1]/max(1.,-v.z),1.,9.);
     gl_PointSize=(4.+1.75*radius)*(1.+.29*climate.y+.16*climate.x);
     glow=tint*(1.-haze(position)*.85);
   }`,
      fragmentShader: `varying vec3 glow;void main(){
     vec2 r=gl_PointCoord-.5;
     gl_FragColor=vec4(glow*(exp(-16.*dot(r,r))*.31+exp(-135.*dot(r,r))),1.);
   }`,
    }),
  );
  light.frustumCulled = false;
  root.add(light);
  const matrix = new Matrix4();
  function place(id: string, x: number, z: number, dir: number) {
    const mesh = models.get(id)!;
    matrix.makeRotationY(dir === 1 ? Math.PI : 0).setPosition(x, ground, z);
    mesh.setMatrixAt(mesh.count++, matrix);
  }
  function update(dt: number) {
    sim.advance(dt, env.climate.value.z);
    for (const model of models.values()) model.count = 0;
    let j = 0;
    for (const lane of sim.lanes) {
      const d = lane.direction;
      for (const car of lane.cars) {
        const front = sim.z(lane, car.front),
          length = lengths[car.kind];
        place(car.kind, lane.x, front - d * length * 0.5, d);
        for (const s of [-0.53, 0.53]) {
          pos.setXYZ(j, lane.x + s, ground + 0.8, front + 0.09 * d);
          tint.setXYZ(j++, 1, 0.94, 0.8);
          pos.setXYZ(j, lane.x + s, ground + 0.8, front - (length + 0.09) * d);
          tint.setXYZ(
            j++,
            car.brake ? 2.4 : 0.59,
            car.brake ? 0.15 : 0.036,
            0.018,
          );
        }
      }
    }
    for (const { index, z } of sim.signals)
      for (const d of [-1, 1]) {
        const x = d * 9.1,
          stop = z - 12 * d;
        place('signal', x, stop, d);
        const state = phase(sim.clock.seconds, index);
        pos.setXYZ(
          j,
          x,
          ground + (state === 'green' ? 4.87 : state === 'amber' ? 5.35 : 5.83),
          stop - 0.36 * d,
        );
        if (state === 'green') tint.setXYZ(j++, 0.05, 1.65, 0.73);
        else tint.setXYZ(j++, 1.94, state === 'red' ? 0.05 : 0.9, 0.04);
      }
    pos.needsUpdate = tint.needsUpdate = true;
    for (const model of models.values())
      model.instanceMatrix.needsUpdate = true;
  }
  update(0);
  return { root, update, sim };
}
