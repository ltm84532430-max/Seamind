import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  IcosahedronGeometry,
  InstancedMesh,
  MeshStandardMaterial,
  MeshBasicMaterial,
  Object3D,
  type Scene,
  Vector3,
} from 'three';
import { buildRioBayBoats, type RioField } from './seamind-rio-3d-geometry';

export interface SculptedSailboatGeometries {
  hull: BufferGeometry;
  cabin: BufferGeometry;
  rigging: BufferGeometry;
  sails: BufferGeometry;
  wake: BufferGeometry;
  dispose: () => void;
}

/**
 * Merges an array of indexed or non-indexed BufferGeometries (positions + normals)
 * into one single draw-call BufferGeometry with fresh vertex normals.
 */
export function mergeSimpleGeometries(
  parts: readonly BufferGeometry[],
): BufferGeometry {
  const nonIndexed = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  let totalVerts = 0;
  for (const g of nonIndexed) {
    totalVerts += g.attributes.position.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  let offset = 0;

  for (const g of nonIndexed) {
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position as BufferAttribute;
    const norm = g.attributes.normal as BufferAttribute;
    positions.set(pos.array as Float32Array, offset * 3);
    normals.set(norm.array as Float32Array, offset * 3);
    offset += pos.count;
    if (!parts.includes(g)) g.dispose();
  }

  const merged = new BufferGeometry();
  merged.setAttribute('position', new BufferAttribute(positions, 3));
  merged.setAttribute('normal', new BufferAttribute(normals, 3));
  return merged;
}

function buildParametricGrid(
  uSegs: number,
  vSegs: number,
  closedU: boolean,
  evalPoint: (u: number, v: number, target: Vector3) => void,
): BufferGeometry {
  const uCount = uSegs + 1;
  const vCount = vSegs + 1;
  const positions = new Float32Array(uCount * vCount * 3);
  const indices: number[] = [];
  const pt = new Vector3();

  for (let iv = 0; iv <= vSegs; iv += 1) {
    const v = iv / vSegs;
    for (let iu = 0; iu <= uSegs; iu += 1) {
      const u = closedU && iu === uSegs ? 0 : iu / uSegs;
      evalPoint(u, v, pt);
      const idx = (iv * uCount + iu) * 3;
      positions[idx] = pt.x;
      positions[idx + 1] = pt.y;
      positions[idx + 2] = pt.z;
    }
  }

  for (let iv = 0; iv < vSegs; iv += 1) {
    for (let iu = 0; iu < uSegs; iu += 1) {
      const a = iv * uCount + iu;
      const b = a + 1;
      const c = a + uCount;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geom = new BufferGeometry();
  geom.setAttribute('position', new BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

export function buildSailboatHullGeometry(): BufferGeometry {
  const lengthSegs = 22;
  const sectionSegs = 16;
  const length = 2.65;

  return buildParametricGrid(sectionSegs, lengthSegs, false, (u, v, out) => {
    // v: 0 = stern transom, 1 = sharp pointed bow
    const z = (v - 0.48) * length;

    // Beam envelope: gentle stern -> widest beam at v=0.42 -> sharp pointed prow at v=1.0
    const bowTaper = Math.pow(Math.max(0, 1 - v), 0.58);
    const sternTaper = 0.62 + 0.38 * Math.min(1, v / 0.36);
    const halfBeam = 0.54 * bowTaper * sternTaper;

    // Sheerline rises gracefully toward the bow
    const sheerY =
      0.24 + 0.14 * Math.pow(v, 2.2) - 0.05 * Math.sin(v * Math.PI);
    const keelY = -0.22 * Math.sin(Math.min(1, v) * Math.PI) - 0.04;

    // u: 0 = port deck edge -> 0.5 = bottom keel -> 1.0 = starboard deck edge
    const s = u * 2 - 1; // -1..+1
    const absS = Math.abs(s);

    // Flared V-hull cross-section turning into smooth topside gunwale
    const x = Math.sign(s) * Math.pow(absS, 0.78) * halfBeam;
    const y = keelY + (sheerY - keelY) * Math.pow(absS, 1.55);

    // Slight bow overhang rake at the prow
    const rakeZ = z + Math.pow(absS, 1.2) * Math.pow(v, 3) * 0.22;
    out.set(x, y, rakeZ);
  });
}

/**
 * High-poly curved deckhouse cabin, deck cap, and cockpit coaming.
 */
export function buildSailboatCabinGeometry(): BufferGeometry {
  const deck = new CylinderGeometry(0.46, 0.42, 0.08, 16);
  deck.scale(1.0, 1, 2.45);
  deck.translate(0, 0.21, -0.06);

  const cabin = new CylinderGeometry(0.24, 0.33, 0.24, 14);
  cabin.scale(1.0, 1, 2.25);
  cabin.translate(0, 0.34, -0.18);

  const coachRoof = new IcosahedronGeometry(0.26, 1);
  coachRoof.scale(0.95, 0.42, 2.05);
  coachRoof.translate(0, 0.42, -0.16);

  const transom = new BoxGeometry(0.64, 0.28, 0.08);
  transom.translate(0, 0.12, -1.24);

  const merged = mergeSimpleGeometries([deck, cabin, coachRoof, transom]);
  deck.dispose();
  cabin.dispose();
  coachRoof.dispose();
  transom.dispose();
  return merged;
}

/**
 * Tapered sailboat mast, horizontal boom, spreaders, and angled forestay.
 */
export function buildSailboatRiggingGeometry(): BufferGeometry {
  const mast = new CylinderGeometry(0.022, 0.042, 3.15, 10);
  mast.translate(0, 1.78, 0.16);

  const boom = new CylinderGeometry(0.02, 0.026, 1.38, 8);
  boom.rotateX(Math.PI / 2);
  boom.translate(0, 0.62, -0.52);

  const spreader = new CylinderGeometry(0.012, 0.012, 0.58, 6);
  spreader.rotateZ(Math.PI / 2);
  spreader.translate(0, 2.15, 0.16);

  const parts: BufferGeometry[] = [mast, boom, spreader];
  const line = (a: Vector3, b: Vector3) => {
    const cord = new CylinderGeometry(0.005, 0.005, a.distanceTo(b), 5);
    const axis = b.clone().sub(a).normalize();
    cord.rotateZ(-Math.atan2(axis.x, Math.hypot(axis.y, axis.z)));
    cord.rotateX(Math.atan2(axis.z, axis.y));
    const center = a.lerp(b, 0.5);
    parts.push(cord.translate(center.x, center.y, center.z));
  };
  line(new Vector3(0, 0.34, 1.34), new Vector3(0, 3.24, 0.16));
  for (const side of [-1, 1]) {
    line(new Vector3(side * 0.33, 0.24, 0.16), new Vector3(0, 3.23, 0.16));
    for (const z of [-0.41, -0.18, 0.05]) {
      const pane = new BoxGeometry(0.06, 0.087, 0.185);
      pane.rotateY((z + 0.18) * side * 0.8);
      parts.push(
        pane.translate(side * (z === -0.18 ? 0.268 : 0.245), 0.375, z),
      );
    }
  }
  const merged = mergeSimpleGeometries(parts);
  parts.forEach((g) => g.dispose());
  return merged;
}

/**
 * Wind-filled billowing curved Mainsail + Foresail (Jib) parametric meshes (~520 triangles).
 */
export function buildSailboatSailsGeometry(): BufferGeometry {
  // Mainsail: stretches from mast (z = +0.12) aft to boom end (z = -1.16)
  const mainSail = buildParametricGrid(10, 14, false, (u, v, out) => {
    // v: 0 = foot along boom, 1 = head near mast top
    // u: 0 = luff along mast, 1 = curved trailing leech
    const y = 0.64 + v * 2.56;
    const chord = (1 - v) * 1.24 + 0.04;
    const z = 0.12 - u * chord;
    // Wind-filled camber belly curving gently to starboard (+x) with upper twist
    const camber =
      Math.sin(u * Math.PI) *
      Math.sin(Math.max(0.05, 1 - v * 0.85) * Math.PI * 0.92) *
      (0.34 * (1 - v * 0.35));
    const twist = u * v * 0.14;
    out.set(camber + twist, y, z);
  });

  // Foresail / Jib: stretches from forestay bow (+1.28) back toward mast (+0.22)
  const jibSail = buildParametricGrid(8, 12, false, (u, v, out) => {
    const y = 0.44 + v * 2.48;
    const luffZ = 1.34 - ((y - 0.34) * 1.18) / 2.9;
    const footSpan = (1 - v) * 0.94 + 0.03;
    const z = luffZ - u * footSpan;
    const camber = Math.sin(u * Math.PI) * (1 - v * 0.55) * 0.26 + u * v * 0.08;
    out.set(camber, y, z);
  });

  const merged = mergeSimpleGeometries([mainSail, jibSail]);
  mainSail.dispose();
  jibSail.dispose();
  return merged;
}

/**
 * V-shaped trailing water wake geometry behind each moving bay sailboat.
 */
export function buildSailboatWakeGeometry(): BufferGeometry {
  const colors: number[] = [];
  const wake = buildParametricGrid(12, 12, false, (u, v, out) => {
    // v: 0 = near stern, 1 = feathered trailing end
    const s = u * 2 - 1;
    const width = 0.32 + v * 1.15;
    const z = -1.15 - v * 2.95;
    const foam = Math.exp(-((Math.abs(s) - 0.72) ** 2) * 34);
    colors.push(1, 1, 1, (0.24 + foam * 0.76) * (1 - v) ** 1.6);
    out.set(s * width, 0.03, z);
  });
  wake.setAttribute('color', new BufferAttribute(new Float32Array(colors), 4));
  return wake;
}

export function buildSculptedSailboatGeometries(): SculptedSailboatGeometries {
  const hull = buildSailboatHullGeometry();
  const cabin = buildSailboatCabinGeometry();
  const rigging = buildSailboatRiggingGeometry();
  const sails = buildSailboatSailsGeometry();
  const wake = buildSailboatWakeGeometry();
  return {
    hull,
    cabin,
    rigging,
    sails,
    wake,
    dispose: () => {
      hull.dispose();
      cabin.dispose();
      rigging.dispose();
      sails.dispose();
      wake.dispose();
    },
  };
}

export function createFleet(scene: Scene, field: RioField) {
  const specs = buildRioBayBoats(field);
  const kit = buildSculptedSailboatGeometries();
  const dummy = new Object3D();
  const wakes = new MeshBasicMaterial({
    color: 0xebf6ff,
    vertexColors: true,
    transparent: true,
    opacity: 0.25,
    depthWrite: false,
    side: DoubleSide,
  });
  const paint = (color: number) =>
    new MeshStandardMaterial({ color, side: DoubleSide, roughness: 0.54 });
  function deck(parts: [number, number, number, number, number][]) {
    const boxes = parts.map(([w, h, d, y, z]) =>
      new BoxGeometry(w, h, d).translate(0, y, z),
    );
    const result = mergeSimpleGeometries(boxes);
    boxes.forEach((g) => g.dispose());
    return result;
  }
  const yacht = deck([
    [0.64, 0.12, 1.92, 0.23, -0.1],
    [0.52, 0.22, 1.18, 0.38, -0.32],
    [0.49, 0.085, 0.86, 0.61, -0.49],
    [0.04, 0.34, 0.05, 0.79, -0.43],
  ]);
  const cargo = deck([
    [0.63, 0.22, 2.39, 0.26, 0],
    [0.54, 0.37, 0.37, 0.48, -0.88],
    [0.46, 0.15, 0.55, 0.451, 0.35],
    [0.51, 0.21, 0.64, 0.47, -0.31],
  ]);
  const glass = deck([[0.51, 0.13, 0.85, 0.52, -0.44]]);
  const fleets = [0, 1, 2].map((kind) => {
    const list = specs.filter((b) => b.kind === kind);
    const add = (
      g: BufferGeometry,
      m: MeshStandardMaterial | MeshBasicMaterial,
    ) => {
      const mesh = new InstancedMesh(g, m, list.length);
      mesh.frustumCulled = false;
      scene.add(mesh);
      return mesh;
    };
    const hull = add(kit.hull, paint([0xedece5, 0xebedee, 0xa9452c][kind]));
    const cabin = add([kit.cabin, yacht, cargo][kind], paint(0xe6e4db));
    const trim =
      kind === 2
        ? null
        : add(kind === 1 ? glass : kit.rigging, paint(0x25404b));
    const sail = kind === 0 ? add(kit.sails, paint(0xfff8e9)) : null;
    const wake = add(kit.wake, wakes);
    return { list, hull, cabin, trim, sail, wake };
  });
  return (time: number, cam: Vector3, quality: number, wind = 0.12) => {
    let count = 0;
    const chop = 1 + wind * 2.25;
    const speed = 1 + wind * 0.85;
    for (const { list, hull, cabin, trim, sail, wake } of fleets) {
      let full = 0,
        near = 0;
      for (const b of list) {
        const distance = Math.hypot(cam.x - b.x, cam.z - b.z);
        if (distance > 5500) continue;
        const drift =
          Math.sin(time * 0.083 * speed + b.phase) * (b.kind === 2 ? 8 : 3);
        dummy.position.set(
          b.x + Math.sin(b.yaw) * drift,
          0.12 + 0.087 * chop * Math.sin(time * 1.31 * speed + b.phase),
          b.z + Math.cos(b.yaw) * drift,
        );
        dummy.rotation.set(
          0.016 * chop * Math.sin(time * speed + b.phase),
          b.yaw,
          0.032 * chop * Math.cos(time * 0.85 * speed + b.phase),
        );
        dummy.scale.setScalar(b.scale * (b.kind === 2 ? 3 : 1));
        dummy.updateMatrix();
        hull.setMatrixAt(full, dummy.matrix);
        sail?.setMatrixAt(full, dummy.matrix);
        full++;
        if (distance < (quality === 3 ? 730 : 1700)) {
          for (const m of [cabin, trim, wake])
            m?.setMatrixAt(near, dummy.matrix);
          near++;
        }
      }
      for (const mesh of [hull, cabin, trim, sail, wake]) {
        if (!mesh) continue;
        mesh.count = mesh === hull || mesh === sail ? full : near;
        mesh.visible = mesh.count > 0;
        mesh.instanceMatrix.needsUpdate = true;
      }
      count += full;
    }
    return count;
  };
}
