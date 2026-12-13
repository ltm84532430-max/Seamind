import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  TorusGeometry,
  Vector3,
} from 'three';
import { RIO_LANDMARKS } from './seamind-rio-3d-geometry';

export interface SculptedChristRig {
  root: Group;
  lod1Group: Group;
  lod2Group: Group;
  stoneMat: MeshStandardMaterial;
  warmTrimMat: MeshStandardMaterial;
  plinthMat: MeshStandardMaterial;
  dispose: () => void;
}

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

/**
 * High-poly Art Deco sculpted robe & torso for Christ the Redeemer.
 * Features fluted vertical drapery folds, chest mantle V-relief, subtle Sacred Heart
 * emblem, and smooth shoulder broadening (~3,000 triangles).
 */
export function buildChristRobeGeometry(): BufferGeometry {
  const uSegs = 48;
  const vSegs = 32;
  const height = 6.95;

  return buildParametricGrid(uSegs, vSegs, true, (u, v, out) => {
    const theta = u * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    // Base-to-shoulder profile: solid flared Art Deco column -> tapered waist -> broad chest
    let rx = 1.38 - 0.34 * v + 0.24 * Math.sin(v * Math.PI);
    let rz = 1.18 - 0.28 * v + 0.12 * Math.sin(v * Math.PI);

    // Subtle flare at hem & architectural shoulder broadening near v = 0.85..0.96
    const hemFlare = Math.exp(-v * 9.5) * 0.24;
    const shoulderBroad = Math.exp(-Math.pow((v - 0.88) / 0.11, 2)) * 0.44;
    const neckTaper = v > 0.92 ? Math.pow((v - 0.92) / 0.08, 1.6) : 0;

    rx = (rx + hemFlare + shoulderBroad) * (1 - neckTaper * 0.62);
    rz = (rz + hemFlare * 0.85) * (1 - neckTaper * 0.56);

    // Art Deco fluted vertical robe pleats (stronger on front/back, crisp architectural rhythm)
    const pleatEnv = Math.sin(Math.min(1, v / 0.9) * Math.PI);
    const frontFactor = 0.55 + 0.45 * Math.abs(sinT);
    const mainPleats = Math.cos(theta * 10 + 0.15 * Math.sin(v * 5)) * 0.052;
    const finePleats = Math.cos(theta * 20) * 0.018;

    // Diagonal outer mantle drape across chest (signature of Cristo Redentor)
    const frontMask = Math.max(0, sinT);
    const mantleBand =
      frontMask *
      Math.exp(-Math.pow(v - (0.64 + 0.12 * cosT), 2) / 0.018) *
      0.11;

    // Subtle Sacred Heart relief on upper center chest
    const heartDist = Math.hypot(cosT * 2.4, (v - 0.76) * 14);
    const heartRelief =
      frontMask > 0.75 ? Math.exp(-heartDist * heartDist) * 0.075 : 0;

    // Slight Art Deco planar faceting along flanks
    const radialBoost =
      (mainPleats + finePleats) * pleatEnv * frontFactor +
      mantleBand +
      heartRelief;

    // Close the very top collar neatly
    const topCap = v > 0.985 ? 0.36 : 1;

    out.set(
      (rx + radialBoost) * cosT * topCap,
      v * height,
      (rz + radialBoost * 0.95) * sinT * topCap,
    );
  });
}

/**
 * High-poly outstretched arms, gravity-draped Art Deco sleeves, wrists, and sculpted open palms.
 * Continuous parametric sweep across full wingspan (~2,100 triangles).
 */
export function buildChristArmsGeometry(): BufferGeometry {
  const spanSegs = 44;
  const ringSegs = 24;
  const halfSpan = 4.95;

  return buildParametricGrid(ringSegs, spanSegs, true, (u, v, out) => {
    const t = v * 2 - 1; // -1 (left fingertips) .. +1 (right fingertips)
    const absT = Math.abs(t);
    const angle = u * Math.PI * 2;
    const cosA = Math.cos(angle); // front/back (+z / -z)
    const sinA = Math.sin(angle); // up/down (+y / -y)

    const x = t * halfSpan;

    // Slight natural arch of the arms + gentle forward curve toward the hands
    const archY = 0.18 * (1 - absT * absT) - 0.1 * Math.pow(absT, 2.4);
    const forwardZ = 0.14 * Math.sin(absT * Math.PI);

    // Base arm cross-section radius (thick near shoulders, tapering toward wrist & flattened at hand)
    const isHand = Math.max(0, (absT - 0.84) / 0.16);
    const wristPinch = Math.exp(-Math.pow((absT - 0.82) / 0.06, 2)) * 0.14;
    const tipClose = absT > 0.975 ? Math.max(0.05, (1 - absT) / 0.025) : 1;

    let ryUp = (0.58 - 0.24 * absT - wristPinch) * tipClose;
    let ryDown = (0.54 - 0.22 * absT - wristPinch) * tipClose;
    let rz = (0.52 - 0.2 * absT - wristPinch * 0.8) * tipClose;

    // Iconic Art Deco hanging draped sleeves beneath the arms (absT in 0.14..0.78)
    const sleeveBell =
      Math.exp(-Math.pow((absT - 0.42) / 0.24, 2)) *
      Math.max(0, 1 - Math.pow(absT / 0.82, 4));
    const sleeveFold = 1 + 0.12 * Math.sin(absT * 28);
    if (sinA < 0) {
      // Extend downward curtain of sleeve with crisp fluted folds
      const bottomWeight = Math.pow(-sinA, 1.35);
      ryDown += sleeveBell * 1.18 * sleeveFold * bottomWeight;
      rz *= 1 - sleeveBell * 0.28 * bottomWeight;
    } else {
      // Slightly sculpted flat-angled Art Deco top shoulder plane
      ryUp *= 0.92 + 0.08 * Math.cos(absT * Math.PI);
    }

    // Sculpted hand silhouette: broader flattened palm facing slightly forward + thumb ridge
    if (isHand > 0) {
      const palmWidth = 1 - isHand * 0.52;
      ryUp =
        (0.34 * palmWidth + (sinA > 0.5 ? 0.08 * (1 - isHand) : 0)) * tipClose;
      ryDown = 0.28 * palmWidth * tipClose;
      rz = 0.16 * (1 - isHand * 0.35) * tipClose;
    }

    const localY = sinA >= 0 ? sinA * ryUp : sinA * ryDown;
    const localZ = cosA * rz;

    out.set(x, archY + localY, forwardZ + localZ);
  });
}

/**
 * High-poly Art Deco sculpted head, neck, parted shoulder-length wavy hair & beard,
 * gently tilted downward to gaze serenely over Rio de Janeiro (~1,400 triangles).
 */
export function buildChristHeadGeometry(): BufferGeometry {
  const uSegs = 32;
  const vSegs = 22;
  const totalH = 1.92;

  return buildParametricGrid(uSegs, vSegs, true, (u, v, out) => {
    const theta = u * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta); // +1 = front face, -1 = back hair

    // Vertical profile: neck (0..0.28) -> chin/beard (0.28..0.48) -> face/hair (0.48..0.86) -> crown (0.86..1.0)
    let rx: number;
    let rz: number;
    if (v < 0.26) {
      const nt = v / 0.26;
      rx = 0.46 - 0.07 * nt;
      rz = 0.44 - 0.05 * nt;
    } else {
      const ht = (v - 0.26) / 0.74;
      const oval = Math.sin(Math.min(1, ht) * Math.PI);
      rx = 0.66 * Math.pow(oval, 0.78);
      rz = 0.74 * Math.pow(oval, 0.76);
    }

    // Parted shoulder-length wavy Art Deco hair cascading behind & beside face
    const hairZone = v > 0.12 && v < 0.92 ? 1 : 0;
    const backSideMask = Math.max(0, 0.55 - sinT * 0.72);
    const hairWave =
      hairZone *
      backSideMask *
      (0.14 * Math.sin(v * Math.PI) + 0.032 * Math.sin(theta * 9 + v * 12));

    // Facial plane & subtle Art Deco nose bridge + brow + tapered beard on front (+sinT)
    const frontMask = Math.max(0, sinT);
    const noseBridge =
      Math.exp(-Math.pow(cosT * 6.5, 2)) *
      Math.exp(-Math.pow((v - 0.58) / 0.09, 2)) *
      frontMask *
      0.13;
    const browRidge =
      Math.exp(-Math.pow((v - 0.68) / 0.045, 2)) *
      Math.max(0, frontMask - 0.3) *
      0.065;
    const beardTaper =
      Math.exp(-Math.pow((v - 0.36) / 0.095, 2)) *
      Math.pow(frontMask, 1.5) *
      0.14;

    const px = (rx + hairWave) * cosT;
    const pz =
      (rz + hairWave * 0.85 + noseBridge + browRidge + beardTaper) * sinT;
    const py = v * totalH;

    // Gentle serene forward tilt (~12 deg) overlooking the bay
    const tilt = 0.21;
    const yPivot = py - 0.38;
    const ty = 0.38 + yPivot * Math.cos(tilt) - pz * Math.sin(tilt);
    const tz = yPivot * Math.sin(tilt) + pz * Math.cos(tilt);

    out.set(px, ty, tz);
  });
}

/**
 * Builds the complete multi-LOD sculpted 3D Christ the Redeemer & Corcovado Terrace.
 */
export function buildSculptedChristTheRedeemer(): SculptedChristRig {
  const root = new Group();
  const { x, z, baseY } = RIO_LANDMARKS.corcovado;
  root.position.set(x, baseY - 0.35, z);
  root.rotation.y = -0.32;

  const stoneMat = new MeshStandardMaterial({
    color: 0xe8e4dc,
    roughness: 0.76,
    metalness: 0.04,
  });
  const warmTrimMat = new MeshStandardMaterial({
    color: 0xc9c2b6,
    roughness: 0.84,
    metalness: 0.03,
  });
  const plinthMat = new MeshStandardMaterial({
    color: 0x7d807e,
    roughness: 0.9,
    metalness: 0.05,
  });

  const disposableGeoms: BufferGeometry[] = [];
  const track = <T extends BufferGeometry>(g: T): T => {
    disposableGeoms.push(g);
    return g;
  };
  const makeMesh = (g: BufferGeometry, mat: MeshStandardMaterial) => {
    const m = new Mesh(track(g), mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };

  // --- LOD 0: Core Monument & Pedestal Silhouette ---
  const terrace = makeMesh(
    new CylinderGeometry(4.75, 5.65, 1.35, 36),
    plinthMat,
  );
  terrace.position.y = 0.4;
  root.add(terrace);

  const upperDeck = makeMesh(
    new CylinderGeometry(3.55, 3.95, 0.92, 32),
    warmTrimMat,
  );
  upperDeck.position.y = 1.42;
  root.add(upperDeck);

  // Art Deco chamfered octagonal pedestal (base + main shaft + stepped upper collar)
  const pedBase = makeMesh(
    new CylinderGeometry(2.05, 2.25, 0.55, 8),
    plinthMat,
  );
  pedBase.rotation.y = Math.PI / 8;
  pedBase.position.y = 2.08;
  root.add(pedBase);

  const pedShaft = makeMesh(
    new CylinderGeometry(1.78, 1.92, 2.35, 8),
    plinthMat,
  );
  pedShaft.rotation.y = Math.PI / 8;
  pedShaft.position.y = 3.45;
  root.add(pedShaft);

  const pedCrown = makeMesh(
    new CylinderGeometry(1.94, 1.84, 0.34, 8),
    warmTrimMat,
  );
  pedCrown.rotation.y = Math.PI / 8;
  pedCrown.position.y = 4.72;
  root.add(pedCrown);

  // High-poly sculpted statue (robe + draped arms + tilted sculpted head)
  const robe = makeMesh(buildChristRobeGeometry(), stoneMat);
  robe.position.y = 4.86;
  root.add(robe);

  const arms = makeMesh(buildChristArmsGeometry(), stoneMat);
  arms.position.set(0, 10.75, -0.04);
  root.add(arms);

  const head = makeMesh(buildChristHeadGeometry(), stoneMat);
  head.position.set(0, 11.48, 0.04);
  root.add(head);

  // --- LOD 1: Stepped Viewing Plaza & Grand Approach Staircase ---
  const lod1Group = new Group();
  const outerApron = makeMesh(
    new CylinderGeometry(5.85, 6.55, 0.78, 40),
    warmTrimMat,
  );
  outerApron.position.y = -0.22;
  lod1Group.add(outerApron);

  const parapetWall = makeMesh(
    new TorusGeometry(4.65, 0.16, 10, 40),
    warmTrimMat,
  );
  parapetWall.rotation.x = Math.PI / 2;
  parapetWall.position.y = 1.15;
  lod1Group.add(parapetWall);

  // Curved approach stairs facing the bay
  for (let i = 0; i < 6; i += 1) {
    const step = makeMesh(
      new BoxGeometry(3.4 - i * 0.22, 0.18, 0.48),
      warmTrimMat,
    );
    step.position.set(0, 0.65 + i * 0.18, 3.65 + i * 0.36);
    lod1Group.add(step);
  }
  root.add(lod1Group);

  // --- LOD 2: Close-Up Architectural Craft (Pilasters, Chapel Portal, 28 Balustrade Posts) ---
  const lod2Group = new Group();

  // Four Art Deco vertical corner pilasters on the pedestal
  for (let i = 0; i < 4; i += 1) {
    const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const pilaster = makeMesh(new BoxGeometry(0.32, 2.52, 0.32), warmTrimMat);
    pilaster.position.set(Math.cos(ang) * 1.72, 3.45, Math.sin(ang) * 1.72);
    pilaster.rotation.y = -ang;
    lod2Group.add(pilaster);
  }

  // Chapel of Our Lady of Aparecida arched portal on front pedestal face
  const portalFrame = makeMesh(new BoxGeometry(0.92, 1.42, 0.24), warmTrimMat);
  portalFrame.position.set(0, 2.75, 1.66);
  lod2Group.add(portalFrame);

  const portalRecess = makeMesh(new BoxGeometry(0.56, 1.08, 0.12), plinthMat);
  portalRecess.position.set(0, 2.68, 1.76);
  lod2Group.add(portalRecess);

  const corniceRing = makeMesh(
    new CylinderGeometry(2.08, 1.98, 0.18, 16),
    stoneMat,
  );
  corniceRing.position.y = 4.92;
  lod2Group.add(corniceRing);

  // 28 perimeter balustrade posts + top stone handrail ring
  const railRing = makeMesh(new TorusGeometry(4.45, 0.08, 8, 44), stoneMat);
  railRing.rotation.x = Math.PI / 2;
  railRing.position.y = 1.68;
  lod2Group.add(railRing);

  for (let a = 0; a < 28; a += 1) {
    const theta = (a / 28) * Math.PI * 2;
    const post = makeMesh(
      new CylinderGeometry(0.065, 0.085, 0.56, 8),
      stoneMat,
    );
    post.position.set(Math.cos(theta) * 4.45, 1.4, Math.sin(theta) * 4.45);
    lod2Group.add(post);
  }
  root.add(lod2Group);

  return {
    root,
    lod1Group,
    lod2Group,
    stoneMat,
    warmTrimMat,
    plinthMat,
    dispose: () => {
      for (const g of disposableGeoms) g.dispose();
      stoneMat.dispose();
      warmTrimMat.dispose();
      plinthMat.dispose();
    },
  };
}

/**
 * High-poly sculpted yacht hull with pointed raked bow, flared midship sheerline,
 * flat transom stern, and sculpted keel (~720 triangles per instanced boat).
 */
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

  const forestay = new CylinderGeometry(0.009, 0.009, 2.95, 6);
  forestay.rotateX(0.39);
  forestay.translate(0, 1.76, 0.72);

  const merged = mergeSimpleGeometries([mast, boom, spreader, forestay]);
  mast.dispose();
  boom.dispose();
  spreader.dispose();
  forestay.dispose();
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
    const luffZ = 1.28 * (1 - v) + 0.2 * v;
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
  return buildParametricGrid(6, 8, false, (u, v, out) => {
    // v: 0 = near stern, 1 = feathered trailing end
    const s = u * 2 - 1;
    const width = 0.32 + v * 1.15;
    const z = -1.15 - v * 2.95;
    out.set(s * width, 0.03, z);
  });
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

/**
 * Architectural stepped-crown tower geometry (replaces plain 12-tri boxes for richer skyline).
 */
export function buildArchitecturalTowerGeometry(): BufferGeometry {
  const base = new BoxGeometry(1, 0.86, 1);
  base.translate(0, -0.07, 0);

  const setback = new BoxGeometry(0.76, 0.14, 0.76);
  setback.translate(0, 0.43, 0);

  const parapet = new BoxGeometry(1.04, 0.045, 1.04);
  parapet.translate(0, 0.355, 0);

  const merged = mergeSimpleGeometries([base, setback, parapet]);
  base.dispose();
  setback.dispose();
  parapet.dispose();
  return merged;
}

/**
 * Organic multi-lobe Atlantic rainforest canopy + trunk (replaces crude 6-side cones).
 */
export function buildTropicalCanopyGeometry(): BufferGeometry {
  const trunk = new CylinderGeometry(0.09, 0.14, 0.56, 6);
  trunk.translate(0, -0.42, 0);

  const mainLobe = new IcosahedronGeometry(0.56, 1);
  mainLobe.scale(1.12, 0.72, 1.08);
  mainLobe.translate(0, 0.12, 0);

  const sideLobeA = new IcosahedronGeometry(0.38, 1);
  sideLobeA.scale(1.15, 0.68, 0.96);
  sideLobeA.translate(0.32, -0.02, 0.18);

  const sideLobeB = new IcosahedronGeometry(0.35, 1);
  sideLobeB.scale(0.98, 0.66, 1.12);
  sideLobeB.translate(-0.28, 0.04, -0.16);

  const merged = mergeSimpleGeometries([trunk, mainLobe, sideLobeA, sideLobeB]);
  trunk.dispose();
  mainLobe.dispose();
  sideLobeA.dispose();
  sideLobeB.dispose();
  return merged;
}

export const SAIL_DOUBLE_SIDE = DoubleSide;
