import {
  Matrix4,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  DoubleSide,
  Group,
  PlaneGeometry,
  MeshLambertMaterial,
  InstancedMesh,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  LinearFilter,
  Line,
  LineBasicMaterial,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  RGBAFormat,
  Scene,
  Vector3,
  type Material,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { newRandom, RIO_LANDMARKS, RioField } from './seamind-rio-3d-geometry';
import {
  createRioWeatherUniforms,
  type RioWeatherUniforms,
} from './seamind-rio-3d-shaders';

export function surfaceMap(field: RioField) {
  const { surface, width } = field;
  const data = new Uint8Array(width * width * 4);
  // RGB stores canopy coverage, exposed rock and the transition from asphalt to sand.
  const colors = [
    [0, 0, 150],
    [255, 0, 0],
    [0, 0, 61],
    [26, 255, 0],
    [0, 0, 0],
    [0, 0, 255],
    [197, 0, 0],
    [178, 0, 75],
    [0, 0, 0],
  ];
  for (let i = 0; i < width * width; i++) {
    const c = colors[surface[2 * i]];
    data[4 * i] = c[0];
    data[4 * i + 1] = c[1];
    data[4 * i + 2] = c[2];
    data[4 * i + 3] =
      surface[2 * i] === 0
        ? 127 - (surface[2 * i + 1] >> 1)
        : 128 + (surface[2 * i + 1] >> 1);
  }
  const texture = new DataTexture(data, width, width, RGBAFormat);
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function groundPatch(field: RioField, col: number, row: number, step: number) {
  const { manifest: m, width, heights: h } = field;
  const count = 128 / step;
  const w = count + 1;
  const verts = new Float32Array((w * w + 4 * w) * 3);
  const norms = new Float32Array(verts.length);
  const indices: number[] = [];
  const slope = new Vector3();
  for (let j = 0; j < w; j++)
    for (let i = 0; i < w; i++) {
      const x = 128 * col + i * step,
        z = 128 * row + j * step;
      const k = z * width + x,
        n = j * w + i;
      verts.set([m.west + x * m.step, h[k] * 0.1, m.north + z * m.step], n * 3);
      slope
        .set(
          h[x > 0 ? k - 1 : k] - h[x + 1 < width ? k + 1 : k],
          100,
          (h[k - width] ?? h[k]) - (h[k + width] ?? h[k]),
        )
        .normalize()
        .toArray(norms, n * 3);
      if (i < count && j < count)
        indices.push(n, n + w, n + 1, n + 1, n + w, n + w + 1);
    }
  // Downward edge strips keep neighbouring resolutions watertight.
  for (let edge = 0; edge < 4; edge++)
    for (let i = 0; i < w; i++) {
      const a = [i, i * w + count, w * w - i - 1, (count - i) * w][edge];
      const b = w * w + edge * w + i;
      for (let k = 0; k < 3; k++) {
        verts[b * 3 + k] = verts[a * 3 + k];
        norms[b * 3 + k] = norms[a * 3 + k];
      }
      verts[b * 3 + 1] -= Math.max(12, step * 13);
      if (i > 0) {
        const prev = a - [1, w, -1, -w][edge];
        indices.push(prev, a, b, prev, b, b - 1);
      }
    }
  const geom = new BufferGeometry();
  geom.setAttribute('position', new BufferAttribute(verts, 3));
  geom.setAttribute('normal', new BufferAttribute(norms, 3));
  geom.setIndex(indices);
  return geom;
}

export function createLandscape(
  scene: Scene,
  field: RioField,
  mat: Material,
  far: Int16Array,
) {
  const { west, north, size } = field.manifest;
  if (far.length !== 513 * 513) throw Error('Invalid Rio horizon');
  const pos = new Float32Array(far.length * 3);
  const idx: number[] = [];
  for (let j = 0; j <= 512; j++)
    for (let i = 0; i <= 512; i++) {
      const x = i * 80 - 20480,
        z = j * 80 - 25600,
        n = j * 513 + i;
      const d = Math.max(
        west - x,
        x - west - size,
        north - z,
        z - north - size,
      );
      const blend = MathUtils.smoothstep(d, 0, 400);
      const edge = field.height(x, z);
      pos.set(
        [x, MathUtils.lerp(edge, far[n] * 0.1, blend) - (d <= 0 ? 0.8 : 0), z],
        3 * n,
      );
      if (i < 512 && j < 512 && d >= -80)
        idx.push(n, n + 513, n + 1, n + 1, n + 513, n + 514);
    }
  const horizon = new BufferGeometry();
  horizon.setAttribute('position', new BufferAttribute(pos, 3));
  horizon.setIndex(idx);
  horizon.computeVertexNormals();
  scene.add(
    new Mesh(
      horizon,
      new MeshStandardMaterial({ color: 0x3b574e, roughness: 1 }),
    ),
  );
  const patches: {
    x: number;
    z: number;
    mesh: Mesh;
    level: number;
    col: number;
    row: number;
  }[] = [];
  for (let row = 0; row < 16; row++)
    for (let col = 0; col < 16; col++) {
      const x = west + col * 640 + 320,
        z = north + row * 640 + 320;
      let land = false;
      for (let j = 0; j <= 128 && !land; j += 8)
        for (let i = 0; i <= 128; i += 8) {
          if (
            field.heights[(row * 128 + j) * field.width + col * 128 + i] > 0
          ) {
            land = true;
            break;
          }
        }
      if (!land) continue;
      const mesh = new Mesh(groundPatch(field, col, row, 8), mat);
      mesh.receiveShadow = true;
      scene.add(mesh);
      patches.push({ x, z, mesh, level: 8, col, row });
    }
  return (cam: Vector3, quality: number) => {
    let active = 0;
    for (const p of patches) {
      const d = Math.hypot(cam.x - p.x, cam.z - p.z);
      const level =
        d < 920 ? 1 : d < 1750 && quality < 3 ? 2 : d < 4250 ? 4 : 8;
      if (p.level !== level) {
        p.mesh.geometry.dispose();
        p.mesh.geometry = groundPatch(field, p.col, p.row, level);
        p.level = level;
      }
      p.mesh.castShadow = d < 1250;
      if (level <= 4) active++;
    }
    return { active, total: patches.length };
  };
}

export interface District {
  name: string;
  batches: [number, number, number, number][];
}
export interface CityIndex {
  count: number;
  parts: District[];
  details: [number, number, number, number][];
}

export function cityGroup(part: District, raw: ArrayBuffer, mat: Material) {
  const group = new Group();
  let offset = 0;
  for (const [x, z, vertices, indices] of part.batches) {
    const v = new InterleavedBuffer(
      new Int16Array(raw, offset, vertices * 6),
      6,
    );
    offset += vertices * 12;
    const geom = new BufferGeometry();
    geom.setAttribute('position', new InterleavedBufferAttribute(v, 3, 0));
    geom.setAttribute('facade', new InterleavedBufferAttribute(v, 3, 3));
    geom.setIndex(
      new BufferAttribute(new Uint32Array(raw, offset, indices), 1),
    );
    offset += indices * 4;
    const mesh = new Mesh(geom, mat);
    mesh.scale.setScalar(0.1);
    mesh.position.set(x, 0, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  if (raw.byteLength !== offset) throw Error('Invalid Rio block');
  return group;
}

export function rooftopEquipment(details: CityIndex['details']) {
  const mesh = new InstancedMesh(
    new BoxGeometry(),
    new MeshStandardMaterial({ color: 0xb3aca0, roughness: 0.7 }),
    details.length * 3,
  );
  const obj = new Object3D();
  let i = 0;
  for (const [x, y, z, style] of details) {
    for (const [dx, dy, w, h, d] of [
      [0, 1.35, 4.5, 2.7, 4.2],
      [0, 2.84, 4.9, 0.28, 4.6],
      [3.6, 0.47, 1.8, 0.94, 1.9 + (style % 3)],
    ]) {
      obj.position.set(x + dx, y + dy, z);
      obj.scale.set(w, h, d);
      obj.updateMatrix();
      mesh.setMatrixAt(i++, obj.matrix);
    }
  }
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// Near crowns have a trunk and crossed branch clusters. Distant crowns are
// camera-facing impostors rendered from the same eight Blender leaf clusters.
function branchGeometry(kind: number) {
  const pieces: BufferGeometry[] = [];
  const treeHeight = kind === 7 ? 1.15 : 0.79 + 0.055 * (kind % 3);
  const trunk = new CylinderGeometry(0.016, 0.04, treeHeight, 5).toNonIndexed();
  trunk.translate(0, treeHeight * 0.42, 0);
  const uv = trunk.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.122, 0.246);
  pieces.push(trunk);
  for (let i = 0; i < 6; i++) {
    const cluster = new PlaneGeometry(
      0.93 + 0.043 * (kind % 3),
      kind === 7 ? 0.46 : 0.91,
    ).toNonIndexed();
    cluster.rotateX(-0.23 - Math.floor(i / 2) * 0.5);
    cluster.translate(0.137, treeHeight + 0.07 * Math.sin(i * 4) - 0.15, 0.086);
    cluster.rotateY(i * 2.4);
    // Light each leaf cluster as a continuous crown instead of six flat planes.
    const normals = cluster.attributes.normal;
    const position = cluster.attributes.position;
    const leaf = new Vector3();
    for (let j = 0; j < normals.count; j++) {
      leaf.set(position.getX(j), 0.9, position.getZ(j)).normalize();
      normals.setXYZ(j, leaf.x, leaf.y, leaf.z);
    }
    const texture = cluster.attributes.uv;
    const slot = (kind + i) % 8;
    for (let j = 0; j < texture.count; j++)
      texture.setXY(
        j,
        (texture.getX(j) + (slot % 4)) * 0.25,
        (texture.getY(j) + Math.floor(slot / 4)) * 0.5,
      );
    pieces.push(cluster);
  }
  const geom = mergeGeometries(pieces);
  pieces.forEach((p) => p.dispose());
  return geom;
}

export function createRainforest(
  scene: Scene,
  field: RioField,
  atlas: Texture,
  weatherUniforms: RioWeatherUniforms = createRioWeatherUniforms(),
) {
  const mat = new MeshLambertMaterial({
    map: atlas,
    alphaTest: 0.36,
    side: DoubleSide,
  });
  const distant = new MeshLambertMaterial({
    map: atlas,
    alphaTest: 0.32,
    side: DoubleSide,
  });
  distant.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
      float variant=mod(float(gl_InstanceID),8.);
      vMapUv=(vMapUv+vec2(mod(variant,4.),floor(variant/4.)))*vec2(.25,.5);
    `,
      )
      .replace(
        '#include <project_vertex>',
        `
      vec4 mvPosition=modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.);
      mvPosition.xy+=position.xy*vec2(length(instanceMatrix[0].xyz),instanceMatrix[1].y);
      gl_Position=projectionMatrix*mvPosition;`,
      );
  };
  for (const m of [mat, distant]) {
    const compile = m.onBeforeCompile.bind(m);
    m.onBeforeCompile = (shader, renderer) => {
      compile(shader, renderer);
      shader.uniforms.uClock = weatherUniforms.uClock;
      shader.uniforms.uWind = weatherUniforms.uWind;
      shader.uniforms.uWetness = weatherUniforms.uWetness;
      if (m === mat) {
        shader.vertexShader =
          'uniform float uClock,uWind;\n' +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            /*glsl*/ `#include <begin_vertex>
            float canopyHeight = max(0.0, position.y);
            float phase = instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.17;
            float sway = sin(uClock * (1.35 + uWind * 2.6) + phase) * (0.015 + uWind * 0.085) * canopyHeight;
            transformed.x += sway;
            transformed.z += sway * 0.45;`,
          );
      }
      shader.fragmentShader =
        'uniform float uWetness;\n' +
        shader.fragmentShader
          .replace(
            '#include <normal_fragment_begin>',
            '#include <normal_fragment_begin>\n normal*=faceDirection;',
          )
          .replace(
            '#include <opaque_fragment>',
            `
        outgoingLight *= mix(1.0, 0.72, uWetness);
        outgoingLight += diffuseColor.rgb*.21+vec3(.009,.019,.013);
        #include <opaque_fragment>
      `,
          );
    };
    m.customProgramCacheKey = () =>
      m === distant ? 'distant-canopy-v2' : 'near-canopy-v2';
  }
  const rand = newRandom(7132),
    dummy = new Object3D(),
    color = new Color();
  const types = Array.from({ length: 8 }, (_, i) => branchGeometry(i));
  const plane = new PlaneGeometry(1.37, 1.17);
  const normals = plane.attributes.normal;
  for (let i = 0; i < normals.count; i++) normals.setXYZ(i, 0, 1, 0);
  const clusters: {
    x: number;
    z: number;
    near: InstancedMesh[];
    far: InstancedMesh;
  }[] = [];
  const { north, west } = field.manifest;
  for (let j = 0; j < 8; j++)
    for (let i = 0; i < 8; i++) {
      const cx = west + 640 + i * 1280,
        cz = north + 640 + j * 1280;
      const detailed =
        Math.min(
          Math.hypot(cx, cz),
          Math.hypot(cx - 5060, cz + 160),
          Math.hypot(cx - 3120, cz + 450),
        ) < 1500;
      const points: {
        x: number;
        y: number;
        z: number;
        s: number;
        k: number;
        hue: number;
      }[] = [];
      for (let b = 0; b < 256; b += 2)
        for (let a = 0; a < 256; a += 2) {
          const index = (j * 256 + b) * field.width + i * 256 + a;
          const k = field.surface[index * 2];
          if (k !== 1 && k !== 6 && k !== 7 && k !== 3) continue;
          if (
            (k === 7 && rand() > 0.31) ||
            (k === 6 && rand() > 0.84) ||
            (k === 3 && rand() > 0.012)
          )
            continue;
          const x = cx - 640 + (a + rand() * 2) * 5,
            z = cz - 640 + (b + rand() * 2) * 5;
          if (field.surface[field.index(x, z) * 2] !== k) continue;
          const dist = Math.hypot(x, z);
          if (dist < 31 || (dist < 46 && Math.abs(z) < 5)) continue;
          const y = field.height(x, z);
          if (
            y < 1 ||
            Math.abs(y - field.height(x + 5, z)) > 8 ||
            Math.abs(y - field.height(x, z + 5)) > 8
          )
            continue;
          const s =
            dist < 72
              ? 4 + rand() * 4
              : k === 7
                ? 5 + rand() * 5
                : k === 3
                  ? 4 + rand() * 7
                  : 8 + rand() * 11;
          points.push({
            x,
            y,
            z,
            s,
            k: k === 7 ? 7 : Math.floor(rand() * 7),
            hue: rand(),
          });
        }
      if (!points.length) continue;
      const make = (set: typeof points, geom: BufferGeometry, low: boolean) => {
        const inst = new InstancedMesh(geom, low ? distant : mat, set.length);
        set.forEach(({ x, y, z, s, hue }, n) => {
          dummy.position.set(x, y + s * (low ? 0.485 : -0.22), z);
          dummy.scale.set(s * (0.85 + hue * 0.38), s, s);
          dummy.rotation.y = hue * 6.28;
          dummy.updateMatrix();
          inst.setMatrixAt(n, dummy.matrix);
          const shade = field.surface[2 * field.index(x, z) + 1] / 255;
          const patch =
            Math.sin(x * 0.039 + Math.cos(z * 0.024)) * Math.cos(z * 0.033);
          const light =
            (low ? 0.93 : 1.03) *
            (0.49 + shade * 0.76) *
            (0.59 + hue * 0.79 + 0.19 * patch);
          color.setRGB(
            light * (0.83 + hue * 0.35),
            light,
            light * (1.41 - patch * 0.37),
          );
          inst.setColorAt(n, color);
        });
        inst.receiveShadow = !low;
        inst.castShadow = false;
        inst.computeBoundingSphere();
        scene.add(inst);
        return inst;
      };
      const near = detailed
        ? types.map((geom, k) =>
            make(
              points.filter((t) => t.k === k),
              geom,
              false,
            ),
          )
        : [];
      clusters.push({ x: cx, z: cz, near, far: make(points, plane, true) });
    }
  return (cam: Vector3, q: number) => {
    let count = 0;
    for (const group of clusters) {
      const d = Math.hypot(cam.x - group.x, cam.z - group.z);
      const close = group.near.length > 0 && d < (q === 1 ? 925 : 690);
      group.near.forEach((m) => (m.visible = close && m.count > 0));
      group.far.visible = !close && d < (q === 3 ? 3100 : 6500);
      if (close || group.far.visible) count += group.far.count;
    }
    return count;
  };
}

export function cableCar(scene: Scene) {
  const a = RIO_LANDMARKS.urca.clone(),
    b = RIO_LANDMARKS.sugarloaf.clone();
  a.y += 12;
  b.y += 12;
  const point = (t: number) =>
    new Vector3()
      .lerpVectors(a, b, t)
      .addScaledVector(new Vector3(0, -25, 0), Math.sin(Math.PI * t));
  const cable = new Line(
    new BufferGeometry().setFromPoints(
      Array.from({ length: 65 }, (_, i) => point(i / 64)),
    ),
    new LineBasicMaterial({ color: 0x3d4040 }),
  );
  const cabin = new Group();
  const kit = new Group();
  const wall = new MeshStandardMaterial({ color: 0xe4dfcb });
  const glass = new MeshStandardMaterial({
    color: 0x285467,
    metalness: 0.48,
    roughness: 0.19,
  });
  for (const [y, w, h, m] of [
    [-6, 5.1, 0.7, wall],
    [-4.65, 5, 2.02, glass],
    [-3.49, 5.25, 0.32, wall],
    [-1.65, 0.31, 3.4, wall],
  ] as const) {
    const part = new Mesh(new BoxGeometry(w, h, w * 0.73), m);
    part.position.y = y;
    cabin.add(part);
  }
  for (const anchor of [a, b]) {
    const station = new Mesh(new BoxGeometry(18, 17, 12), wall);
    station.position.copy(anchor);
    station.position.y -= 7;
    kit.add(station);
  }
  kit.add(cable, cabin);
  scene.add(kit);
  return (time: number, cam: Vector3) => {
    kit.visible = cam.distanceTo(b) < 3400;
    if (kit.visible)
      cabin.position.copy(point(0.5 + 0.465 * Math.sin(time * 0.052)));
  };
}

// Short, grade-following road ribbons along the surveyed arterial network.
export function avenues(
  raw: ArrayBuffer,
  field: RioField,
  weatherUniforms: RioWeatherUniforms = createRioWeatherUniforms(),
) {
  const segments = new Int16Array(raw);
  const vertices: number[] = [],
    uv: number[] = [],
    indices: number[] = [];
  const cars: Matrix4[] = [];
  const dummy = new Object3D(),
    rand = newRandom(1212);
  for (let k = 0; k < segments.length; k += 5) {
    const x = 3100 + segments[k] * 0.1,
      z = segments[k + 1] * 0.1;
    const dx = 3100 + segments[k + 2] * 0.1 - x,
      dz = segments[k + 3] * 0.1 - z;
    const length = Math.hypot(dx, dz),
      lanes = segments[k + 4];
    if (length < 1) continue;
    const count = Math.ceil(length / 5);
    const w = lanes * 2 + 0.76;
    let last = -1;
    for (let j = 0; j <= count; j++) {
      const px = x + (j * dx) / count,
        pz = z + (j * dz) / count;
      const y = field.height(px, pz);
      if (y < 0.62 || y > 55) {
        last = -1;
        continue;
      }
      const start = vertices.length / 3;
      for (const side of [-1, 1]) {
        const xx = px + (side * dz * w) / length,
          zz = pz - (side * dx * w) / length;
        vertices.push(xx, field.height(xx, zz) + 0.33, zz);
        uv.push(side * w, (j * length) / count);
      }
      if (last !== -1)
        indices.push(last, start, last + 1, last + 1, start, start + 1);
      last = start;
      if (j % 3 === 1 && rand() < 0.48) {
        const t = rand() > 0.5 ? 1.6 : -1.6;
        dummy.position.set(
          px + (t * dz) / length,
          y + 1.02,
          pz - (t * dx) / length,
        );
        dummy.rotation.y = Math.atan2(dx, dz);
        dummy.updateMatrix();
        cars.push(dummy.matrix.clone());
      }
    }
  }
  const group = new Group();
  const geom = new BufferGeometry();
  geom.setAttribute(
    'position',
    new BufferAttribute(new Float32Array(vertices), 3),
  );
  geom.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  const asphalt = new MeshStandardMaterial({
    side: DoubleSide,
    color: 0x454a4c,
    roughness: 0.88,
    metalness: 0.05,
  });
  asphalt.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = weatherUniforms.uWetness;
    shader.uniforms.uMistDensity = weatherUniforms.uMistDensity;
    shader.uniforms.uMistColor = weatherUniforms.uMistColor;
    shader.vertexShader =
      'varying vec2 lane; varying vec3 roadPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nlane=uv; roadPos=(modelMatrix*vec4(transformed,1.0)).xyz;',
      );
    shader.fragmentShader =
      'uniform float uWetness,uMistDensity; uniform vec3 uMistColor; varying vec2 lane; varying vec3 roadPos;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          /*glsl*/ `
      float lineDist=abs(fract(lane.x*.25+.5)-.5);
      float opacity=1.-smoothstep(.016,.016+max(.01,fwidth(lane.x)*.25),lineDist);
      diffuseColor.rgb+=vec3(.19)*opacity*step(.53,fract(lane.y*.13))/(1.+fwidth(lane.x));
      float puddle=smoothstep(.42,.78,.5+.32*sin(roadPos.x*.09)*cos(roadPos.z*.09)+.22*sin(roadPos.x*.21-roadPos.z*.17));
      diffuseColor.rgb*=mix(1.0, mix(0.56, 0.36, puddle), uWetness);
    `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /*glsl*/ `
      #include <roughnessmap_fragment>
      float puddleR=smoothstep(.42,.78,.5+.32*sin(roadPos.x*.09)*cos(roadPos.z*.09)+.22*sin(roadPos.x*.21-roadPos.z*.17));
      roughnessFactor=mix(roughnessFactor, mix(0.32, 0.08, puddleR), uWetness);
    `,
        )
        .replace(
          '#include <fog_fragment>',
          /*glsl*/ `
      #include <fog_fragment>
      if (uMistDensity > 0.01) {
        float vDist = length(cameraPosition - roadPos);
        float hFog = exp(-max(0.0, roadPos.y - 16.0) / 145.0) * (1.0 - exp(-vDist * 0.00068)) * uMistDensity * 0.84;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uMistColor, clamp(hFog, 0.0, 0.84));
      }
    `,
        );
  };
  const roads = new Mesh(geom, asphalt);
  roads.receiveShadow = true;
  group.add(roads);
  const traffic = new InstancedMesh(
    new BoxGeometry(1.8, 1.39, 4.1),
    new MeshLambertMaterial(),
    cars.length,
  );
  const paint = new Color();
  cars.forEach((m, i) => {
    traffic.setMatrixAt(i, m);
    traffic.setColorAt(
      i,
      paint.set([0xd6dbd9, 0x485668, 0xcabca5, 0x83503a, 0x26343c][i % 5]),
    );
  });
  traffic.receiveShadow = true;
  group.add(traffic);
  return group;
}
