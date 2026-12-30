import * as THREE from 'three';

export interface SpreadThicknessMetrics {
  /** Normalized progress across the book [0, 1]. */
  progress: number;
  /** Thickness of the left paper stack in world units. */
  leftThickness: number;
  /** Thickness of the right paper stack in world units. */
  rightThickness: number;
  /** Combined paper block thickness (conserved across all pages). */
  totalStack: number;
}

export interface BookPhysicalDimensions {
  pageWidth: number;
  pageHeight: number;
  coverOverhangX: number;
  coverOverhangZ: number;
  boardThickness: number;
  spineHalfGap: number;
  maxStackHeight: number;
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Computes physical book proportions from the PDF's real page aspect ratio and total page count.
 */
export function computeBookDimensions(
  pageAspect: number,
  pageCount: number,
): BookPhysicalDimensions {
  const safeAspect = clampNumber(pageAspect || 0.72, 0.56, 0.96);
  const pageHeight = 3.04;
  const pageWidth = Number((pageHeight * safeAspect).toFixed(4));
  // Thin booklets feel lighter; thick textbooks (300-800p) have substantial hardcover heft.
  const thicknessFactor = clampNumber(
    Math.log10(Math.max(12, pageCount) / 10) / 1.9,
    0.28,
    1,
  );
  const maxStackHeight = Number((0.14 + thicknessFactor * 0.28).toFixed(4));

  return {
    pageWidth,
    pageHeight,
    coverOverhangX: 0.095,
    coverOverhangZ: 0.085,
    boardThickness: 0.052,
    spineHalfGap: 0.036,
    maxStackHeight,
  };
}

/**
 * Computes left & right paper-stack thicknesses for the current spread.
 * Conserves total paper volume (`leftThickness + rightThickness === totalStack`).
 */
export function computeSpreadThickness(
  pageNumber: number,
  pageCount: number,
  maxStackHeight: number,
): SpreadThicknessMetrics {
  const totalStack = Math.max(0.06, maxStackHeight);
  const safeCount = Math.max(1, Math.floor(pageCount));
  const safePage = clampNumber(Math.floor(pageNumber), 1, safeCount);
  const progress = safeCount <= 1 ? 0.5 : (safePage - 1) / (safeCount - 1);

  const minSlab = Math.min(
    totalStack * 0.25,
    Math.max(0.018, totalStack * 0.065),
  );
  const usable = Math.max(0, totalStack - minSlab * 2);
  const leftThickness = minSlab + usable * progress;
  const rightThickness = minSlab + usable * (1 - progress);

  return {
    progress,
    leftThickness,
    rightThickness,
    totalStack,
  };
}

/**
 * Computes the height of a resting open hardcover page above the hardcover board (`y = 0`).
 *
 * - `u = 0` is anchored inside the central spine gutter trough.
 * - `u ≈ 0.26..0.34` rises smoothly into a soft tactile convex arch above `stackHeight`.
 * - `u = 1` settles flush onto the outer paper-stack surface (`y = stackHeight`) with zero gap.
 */
export function computePageArchHeight(
  u: number,
  stackHeight: number,
  archLift?: number,
): number {
  const t = clampNumber(u, 0, 1);
  const safeStack = Math.max(0.015, stackHeight);
  const gutterFloor = Math.min(0.022, safeStack * 0.14);
  const lift = archLift ?? 0.055 + safeStack * 0.36;

  // Smooth rapid emergence out of the sewn spine trough up to stackHeight.
  const rise = 1 - Math.pow(1 - t, 4.1);
  // Tactile asymmetric convex arch peaking in the inner third of the page.
  const crown = lift * Math.sin(Math.PI * Math.pow(t, 0.62));

  return gutterFloor + (safeStack - gutterFloor) * rise + crown;
}

/**
 * Computes the horizontal foreshortening offset along X so thick curved pages
 * look naturally drawn toward the spine rather than stretched flat.
 */
function pageXCoordinate(
  side: 'left' | 'right',
  u: number,
  pageWidth: number,
  spineHalfGap: number,
): number {
  const sign = side === 'right' ? 1 : -1;
  return sign * (spineHalfGap + u * pageWidth);
}

/**
 * Builds a smoothly curved open-page mesh (resting on either the left or right paper stack).
 * UV convention: `uv.x` always reads left-to-right across the page; `uv.y = 1` is top edge.
 */
export function createCurvedPageGeometry(
  side: 'left' | 'right',
  pageWidth: number,
  pageHeight: number,
  stackHeight: number,
  spineHalfGap = 0.036,
  segX = 36,
  segY = 18,
): THREE.BufferGeometry {
  const cols = segX + 1;
  const rows = segY + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];

  for (let iy = 0; iy < rows; iy += 1) {
    const v = iy / segY; // 0 = top (-Z), 1 = bottom (+Z)
    const z = (v - 0.5) * pageHeight;
    const edgeFactor = Math.pow((v - 0.5) * 2, 2); // subtle curl near top/bottom outer corners

    for (let ix = 0; ix < cols; ix += 1) {
      const u = ix / segX; // 0 = spine gutter, 1 = outer fore-edge
      const idx = iy * cols + ix;
      const x = pageXCoordinate(side, u, pageWidth, spineHalfGap);
      const yBase = computePageArchHeight(u, stackHeight);
      const microCornerCurl = 0.0045 * u * u * edgeFactor;

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = yBase + microCornerCurl;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = side === 'right' ? u : 1 - u;
      uvs[idx * 2 + 1] = 1 - v;
    }
  }

  for (let iy = 0; iy < segY; iy += 1) {
    for (let ix = 0; ix < segX; ix += 1) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      if (side === 'right') {
        indices.push(a, c, b, b, c, d);
      } else {
        // Flip winding on the left side because X decreases as `ix` increases, keeping +Y normals.
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Updates an existing curved page geometry in-place when stack height changes (zero GC churn).
 */
export function updateCurvedPageGeometry(
  geometry: THREE.BufferGeometry,
  side: 'left' | 'right',
  pageWidth: number,
  pageHeight: number,
  stackHeight: number,
  spineHalfGap = 0.036,
  segX = 36,
  segY = 18,
): void {
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
  const cols = segX + 1;
  const rows = segY + 1;

  for (let iy = 0; iy < rows; iy += 1) {
    const v = iy / segY;
    const z = (v - 0.5) * pageHeight;
    const edgeFactor = Math.pow((v - 0.5) * 2, 2);

    for (let ix = 0; ix < cols; ix += 1) {
      const u = ix / segX;
      const idx = iy * cols + ix;
      const x = pageXCoordinate(side, u, pageWidth, spineHalfGap);
      const yBase = computePageArchHeight(u, stackHeight);
      const microCornerCurl = 0.0045 * u * u * edgeFactor;
      posAttr.setXYZ(idx, x, yBase + microCornerCurl, z);
    }
  }

  posAttr.needsUpdate = true;
  geometry.computeVertexNormals();
}

/**
 * Builds the 3 visible cut-paper edges (bottom, top, outer fore-edge) of one side's paper stack,
 * tracing the EXACT curved profile of `computePageArchHeight` so there is zero gap beneath the page.
 */
export function createPaperBlockGeometry(
  side: 'left' | 'right',
  pageWidth: number,
  pageHeight: number,
  stackHeight: number,
  spineHalfGap = 0.036,
  segX = 28,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const sign = side === 'right' ? 1 : -1;
  const halfH = pageHeight * 0.5;
  const safeStack = Math.max(0.015, stackHeight);
  const foreX = sign * (spineHalfGap + pageWidth);

  const pushStrip = (
    topPts: Array<[number, number, number]>,
    botPts: Array<[number, number, number]>,
    vScale: number,
    flipWinding: boolean,
  ) => {
    const base = positions.length / 3;
    const count = topPts.length;
    for (let i = 0; i < count; i += 1) {
      const u = i / Math.max(1, count - 1);
      const [tx, ty, tz] = topPts[i];
      const [bx, by, bz] = botPts[i];
      positions.push(tx, ty, tz, bx, by, bz);
      uvs.push(u, vScale, u, 0);
    }
    for (let i = 0; i < count - 1; i += 1) {
      const a = base + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      if (flipWinding) {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
  };

  // Bottom edge (+Z) & Top edge (-Z) following the exact page arch down to y = 0.
  const botEdgeTop: Array<[number, number, number]> = [];
  const botEdgeBot: Array<[number, number, number]> = [];
  const topEdgeTop: Array<[number, number, number]> = [];
  const topEdgeBot: Array<[number, number, number]> = [];

  for (let i = 0; i <= segX; i += 1) {
    const u = i / segX;
    // Slight realistic bevel near outer fore-edge where lower pages stick out slightly
    const xTop = pageXCoordinate(side, u, pageWidth, spineHalfGap);
    const xBot = xTop + sign * (u * u * 0.018);
    const yTop = computePageArchHeight(u, safeStack);
    botEdgeTop.push([xTop, yTop, halfH]);
    botEdgeBot.push([xBot, 0, halfH]);
    topEdgeTop.push([xTop, yTop, -halfH]);
    topEdgeBot.push([xBot, 0, -halfH]);
  }

  const repeatY = Math.max(0.45, safeStack * 7.5);
  // Ensure outward-facing normals for both left and right blocks
  pushStrip(botEdgeTop, botEdgeBot, repeatY, side === 'left');
  pushStrip(topEdgeTop, topEdgeBot, repeatY, side === 'right');

  // Outer fore-edge (runs along Z from -halfH to +halfH) with subtle stepped stack slope
  const foreTop: Array<[number, number, number]> = [];
  const foreBot: Array<[number, number, number]> = [];
  const segZ = 8;
  for (let j = 0; j <= segZ; j += 1) {
    const v = j / segZ;
    const z = (v - 0.5) * pageHeight;
    foreTop.push([foreX, safeStack, z]);
    foreBot.push([foreX + sign * 0.018, 0, z]);
  }
  pushStrip(foreTop, foreBot, repeatY, side === 'right');

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Builds a turning-page mesh (front or back side) that can be deformed smoothly every frame.
 * `face === 'front'` faces upward at the start of a 'next' turn (right page);
 * `face === 'back'` faces upward at the end of a 'next' turn (next left page).
 */
export function createTurningSheetGeometry(
  face: 'front' | 'back',
  segX = 32,
  segY = 18,
): THREE.BufferGeometry {
  const cols = segX + 1;
  const rows = segY + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices: number[] = [];

  for (let iy = 0; iy < rows; iy += 1) {
    const v = iy / segY;
    for (let ix = 0; ix < cols; ix += 1) {
      const u = ix / segX;
      const idx = iy * cols + ix;
      // Front face reads u=0..1 left-to-right when resting on the right side.
      // Back face reads 1-u left-to-right once folded onto the left side.
      uvs[idx * 2] = face === 'front' ? u : 1 - u;
      uvs[idx * 2 + 1] = 1 - v;
    }
  }

  for (let iy = 0; iy < segY; iy += 1) {
    for (let ix = 0; ix < segX; ix += 1) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      if (face === 'front') {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

export interface TurnShadowProfile {
  leftStrength: number;
  leftPos: number;
  leftWidth: number;
  rightStrength: number;
  rightPos: number;
  rightWidth: number;
}

/**
 * Computes physically motivated cast shadow parameters for both open pages
 * underneath an airborne turning leaf. Shadow narrows and sharpens when the
 * leaf hovers close to a stack, and widens softly as it reaches apex (`t=0.5`).
 */
export function computeTurnShadowProfile(progress: number): TurnShadowProfile {
  const t = clampNumber(progress, 0, 1);
  const arc = Math.sin(Math.PI * t);
  const apexSoftness = 0.08 + arc * 0.22;

  if (t < 0.5) {
    const p = t * 2; // 0 = resting right, 1 = upright over spine
    return {
      rightStrength: arc * (0.95 - p * 0.18),
      rightPos: clampNumber(0.06 + (1 - p) * 0.68, 0.03, 0.94),
      rightWidth: apexSoftness,
      leftStrength: arc * (0.16 + p * 0.34),
      leftPos: 0.05 + p * 0.08,
      leftWidth: 0.12 + arc * 0.16,
    };
  }

  const p = (t - 0.5) * 2; // 0 = upright over spine, 1 = landing left
  return {
    leftStrength: arc * (0.82 + (1 - p) * 0.16),
    leftPos: clampNumber(0.06 + p * 0.68, 0.03, 0.94),
    leftWidth: apexSoftness,
    rightStrength: arc * (0.48 - p * 0.34),
    rightPos: 0.05 + (1 - p) * 0.08,
    rightWidth: 0.12 + arc * 0.16,
  };
}

/**
 * Velocity-aware inertial commit decision for interactive pointer drags & flicks.
 * A fast short flick commits the flip even before crossing 28% of the page width;
 * a slow hesitant release settles smoothly back onto the stack.
 */
export function computeTurnCommitDecision(
  dir: 'next' | 'prev',
  progress: number,
  velocityPerSec: number,
  isQuickClick: boolean,
): boolean {
  if (isQuickClick) return true;
  if (dir === 'next') {
    if (velocityPerSec > 0.72 && progress > 0.06) return true;
    if (velocityPerSec < -0.72 && progress < 0.86) return false;
    return progress > 0.26;
  }
  if (velocityPerSec < -0.72 && progress < 0.94) return true;
  if (velocityPerSec > 0.72 && progress > 0.14) return false;
  return progress < 0.74;
}

/**
 * Deforms a turning-page geometry along a physical hardcover flip arc with
 * conical diagonal corner curl, realistic paper stiffness lag, and optional
 * subtle landing flutter.
 *
 * `progress` is in `[0, 1]`:
 * - `0` = resting cleanly on the right stack (matching right curved page).
 * - `0.5` = rising upright over the spine with natural paper flex & corner lead.
 * - `1` = resting cleanly on the left stack (matching left curved page).
 *
 * For backward flips (`prev`), pass `progress = 1 - flipProgress` so the exact same
 * physical manifold is traversed in reverse!
 */
export function deformTurningPageGeometry(
  geometry: THREE.BufferGeometry,
  face: 'front' | 'back',
  progress: number,
  pageWidth: number,
  pageHeight: number,
  leftStackHeight: number,
  rightStackHeight: number,
  spineHalfGap = 0.036,
  cornerDragBias = 0.22,
  segX = 32,
  segY = 18,
  settleFlutter = 0,
): void {
  const t = clampNumber(progress, 0, 1);
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
  const cols = segX + 1;
  const rows = segY + 1;

  // Smooth S-curve angular sweep from 0 (right) to PI (left)
  const smoothT = t * t * (3 - 2 * t);
  const baseAngle = smoothT * Math.PI;
  const midLift = Math.sin(Math.PI * t);
  const normalOffset = face === 'front' ? 0.002 : -0.002;
  // Slightly tighter arch curvature during takeoff and landing gives authentic paper "snap"
  const snapEnvelope = Math.sin(Math.PI * Math.pow(t, 0.88));
  const dirSign = cornerDragBias >= 0 ? 1 : -1;

  for (let iy = 0; iy < rows; iy += 1) {
    const v = iy / segY; // 0 = top, 1 = bottom
    const zBase = (v - 0.5) * pageHeight;
    // Conical diagonal peel: grabbed corner leads ahead smoothly across the full sheet height
    const cornerNorm = dirSign >= 0 ? v : 1 - v;
    const cornerLead =
      cornerDragBias * (v - 0.5) * midLift +
      dirSign * 0.14 * Math.pow(cornerNorm, 1.8) * snapEnvelope;

    for (let ix = 0; ix < cols; ix += 1) {
      const u = ix / segX; // 0 = spine, 1 = outer fore-edge
      const idx = iy * cols + ix;

      // Exact resting heights at start (right) and end (left)
      const rightY = computePageArchHeight(u, rightStackHeight);
      const leftY = computePageArchHeight(u, leftStackHeight);
      const restY = rightY * (1 - smoothT) + leftY * smoothT;

      // Multi-harmonic paper flex: trailing outer lip plus subtle S-curve belly near the spine
      const flexLag =
        (-0.42 * Math.pow(u, 1.45) + 0.09 * Math.sin(Math.PI * u)) * midLift;
      // Extra delicate corner curl right at the leading edge during initial lift / hover peek
      const edgeCurl =
        0.22 *
        Math.pow(u, 2.6) *
        Math.pow(cornerNorm, 2.2) *
        Math.sin(Math.PI * t);
      // Soft damped settling wave right after the sheet touches down on the stack
      const flutter =
        settleFlutter * Math.pow(u, 1.3) * Math.sin(u * Math.PI * 1.15);

      const localAngle = clampNumber(
        baseAngle +
          flexLag +
          cornerLead * u +
          (t < 0.5 ? -edgeCurl : edgeCurl * 0.65),
        0,
        Math.PI,
      );

      // Radius from the spine hinge
      const r = u * pageWidth;
      const spineX = spineHalfGap * Math.cos(localAngle);

      // Arc trajectory blended smoothly with the resting arch near t=0 and t=1
      const arcX = spineX + r * Math.cos(localAngle);
      const arcY =
        Math.min(leftStackHeight, rightStackHeight) * 0.16 +
        r * Math.sin(localAngle) * 0.68 +
        0.21 * midLift * Math.sin(Math.PI * Math.pow(u, 0.85)) +
        0.048 * Math.pow(u, 2.4) * Math.pow(cornerNorm, 2) * midLift;

      // Blend factor: 0 at endpoints so the leaf lands flush on the open spread, 1 mid-flight
      const flightWeight = Math.sin(Math.PI * t);
      const restX =
        (1 - smoothT) * (spineHalfGap + r) + smoothT * -(spineHalfGap + r);

      const x = restX * (1 - flightWeight) + arcX * flightWeight;
      const y =
        restY * (1 - flightWeight) +
        Math.max(restY + 0.004, arcY) * flightWeight +
        0.003 +
        flutter;
      const z =
        zBase -
        0.062 * midLift * Math.pow(u, 1.45) * (v - 0.5) -
        0.022 *
          Math.pow(u, 2.2) *
          Math.pow(cornerNorm, 1.8) *
          snapEnvelope *
          dirSign;

      // Apply tiny surface-normal separation between front and back meshes to eliminate Z-fighting
      const nx = -Math.sin(localAngle);
      const ny = Math.cos(localAngle);
      posAttr.setXYZ(idx, x + nx * normalOffset, y + ny * normalOffset, z);
    }
  }

  posAttr.needsUpdate = true;
  geometry.computeVertexNormals();
}

/**
 * Generates a procedural linen/bookcloth hardcover CanvasTexture tinted to `clothHex`.
 */
export function createClothCoverTexture(
  clothHex: string,
  darkHex: string,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = clothHex;
  ctx.fillRect(0, 0, size, size);

  // Subtle woven linen warp & weft fibers
  for (let y = 0; y < size; y += 2) {
    ctx.fillStyle =
      y % 4 === 0 ? 'rgba(255,255,255,0.048)' : 'rgba(0,0,0,0.052)';
    ctx.fillRect(0, y, size, 1);
  }
  for (let x = 0; x < size; x += 2) {
    ctx.fillStyle =
      x % 4 === 0 ? 'rgba(255,255,255,0.036)' : 'rgba(0,0,0,0.042)';
    ctx.fillRect(x, 0, 1, size);
  }

  // Organic cloth micro-slub texture
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 1600; i += 1) {
    const x = Math.floor(rand() * size);
    const y = Math.floor(rand() * size);
    const bright = rand() > 0.5;
    ctx.fillStyle = bright ? 'rgba(255,255,255,0.05)' : 'rgba(15,12,24,0.075)';
    ctx.fillRect(x, y, rand() > 0.7 ? 3 : 1, 1);
  }

  // Subtle edge depth frame
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, 'rgba(255,255,255,0.04)');
  grad.addColorStop(1, darkHex);
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates layered cut-paper striations for the 3D paper-block side edges.
 */
export function createPageEdgeTexture(
  paperHex = '#ebe0cc',
  shadowHex = '#bcae96',
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const width = 128;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = paperHex;
  ctx.fillRect(0, 0, width, height);

  let seed = 4099;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let y = 0; y < height; y += 2) {
    const tone = rand();
    if (tone < 0.38) {
      ctx.fillStyle = shadowHex;
      ctx.globalAlpha = 0.22 + rand() * 0.26;
      ctx.fillRect(0, y, width, 1);
    } else if (tone > 0.78) {
      ctx.fillStyle = '#fffaf0';
      ctx.globalAlpha = 0.28;
      ctx.fillRect(0, y, width, 1);
    }
  }
  ctx.globalAlpha = 1;

  // Soft vertical vignette so deeper pages near the board look gently shaded
  const vGrad = ctx.createLinearGradient(0, 0, 0, height);
  vGrad.addColorStop(0, 'rgba(255,250,242,0.06)');
  vGrad.addColorStop(0.75, 'rgba(42,32,20,0.08)');
  vGrad.addColorStop(1, 'rgba(30,22,14,0.28)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, width, height);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates classic braided hardcover headband / tailband silk stripes (visible at spine ends).
 */
export function createHeadbandTexture(
  primaryHex: string,
  stripeHex = '#efe4ce',
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const width = 128;
  const height = 32;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const bandWidth = 8;
  for (let x = 0; x < width; x += bandWidth) {
    const isAlt = (x / bandWidth) % 2 === 0;
    ctx.fillStyle = isAlt ? primaryHex : stripeHex;
    ctx.fillRect(x, 0, bandWidth, height);
    // Diagonal woven silk thread sheen
    ctx.fillStyle = isAlt ? 'rgba(255,255,255,0.14)' : 'rgba(24,20,32,0.14)';
    ctx.fillRect(x + 2, 0, 2, height);
  }

  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, 'rgba(255,255,255,0.18)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a subtle radial warm-lit studio desk backdrop texture matching each lighting preset.
 */
export function createDeskSurfaceTexture(
  preset: 'lamp' | 'daylight' | 'night',
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const stops =
    preset === 'lamp'
      ? {
          base: '#7a6955',
          glow: '#c6b193',
          mid: '#97836b',
          edge: '#56493b',
          grain: 'rgba(42,32,22,0.035)',
        }
      : preset === 'daylight'
        ? {
            base: '#cfd2d6',
            glow: '#eceef1',
            mid: '#d8dbdf',
            edge: '#aeb4bc',
            grain: 'rgba(30,36,44,0.024)',
          }
        : {
            base: '#1e2026',
            glow: '#3a342c',
            mid: '#26272d',
            edge: '#121318',
            grain: 'rgba(255,244,226,0.022)',
          };

  ctx.fillStyle = stops.base;
  ctx.fillRect(0, 0, size, size);

  // Off-center desk-lamp falloff from upper-left like an architect's reading lamp
  const radial = ctx.createRadialGradient(
    size * 0.28,
    size * 0.24,
    size * 0.04,
    size * 0.48,
    size * 0.5,
    size * 0.78,
  );
  radial.addColorStop(0, stops.glow);
  radial.addColorStop(0.42, stops.mid);
  radial.addColorStop(1, stops.edge);
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, size, size);

  // Subtle matte grain (non-glossy architectural tabletop)
  let seed = 9187;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  ctx.fillStyle = stops.grain;
  for (let i = 0; i < 3200; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillRect(x, y, 1.5 + rand() * 3, 1);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
