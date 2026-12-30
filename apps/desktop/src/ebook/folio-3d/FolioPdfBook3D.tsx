import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import * as THREE from 'three';
import { spreadStart } from '../../literature/paper-pdf-layout';
import {
  clampNumber,
  computeBookDimensions,
  computeSpreadThickness,
  computeTurnCommitDecision,
  computeTurnShadowProfile,
  createClothCoverTexture,
  createCurvedPageGeometry,
  createDeskSurfaceTexture,
  createHeadbandTexture,
  createPageEdgeTexture,
  createPaperBlockGeometry,
  createTurningSheetGeometry,
  deformTurningPageGeometry,
  updateCurvedPageGeometry,
  type BookPhysicalDimensions,
} from './folio-book-geometry';
import {
  applyLightingToPageMaterial,
  createFolioPageMaterial,
  getFolioLightingConfig,
  type FolioLightingPreset,
} from './folio-page-shader';
import { fallbackClothPalette } from './spine-palette';
import './folio-pdf-3d.css';

const LIGHTING_STORAGE_KEY = 'seamind:folio3d:lighting';
const MAX_TEXTURE_CACHE = 8;

function loadLightingPreset(): FolioLightingPreset {
  try {
    const raw = localStorage.getItem(LIGHTING_STORAGE_KEY);
    if (raw === 'lamp' || raw === 'daylight' || raw === 'night') return raw;
  } catch {
    // Ignore storage errors
  }
  return 'lamp';
}

function saveLightingPreset(preset: FolioLightingPreset): void {
  try {
    localStorage.setItem(LIGHTING_STORAGE_KEY, preset);
  } catch {
    // Ignore storage errors
  }
}

interface CachedPageTexture {
  texture: THREE.CanvasTexture;
  scale: number;
  lastUsed: number;
}

class PdfPageTextureCache {
  private readonly cache = new Map<number, CachedPageTexture>();
  private readonly inflight = new Map<
    number,
    { scale: number; task: RenderTask | null; cancelled: boolean }
  >();
  private tick = 0;
  private disposed = false;

  constructor(
    private readonly pdf: PDFDocumentProxy,
    private readonly maxAnisotropy: number,
    private readonly onTextureReady: (pageNumber: number) => void,
  ) {}

  get(pageNumber: number): THREE.CanvasTexture | null {
    const hit = this.cache.get(pageNumber);
    if (!hit) return null;
    hit.lastUsed = ++this.tick;
    return hit.texture;
  }

  request(pageNumber: number, desiredScale: number, pageCount: number): void {
    if (this.disposed) return;
    if (pageNumber < 1 || pageNumber > pageCount) return;

    const existing = this.cache.get(pageNumber);
    if (existing && existing.scale >= desiredScale - 0.15) {
      existing.lastUsed = ++this.tick;
      return;
    }

    const pending = this.inflight.get(pageNumber);
    if (pending && pending.scale >= desiredScale - 0.15) return;
    if (pending) {
      pending.cancelled = true;
      try {
        pending.task?.cancel();
      } catch {
        // Ignore cancel errors
      }
      this.inflight.delete(pageNumber);
    }

    const entry = {
      scale: desiredScale,
      task: null as RenderTask | null,
      cancelled: false,
    };
    this.inflight.set(pageNumber, entry);

    void this.renderPage(pageNumber, desiredScale, entry);
  }

  private async renderPage(
    pageNumber: number,
    scale: number,
    entry: { scale: number; task: RenderTask | null; cancelled: boolean },
  ): Promise<void> {
    try {
      const page = await this.pdf.getPage(pageNumber);
      if (this.disposed || entry.cancelled) return;

      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(2, Math.floor(viewport.width));
      canvas.height = Math.max(2, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;

      // Crisp warm-white paper base before pdf.js draws ink
      ctx.fillStyle = '#fcfaf4';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const task = page.render({
        canvasContext: ctx,
        canvas,
        viewport,
      });
      entry.task = task;
      await task.promise;

      if (this.disposed || entry.cancelled) {
        canvas.width = 1;
        canvas.height = 1;
        return;
      }

      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = Math.min(8, this.maxAnisotropy);
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = true;
      texture.needsUpdate = true;

      const old = this.cache.get(pageNumber);
      if (old) {
        old.texture.dispose();
      }
      this.cache.set(pageNumber, {
        texture,
        scale,
        lastUsed: ++this.tick,
      });
      this.evictIfNeeded(pageNumber);
      this.onTextureReady(pageNumber);
    } catch {
      // Cancelled render task or transient pdf.js interruption
    } finally {
      if (this.inflight.get(pageNumber) === entry) {
        this.inflight.delete(pageNumber);
      }
    }
  }

  private evictIfNeeded(keepPage: number): void {
    while (this.cache.size > MAX_TEXTURE_CACHE) {
      let oldestKey = -1;
      let oldestTick = Infinity;
      for (const [key, item] of this.cache.entries()) {
        if (key === keepPage) continue;
        if (item.lastUsed < oldestTick) {
          oldestTick = item.lastUsed;
          oldestKey = key;
        }
      }
      if (oldestKey === -1) break;
      const evicted = this.cache.get(oldestKey);
      evicted?.texture.dispose();
      this.cache.delete(oldestKey);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const pending of this.inflight.values()) {
      pending.cancelled = true;
      try {
        pending.task?.cancel();
      } catch {
        // Ignore cancel errors
      }
    }
    this.inflight.clear();
    for (const item of this.cache.values()) {
      item.texture.dispose();
    }
    this.cache.clear();
  }
}

interface TurnState {
  dir: 'next' | 'prev';
  /** Manifold progress: 0 = resting on right side, 1 = resting on left side. */
  progress: number;
  /** Target manifold progress when animating (null during active pointer drag). */
  target: number | null;
  /** Commit target spread start page if turn finishes cleanly, else null (cancelled). */
  commitLeftPage: number | null;
  /** Starting page pair when the turn began. */
  baseLeft: number;
  /** Vertical drag bias [-0.35 .. +0.35] so dragging near bottom/top peels naturally. */
  cornerBias: number;
}

export interface FolioPdfBook3DProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  pageCount: number;
  bookTitle: string;
  bookKey: string;
  suspended?: boolean;
  onPageChange: (nextPage: number) => void;
  onExitFolioMode: () => void;
}

export function FolioPdfBook3D({
  pdf,
  pageNumber,
  pageCount,
  bookTitle,
  bookKey,
  suspended = false,
  onPageChange,
  onExitFolioMode,
}: FolioPdfBook3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [lightingPreset, setLightingPreset] =
    useState<FolioLightingPreset>(loadLightingPreset);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [hintDismissed, setHintDismissed] = useState(false);

  const clothPalette = useMemo(() => fallbackClothPalette(bookKey), [bookKey]);
  const currentLeftPage = useMemo(
    () => clampNumber(spreadStart(pageNumber), 1, Math.max(1, pageCount)),
    [pageNumber, pageCount],
  );
  const currentRightPage =
    currentLeftPage + 1 <= pageCount ? currentLeftPage + 1 : null;

  const canGoPrev = currentLeftPage > 1;
  const canGoNext = currentLeftPage + 2 <= pageCount;

  // Refs synced cleanly into the WebGL engine without tearing down the Three.js scene
  const pageStateRef = useRef({
    leftPage: currentLeftPage,
    rightPage: currentRightPage,
    pageCount,
  });
  pageStateRef.current = {
    leftPage: currentLeftPage,
    rightPage: currentRightPage,
    pageCount,
  };

  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;

  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;

  const controlsRef = useRef<{
    triggerTurn: (dir: 'next' | 'prev') => void;
    adjustZoom: (delta: number) => void;
    resetCamera: () => void;
    applyLighting: (preset: FolioLightingPreset) => void;
    syncSpread: (leftPage: number, rightPage: number | null) => void;
  } | null>(null);

  const selectLighting = useCallback((next: FolioLightingPreset) => {
    setLightingPreset(next);
    saveLightingPreset(next);
    controlsRef.current?.applyLighting(next);
  }, []);

  // Main WebGL 3D Hardcover Book Engine lifecycle
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let rafId = 0;
    let dirty = true;

    const lighting = getFolioLightingConfig(lightingPreset);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(lighting.backgroundHex);

    const width = Math.max(320, host.clientWidth);
    const height = Math.max(240, host.clientHeight);
    const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 40);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.03;
    renderer.domElement.className = 'folio-3d-canvas';
    host.appendChild(renderer.domElement);

    // Warm studio lighting for hardcover boards, headbands, and layered paper-block edges
    const ambientLight = new THREE.AmbientLight(0xfff4e4, 0.72);
    scene.add(ambientLight);

    const deskLampLight = new THREE.DirectionalLight(
      lighting.lampColor.getHex(),
      1.25,
    );
    deskLampLight.position.set(-3.4, 6.2, 2.2);
    scene.add(deskLampLight);

    const rimFillLight = new THREE.DirectionalLight(0xd9e1f0, 0.28);
    rimFillLight.position.set(4.2, 3.6, -2.8);
    scene.add(rimFillLight);

    // Initial book geometry dimensions (updated once page 1 viewport aspect loads)
    let dims: BookPhysicalDimensions = computeBookDimensions(0.71, pageCount);
    const bookGroup = new THREE.Group();
    scene.add(bookGroup);

    // Desk plane + soft grounded contact shadow beneath the open hardcover
    let deskTexture = createDeskSurfaceTexture(lightingPreset);
    const deskMat = new THREE.MeshBasicMaterial({
      map: deskTexture ?? undefined,
      color: deskTexture ? 0xffffff : lighting.backgroundHex,
    });
    const deskMesh = new THREE.Mesh(new THREE.PlaneGeometry(24, 18), deskMat);
    deskMesh.rotation.x = -Math.PI / 2;
    deskMesh.position.y = -dims.boardThickness - 0.008;
    scene.add(deskMesh);

    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 256;
    shadowCanvas.height = 256;
    const sCtx = shadowCanvas.getContext('2d');
    if (sCtx) {
      const grad = sCtx.createRadialGradient(128, 128, 36, 128, 128, 124);
      grad.addColorStop(0, 'rgba(18, 12, 8, 0.56)');
      grad.addColorStop(0.58, 'rgba(18, 12, 8, 0.34)');
      grad.addColorStop(0.84, 'rgba(18, 12, 8, 0.10)');
      grad.addColorStop(1, 'rgba(18, 12, 8, 0)');
      sCtx.fillStyle = grad;
      sCtx.fillRect(0, 0, 256, 256);
    }
    const contactShadowTex = new THREE.CanvasTexture(shadowCanvas);
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    });
    const contactShadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      contactShadowMat,
    );
    contactShadowMesh.rotation.x = -Math.PI / 2;
    contactShadowMesh.position.set(0.16, -dims.boardThickness - 0.003, 0.12);
    scene.add(contactShadowMesh);

    // Secondary soft directional cast shadow extending from thick right paper block onto desk
    const rightCastShadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.42,
    });
    const rightCastShadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      rightCastShadowMat,
    );
    rightCastShadowMesh.rotation.x = -Math.PI / 2;
    rightCastShadowMesh.position.set(0.42, -dims.boardThickness - 0.005, 0.22);
    scene.add(rightCastShadowMesh);

    // Cloth hardcover boards + spine bridge + cream inner endpaper pastedowns
    const clothTex = createClothCoverTexture(
      clothPalette.cloth,
      clothPalette.clothDeep,
    );
    const clothMat = new THREE.MeshStandardMaterial({
      map: clothTex ?? undefined,
      color: clothTex ? 0xffffff : clothPalette.cloth,
      roughness: 0.88,
      metalness: 0.02,
    });
    const endpaperMat = new THREE.MeshStandardMaterial({
      color: '#e6dcc8',
      roughness: 0.94,
      metalness: 0.0,
    });

    const leftBoardMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      clothMat,
    );
    const rightBoardMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      clothMat,
    );
    const spineBridgeMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      clothMat,
    );
    const leftEndpaperMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      endpaperMat,
    );
    leftEndpaperMesh.rotation.x = -Math.PI / 2;
    const rightEndpaperMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      endpaperMat,
    );
    rightEndpaperMesh.rotation.x = -Math.PI / 2;
    bookGroup.add(
      leftBoardMesh,
      rightBoardMesh,
      spineBridgeMesh,
      leftEndpaperMesh,
      rightEndpaperMesh,
    );

    // Central spine dark trough liner preventing any bright gap between curved pages
    const gutterLinerMat = new THREE.MeshStandardMaterial({
      color: '#2b241d',
      roughness: 0.96,
      metalness: 0.0,
    });
    const gutterLinerMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.042, 0.042, 1, 16, 1, true, 0, Math.PI),
      gutterLinerMat,
    );
    gutterLinerMesh.rotation.x = Math.PI / 2;
    gutterLinerMesh.rotation.z = Math.PI;
    bookGroup.add(gutterLinerMesh);

    // Signature braided silk headband (top) & tailband (bottom) at spine ends
    const headbandTex = createHeadbandTexture(clothPalette.cloth, '#efe3cb');
    const headbandMat = new THREE.MeshStandardMaterial({
      map: headbandTex ?? undefined,
      color: headbandTex ? 0xffffff : clothPalette.cloth,
      roughness: 0.78,
      metalness: 0.04,
    });
    const topHeadbandMesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.078, 0.024, 10, 20, Math.PI),
      headbandMat,
    );
    const bottomHeadbandMesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.078, 0.024, 10, 20, Math.PI),
      headbandMat,
    );
    bookGroup.add(topHeadbandMesh, bottomHeadbandMesh);

    // Layered paper-block edge material & meshes
    let pageEdgeTex = createPageEdgeTexture(
      lighting.paperEdgeHex,
      lighting.paperEdgeShadowHex,
    );
    const pageEdgeMat = new THREE.MeshStandardMaterial({
      map: pageEdgeTex ?? undefined,
      color: pageEdgeTex ? 0xffffff : lighting.paperEdgeHex,
      roughness: 0.92,
      metalness: 0.0,
    });

    const initialThickness = computeSpreadThickness(
      pageStateRef.current.leftPage,
      pageStateRef.current.pageCount,
      dims.maxStackHeight,
    );

    const leftBlockMesh = new THREE.Mesh(
      createPaperBlockGeometry(
        'left',
        dims.pageWidth,
        dims.pageHeight,
        initialThickness.leftThickness,
        dims.spineHalfGap,
      ),
      pageEdgeMat,
    );
    const rightBlockMesh = new THREE.Mesh(
      createPaperBlockGeometry(
        'right',
        dims.pageWidth,
        dims.pageHeight,
        initialThickness.rightThickness,
        dims.spineHalfGap,
      ),
      pageEdgeMat,
    );
    bookGroup.add(leftBlockMesh, rightBlockMesh);

    // Open curved left & right pages (custom physical paper + gutter AO shader)
    const leftPageMat = createFolioPageMaterial('left', lighting, null);
    const rightPageMat = createFolioPageMaterial('right', lighting, null);

    const leftPageGeo = createCurvedPageGeometry(
      'left',
      dims.pageWidth,
      dims.pageHeight,
      initialThickness.leftThickness,
      dims.spineHalfGap,
    );
    const rightPageGeo = createCurvedPageGeometry(
      'right',
      dims.pageWidth,
      dims.pageHeight,
      initialThickness.rightThickness,
      dims.spineHalfGap,
    );
    const leftPageMesh = new THREE.Mesh(leftPageGeo, leftPageMat);
    const rightPageMesh = new THREE.Mesh(rightPageGeo, rightPageMat);
    bookGroup.add(leftPageMesh, rightPageMesh);

    // Turning leaf (paired front + back meshes for crisp un-mirrored double-sided turning)
    const turnFrontMat = createFolioPageMaterial('right', lighting, null);
    const turnBackMat = createFolioPageMaterial('left', lighting, null);
    turnFrontMat.uniforms.uIsTurningSheet.value = 1.0;
    turnBackMat.uniforms.uIsTurningSheet.value = 1.0;
    const turnFrontGeo = createTurningSheetGeometry('front');
    const turnBackGeo = createTurningSheetGeometry('back');
    const turnFrontMesh = new THREE.Mesh(turnFrontGeo, turnFrontMat);
    const turnBackMesh = new THREE.Mesh(turnBackGeo, turnBackMat);
    turnFrontMesh.visible = false;
    turnBackMesh.visible = false;
    bookGroup.add(turnFrontMesh, turnBackMesh);

    // Camera state with smooth damped zoom, pan, and subtle desk tilt
    const camState = {
      zoom: 1,
      targetZoom: 1,
      panX: 0,
      panZ: 0,
      targetPanX: 0,
      targetPanZ: 0,
      tiltX: 0,
      tiltY: 0,
      targetTiltX: 0,
      targetTiltY: 0,
    };

    let turnState: TurnState | null = null;
    let queuedTurnDir: 'next' | 'prev' | null = null;
    let currentThickness = initialThickness;
    let hoverPeekSide: 'left' | 'right' | null = null;
    let hoverPeekAmount = 0; // smoothly lerps 0..0.072 when hovering bottom outer page corners
    let settleTimer = 0; // damped flutter envelope right after a page settles onto the stack
    let settleDirSign = 1;

    const rebuildBookShell = () => {
      const boardW = dims.pageWidth + dims.coverOverhangX;
      const boardD = dims.pageHeight + dims.coverOverhangZ * 2;
      const boardY = -dims.boardThickness * 0.5;

      leftBoardMesh.geometry.dispose();
      leftBoardMesh.geometry = new THREE.BoxGeometry(
        boardW,
        dims.boardThickness,
        boardD,
      );
      leftBoardMesh.position.set(
        -(dims.spineHalfGap + dims.pageWidth * 0.5 + dims.coverOverhangX * 0.5),
        boardY,
        0,
      );

      rightBoardMesh.geometry.dispose();
      rightBoardMesh.geometry = new THREE.BoxGeometry(
        boardW,
        dims.boardThickness,
        boardD,
      );
      rightBoardMesh.position.set(
        dims.spineHalfGap + dims.pageWidth * 0.5 + dims.coverOverhangX * 0.5,
        boardY,
        0,
      );

      spineBridgeMesh.geometry.dispose();
      spineBridgeMesh.geometry = new THREE.BoxGeometry(
        dims.spineHalfGap * 3.4,
        dims.boardThickness * 0.92,
        boardD,
      );
      spineBridgeMesh.position.set(0, boardY - 0.004, 0);

      // Subtle inner endpaper pastedown sheets glued onto inside of cloth boards
      const epW = dims.pageWidth + dims.coverOverhangX * 0.45;
      const epH = dims.pageHeight + dims.coverOverhangZ * 0.9;
      leftEndpaperMesh.scale.set(epW, epH, 1);
      leftEndpaperMesh.position.set(-(dims.spineHalfGap + epW * 0.5), 0.001, 0);
      rightEndpaperMesh.scale.set(epW, epH, 1);
      rightEndpaperMesh.position.set(dims.spineHalfGap + epW * 0.5, 0.001, 0);

      gutterLinerMesh.scale.set(1, dims.pageHeight * 0.996, 1);
      gutterLinerMesh.position.set(0, 0.03, 0);

      // Nested headband/tailband peeking gracefully out of the spine trough
      topHeadbandMesh.position.set(0, 0.006, -dims.pageHeight * 0.5 + 0.012);
      topHeadbandMesh.rotation.set(0, 0, Math.PI);
      bottomHeadbandMesh.position.set(0, 0.006, dims.pageHeight * 0.5 - 0.012);
      bottomHeadbandMesh.rotation.set(0, 0, Math.PI);

      deskMesh.position.y = -dims.boardThickness - 0.008;
      contactShadowMesh.position.set(0.18, -dims.boardThickness - 0.003, 0.14);
      contactShadowMesh.scale.set(
        (dims.pageWidth * 2 + 0.85) * 1.12,
        (dims.pageHeight + 0.72) * 1.14,
        1,
      );
    };

    const rebuildPagesForThickness = (leftPage: number) => {
      currentThickness = computeSpreadThickness(
        leftPage,
        pageStateRef.current.pageCount,
        dims.maxStackHeight,
      );

      updateCurvedPageGeometry(
        leftPageGeo,
        'left',
        dims.pageWidth,
        dims.pageHeight,
        currentThickness.leftThickness,
        dims.spineHalfGap,
      );
      updateCurvedPageGeometry(
        rightPageGeo,
        'right',
        dims.pageWidth,
        dims.pageHeight,
        currentThickness.rightThickness,
        dims.spineHalfGap,
      );

      leftBlockMesh.geometry.dispose();
      leftBlockMesh.geometry = createPaperBlockGeometry(
        'left',
        dims.pageWidth,
        dims.pageHeight,
        currentThickness.leftThickness,
        dims.spineHalfGap,
      );
      rightBlockMesh.geometry.dispose();
      rightBlockMesh.geometry = createPaperBlockGeometry(
        'right',
        dims.pageWidth,
        dims.pageHeight,
        currentThickness.rightThickness,
        dims.spineHalfGap,
      );

      // Scale directional cast shadow on the desk dynamically with right paper-block thickness
      const rightShadowThrow = 0.24 + currentThickness.rightThickness * 1.15;
      rightCastShadowMesh.position.set(
        dims.pageWidth * 0.55 + rightShadowThrow * 0.45,
        -dims.boardThickness - 0.005,
        0.16 + currentThickness.rightThickness * 0.4,
      );
      rightCastShadowMesh.scale.set(
        dims.pageWidth * 1.15 + rightShadowThrow,
        dims.pageHeight + 0.58,
        1,
      );
      rightCastShadowMat.opacity = clampNumber(
        0.26 + currentThickness.rightThickness * 0.9,
        0.28,
        0.58,
      );
    };

    rebuildBookShell();

    const setPageMaterialTex = (
      mat: THREE.ShaderMaterial,
      tex: THREE.CanvasTexture | null,
    ) => {
      mat.uniforms.uPageTex.value = tex;
      mat.uniforms.uHasTexture.value = tex ? 1.0 : 0.0;
    };

    const requestRender = () => {
      dirty = true;
      if (!rafId && !disposed) {
        rafId = window.requestAnimationFrame(frame);
      }
    };

    const desiredRenderScale = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const zoomBoost = camState.targetZoom > 1.35 ? 1.35 : 1.0;
      return clampNumber(dpr * 1.32 * zoomBoost, 1.5, 2.75);
    };

    const textureCache = new PdfPageTextureCache(
      pdf,
      renderer.capabilities.getMaxAnisotropy(),
      () => {
        assignTexturesForCurrentState();
        requestRender();
      },
    );

    const prefetchAround = (leftPage: number) => {
      const total = pageStateRef.current.pageCount;
      const scale = desiredRenderScale();
      const order = [
        leftPage,
        leftPage + 1,
        leftPage + 2,
        leftPage + 3,
        leftPage - 2,
        leftPage - 1,
      ];
      for (const pg of order) {
        if (pg >= 1 && pg <= total) {
          textureCache.request(pg, scale, total);
        }
      }
    };

    const assignTexturesForCurrentState = () => {
      const total = pageStateRef.current.pageCount;
      if (turnState) {
        const baseL = turnState.baseLeft;
        const baseR = baseL + 1 <= total ? baseL + 1 : null;
        if (turnState.dir === 'next') {
          const nextL = baseL + 2 <= total ? baseL + 2 : null;
          const nextR = baseL + 3 <= total ? baseL + 3 : null;
          setPageMaterialTex(leftPageMat, textureCache.get(baseL));
          setPageMaterialTex(
            rightPageMat,
            nextR ? textureCache.get(nextR) : null,
          );
          setPageMaterialTex(
            turnFrontMat,
            baseR ? textureCache.get(baseR) : null,
          );
          setPageMaterialTex(
            turnBackMat,
            nextL ? textureCache.get(nextL) : null,
          );
        } else {
          const prevL = baseL - 2 >= 1 ? baseL - 2 : null;
          const prevR = baseL - 1 >= 1 ? baseL - 1 : null;
          setPageMaterialTex(
            leftPageMat,
            prevL ? textureCache.get(prevL) : null,
          );
          setPageMaterialTex(
            rightPageMat,
            baseR ? textureCache.get(baseR) : null,
          );
          setPageMaterialTex(
            turnFrontMat,
            prevR ? textureCache.get(prevR) : null,
          );
          setPageMaterialTex(turnBackMat, textureCache.get(baseL));
        }
      } else {
        const { leftPage, rightPage } = pageStateRef.current;
        setPageMaterialTex(leftPageMat, textureCache.get(leftPage));
        setPageMaterialTex(
          rightPageMat,
          rightPage ? textureCache.get(rightPage) : null,
        );
      }
    };

    const fitCameraToBook = () => {
      const aspect = Math.max(0.4, camera.aspect);
      const vFovRad = THREE.MathUtils.degToRad(camera.fov);
      const totalW = dims.pageWidth * 2 + dims.coverOverhangX * 2 + 0.36;
      const totalH = dims.pageHeight + dims.coverOverhangZ * 2 + 0.34;
      const distH = (totalH * 0.5) / Math.tan(vFovRad * 0.5);
      const distW = (totalW * 0.5) / (Math.tan(vFovRad * 0.5) * aspect);
      const baseDist = Math.max(distH, distW) * 1.07;

      const dist = baseDist / camState.zoom;
      const pitchAngle = THREE.MathUtils.degToRad(
        clampNumber(16.5 + camState.tiltY * 14, 5, 34),
      );
      const yawAngle = THREE.MathUtils.degToRad(
        clampNumber(camState.tiltX * 14, -18, 18),
      );

      const camY = dist * Math.cos(pitchAngle);
      const horiz = dist * Math.sin(pitchAngle);
      const camX = camState.panX + horiz * Math.sin(yawAngle);
      const camZ = camState.panZ + horiz * Math.cos(yawAngle);

      camera.position.set(camX, camY, camZ);
      camera.lookAt(camState.panX, 0.08, camState.panZ + 0.04);
    };

    // Inspect real PDF page 1 aspect ratio asynchronously to sculpt true book dimensions
    void pdf
      .getPage(1)
      .then((firstPage) => {
        if (disposed) return;
        const vp = firstPage.getViewport({ scale: 1 });
        if (vp.width > 0 && vp.height > 0) {
          dims = computeBookDimensions(vp.width / vp.height, pageCount);
          rebuildBookShell();
          rebuildPagesForThickness(pageStateRef.current.leftPage);
          fitCameraToBook();
          requestRender();
        }
      })
      .catch(() => {
        // Keep default textbook aspect ratio
      });

    prefetchAround(pageStateRef.current.leftPage);
    assignTexturesForCurrentState();
    fitCameraToBook();

    const startAnimatedTurn = (dir: 'next' | 'prev') => {
      const { leftPage, pageCount: total } = pageStateRef.current;
      if (dir === 'next' && leftPage + 2 > total) return;
      if (dir === 'prev' && leftPage <= 1) return;

      // If a flip is already mid-flight, queue the follow-up turn & speed up current flip cleanly
      if (turnState) {
        queuedTurnDir = dir;
        if (turnState.target === null) {
          turnState.target = dir === 'next' ? 1 : 0;
        }
        requestRender();
        return;
      }

      hoverPeekSide = null;
      hoverPeekAmount = 0;
      const commitLeftPage =
        dir === 'next' ? leftPage + 2 : Math.max(1, leftPage - 2);
      turnState = {
        dir,
        progress: dir === 'next' ? 0.002 : 0.998,
        target: dir === 'next' ? 1 : 0,
        commitLeftPage,
        baseLeft: leftPage,
        cornerBias: dir === 'next' ? 0.28 : -0.22,
      };
      prefetchAround(commitLeftPage);
      assignTexturesForCurrentState();
      turnFrontMesh.visible = true;
      turnBackMesh.visible = true;
      requestRender();
    };

    // Expose imperative controls for React toolbar & prop synchronization
    controlsRef.current = {
      triggerTurn: startAnimatedTurn,
      adjustZoom: (delta) => {
        camState.targetZoom = clampNumber(
          camState.targetZoom + delta,
          0.85,
          2.6,
        );
        if (camState.targetZoom <= 1.04) {
          camState.targetPanX = 0;
          camState.targetPanZ = 0;
        }
        setZoomPercent(Math.round(camState.targetZoom * 100));
        prefetchAround(pageStateRef.current.leftPage);
        requestRender();
      },
      resetCamera: () => {
        camState.targetZoom = 1;
        camState.targetPanX = 0;
        camState.targetPanZ = 0;
        camState.targetTiltX = 0;
        camState.targetTiltY = 0;
        setZoomPercent(100);
        requestRender();
      },
      applyLighting: (preset) => {
        const nextCfg = getFolioLightingConfig(preset);
        scene.background = new THREE.Color(nextCfg.backgroundHex);
        deskLampLight.color.copy(nextCfg.lampColor);
        ambientLight.intensity =
          preset === 'night' ? 0.56 : preset === 'daylight' ? 0.86 : 0.72;
        deskLampLight.intensity =
          preset === 'night' ? 1.42 : preset === 'daylight' ? 1.05 : 1.25;

        deskTexture?.dispose();
        deskTexture = createDeskSurfaceTexture(preset);
        deskMat.map = deskTexture ?? null;
        deskMat.color.set(deskTexture ? '#ffffff' : nextCfg.backgroundHex);
        deskMat.needsUpdate = true;

        pageEdgeTex?.dispose();
        pageEdgeTex = createPageEdgeTexture(
          nextCfg.paperEdgeHex,
          nextCfg.paperEdgeShadowHex,
        );
        pageEdgeMat.map = pageEdgeTex ?? null;
        pageEdgeMat.color.set(pageEdgeTex ? '#ffffff' : nextCfg.paperEdgeHex);
        pageEdgeMat.needsUpdate = true;

        applyLightingToPageMaterial(leftPageMat, nextCfg);
        applyLightingToPageMaterial(rightPageMat, nextCfg);
        applyLightingToPageMaterial(turnFrontMat, nextCfg);
        applyLightingToPageMaterial(turnBackMat, nextCfg);
        requestRender();
      },
      syncSpread: (leftPage) => {
        if (!turnState) {
          rebuildPagesForThickness(leftPage);
          prefetchAround(leftPage);
          assignTexturesForCurrentState();
          requestRender();
        }
      },
    };

    // Pointer interaction: interactive page-corner drag with inertia, hover corner peek, click-to-flip, pan, tilt
    let pointerMode: 'none' | 'turn' | 'pan' | 'tilt' = 'none';
    let downX = 0;
    let lastX = 0;
    let lastY = 0;
    let movedPx = 0;
    let dragSide: 'left' | 'right' = 'right';
    let dragVelocity = 0; // progress units per second (positive = flipping right->left)
    let lastMoveTime = 0;
    let lastDragProgress = 0;

    const updateCornerHover = (event: PointerEvent) => {
      if (turnState || pointerMode !== 'none' || camState.targetZoom > 1.18) {
        if (hoverPeekSide !== null) {
          hoverPeekSide = null;
          requestRender();
        }
        return;
      }
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const relX = (event.clientX - rect.left) / rect.width;
      const relY = (event.clientY - rect.top) / rect.height;
      const { leftPage, pageCount: total } = pageStateRef.current;

      let nextHover: 'left' | 'right' | null = null;
      if (relX > 0.72 && relY > 0.58 && leftPage + 2 <= total) {
        nextHover = 'right';
      } else if (relX < 0.28 && relY > 0.58 && leftPage > 1) {
        nextHover = 'left';
      }
      if (nextHover !== hoverPeekSide) {
        hoverPeekSide = nextHover;
        renderer.domElement.style.cursor = nextHover ? 'pointer' : 'grab';
        if (nextHover) {
          const destLeft =
            nextHover === 'right' ? leftPage + 2 : Math.max(1, leftPage - 2);
          prefetchAround(destLeft);
        }
        requestRender();
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      downX = event.clientX;
      lastX = event.clientX;
      lastY = event.clientY;
      lastMoveTime = performance.now();
      dragVelocity = 0;
      movedPx = 0;
      renderer.domElement.setPointerCapture(event.pointerId);

      // Right-button or Shift+drag smoothly tilts camera angle to inspect hardcover 3D craft
      if (event.button === 2 || event.shiftKey) {
        pointerMode = 'tilt';
        return;
      }

      if (event.button !== 0) return;

      const relX = (event.clientX - rect.left) / rect.width;
      const relY = (event.clientY - rect.top) / rect.height;

      // When zoomed in beyond 1.15x, dragging inside the middle pans smoothly across equations/text
      if (camState.targetZoom > 1.15 && relX > 0.16 && relX < 0.84) {
        pointerMode = 'pan';
        return;
      }

      // Click or drag right/left page to initiate physical page curl
      dragSide = relX >= 0.5 ? 'right' : 'left';
      const { leftPage, pageCount: total } = pageStateRef.current;
      const canTurn =
        dragSide === 'right' ? leftPage + 2 <= total : leftPage > 1;
      if (!canTurn) {
        pointerMode = camState.targetZoom > 1.05 ? 'pan' : 'none';
        return;
      }

      // Seamlessly inherit active hover corner-peek amount so grabbing the curled corner never jumps
      const startProgress =
        dragSide === 'right'
          ? Math.max(0.01, hoverPeekSide === 'right' ? hoverPeekAmount : 0.01)
          : Math.min(
              0.99,
              hoverPeekSide === 'left' ? 1 - hoverPeekAmount : 0.99,
            );
      hoverPeekSide = null;
      hoverPeekAmount = 0;
      queuedTurnDir = null;

      pointerMode = 'turn';
      const cornerBias = clampNumber((relY - 0.45) * 0.85, -0.36, 0.36);
      lastDragProgress = startProgress;
      turnState = {
        dir: dragSide === 'right' ? 'next' : 'prev',
        progress: startProgress,
        target: null,
        commitLeftPage: null,
        baseLeft: leftPage,
        cornerBias,
      };
      const destLeft =
        dragSide === 'right' ? leftPage + 2 : Math.max(1, leftPage - 2);
      prefetchAround(destLeft);
      assignTexturesForCurrentState();
      turnFrontMesh.visible = true;
      turnBackMesh.visible = true;
      setHintDismissed(true);
      requestRender();
    };

    const onPointerMove = (event: PointerEvent) => {
      if (pointerMode === 'none') {
        updateCornerHover(event);
        return;
      }
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;
      movedPx += Math.hypot(dx, dy);

      if (pointerMode === 'tilt') {
        camState.targetTiltX = clampNumber(
          camState.targetTiltX + dx * 0.0045,
          -1,
          1,
        );
        camState.targetTiltY = clampNumber(
          camState.targetTiltY + dy * 0.0045,
          -0.8,
          1,
        );
        requestRender();
        return;
      }

      if (pointerMode === 'pan') {
        const panScale = 0.0052 / Math.max(1, camState.zoom);
        const maxPanX = dims.pageWidth * (camState.zoom - 0.85) * 0.65;
        const maxPanZ = dims.pageHeight * (camState.zoom - 0.85) * 0.42;
        camState.targetPanX = clampNumber(
          camState.targetPanX - dx * panScale,
          -maxPanX,
          maxPanX,
        );
        camState.targetPanZ = clampNumber(
          camState.targetPanZ - dy * panScale,
          -maxPanZ,
          maxPanZ,
        );
        requestRender();
        return;
      }

      if (pointerMode === 'turn' && turnState) {
        const now = performance.now();
        const dtSec = Math.max(0.008, (now - lastMoveTime) / 1000);
        lastMoveTime = now;

        const rect = renderer.domElement.getBoundingClientRect();
        const span = Math.max(180, rect.width * 0.52);
        const deltaProgress = (downX - event.clientX) / span;
        const nextProgress =
          turnState.dir === 'next'
            ? clampNumber(deltaProgress, 0.005, 0.995)
            : clampNumber(1 + deltaProgress, 0.005, 0.995);

        const instVel = (nextProgress - lastDragProgress) / dtSec;
        dragVelocity = dragVelocity * 0.45 + instVel * 0.55;
        lastDragProgress = nextProgress;
        turnState.progress = nextProgress;
        requestRender();
      }
    };

    const onPointerLeave = () => {
      if (hoverPeekSide !== null) {
        hoverPeekSide = null;
        renderer.domElement.style.cursor = 'grab';
        requestRender();
      }
    };

    const finishPointer = (event: PointerEvent) => {
      if (pointerMode === 'none') return;
      try {
        renderer.domElement.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore if capture was already released
      }

      if (pointerMode === 'turn' && turnState) {
        const isQuickClick = movedPx < 9;
        const { leftPage, pageCount: total } = pageStateRef.current;
        const shouldCommit = computeTurnCommitDecision(
          turnState.dir,
          turnState.progress,
          dragVelocity,
          isQuickClick,
        );

        if (turnState.dir === 'next') {
          turnState.target = shouldCommit ? 1 : 0;
          turnState.commitLeftPage =
            shouldCommit && leftPage + 2 <= total ? leftPage + 2 : null;
        } else {
          turnState.target = shouldCommit ? 0 : 1;
          turnState.commitLeftPage =
            shouldCommit && leftPage > 1 ? Math.max(1, leftPage - 2) : null;
        }
        requestRender();
      }
      pointerMode = 'none';
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const step = event.deltaY < 0 ? 0.14 : -0.14;
      controlsRef.current?.adjustZoom(step);
    };

    const onDoubleClick = () => {
      if (camState.targetZoom > 1.2) {
        controlsRef.current?.resetCamera();
      } else {
        camState.targetZoom = 1.65;
        setZoomPercent(165);
        prefetchAround(pageStateRef.current.leftPage);
        requestRender();
      }
    };

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('pointerup', finishPointer);
    renderer.domElement.addEventListener('pointercancel', finishPointer);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    renderer.domElement.addEventListener('dblclick', onDoubleClick);
    renderer.domElement.addEventListener('contextmenu', onContextMenu);

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !host) return;
      const nextW = Math.max(320, host.clientWidth);
      const nextH = Math.max(240, host.clientHeight);
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH, false);
      fitCameraToBook();
      requestRender();
    });
    resizeObserver.observe(host);

    let lastTime = performance.now();

    const frame = (now: number) => {
      rafId = 0;
      if (disposed) return;
      if (suspendedRef.current) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      let keepAnimating = false;

      // Smooth damped camera zoom, pan & desk tilt
      const lerpAlpha = 1 - Math.exp(-11 * dt);
      const camDelta =
        Math.abs(camState.targetZoom - camState.zoom) +
        Math.abs(camState.targetPanX - camState.panX) +
        Math.abs(camState.targetPanZ - camState.panZ) +
        Math.abs(camState.targetTiltX - camState.tiltX) +
        Math.abs(camState.targetTiltY - camState.tiltY);

      if (camDelta > 0.0008) {
        camState.zoom += (camState.targetZoom - camState.zoom) * lerpAlpha;
        camState.panX += (camState.targetPanX - camState.panX) * lerpAlpha;
        camState.panZ += (camState.targetPanZ - camState.panZ) * lerpAlpha;
        camState.tiltX += (camState.targetTiltX - camState.tiltX) * lerpAlpha;
        camState.tiltY += (camState.targetTiltY - camState.tiltY) * lerpAlpha;
        fitCameraToBook();
        keepAnimating = true;
      }

      // Physical page-curl progression, hover corner-peek & dynamic cast shadow across underlying spread
      if (turnState) {
        if (turnState.target !== null) {
          const baseSpeed = queuedTurnDir ? 4.4 : 2.55; // brisk handoff when rapid-turning
          const diff = turnState.target - turnState.progress;
          if (Math.abs(diff) <= dt * baseSpeed * 0.85) {
            const committed = turnState.commitLeftPage;
            const finishedDir = turnState.dir;
            turnState = null;
            turnFrontMesh.visible = false;
            turnBackMesh.visible = false;
            leftPageMat.uniforms.uTurnShadow.value = 0;
            rightPageMat.uniforms.uTurnShadow.value = 0;
            turnFrontMat.uniforms.uTurnProgress.value = 0;
            turnBackMat.uniforms.uTurnProgress.value = 0;

            if (committed !== null) {
              pageStateRef.current = {
                ...pageStateRef.current,
                leftPage: committed,
                rightPage:
                  committed + 1 <= pageStateRef.current.pageCount
                    ? committed + 1
                    : null,
              };
              rebuildPagesForThickness(committed);
              assignTexturesForCurrentState();
              onPageChangeRef.current(committed);
              // Kick subtle physical book-breathing settle pulse
              settleTimer = 0.22;
              settleDirSign = finishedDir === 'next' ? 1 : -1;
              keepAnimating = true;
            } else {
              assignTexturesForCurrentState();
            }

            // Seamlessly fire queued follow-up turn if user tapped rapidly
            if (queuedTurnDir) {
              const nextDir = queuedTurnDir;
              queuedTurnDir = null;
              startAnimatedTurn(nextDir);
              keepAnimating = true;
            }
          } else {
            // Natural ease-out acceleration as the page clears the apex
            const apexBoost =
              0.68 + 0.72 * Math.sin(Math.PI * turnState.progress);
            const step = Math.sign(diff) * dt * baseSpeed * apexBoost;
            turnState.progress = clampNumber(turnState.progress + step, 0, 1);
            keepAnimating = true;
          }
        }

        if (turnState) {
          deformTurningPageGeometry(
            turnFrontGeo,
            'front',
            turnState.progress,
            dims.pageWidth,
            dims.pageHeight,
            currentThickness.leftThickness,
            currentThickness.rightThickness,
            dims.spineHalfGap,
            turnState.cornerBias,
          );
          deformTurningPageGeometry(
            turnBackGeo,
            'back',
            turnState.progress,
            dims.pageWidth,
            dims.pageHeight,
            currentThickness.leftThickness,
            currentThickness.rightThickness,
            dims.spineHalfGap,
            turnState.cornerBias,
          );
          turnFrontMat.uniforms.uTurnProgress.value = turnState.progress;
          turnBackMat.uniforms.uTurnProgress.value = turnState.progress;

          // Modulated soft shadow band cast beneath the flying leaf onto both open pages
          const sp = computeTurnShadowProfile(turnState.progress);
          rightPageMat.uniforms.uTurnShadow.value = sp.rightStrength;
          rightPageMat.uniforms.uTurnShadowPos.value = sp.rightPos;
          rightPageMat.uniforms.uTurnShadowWidth.value = sp.rightWidth;
          leftPageMat.uniforms.uTurnShadow.value = sp.leftStrength;
          leftPageMat.uniforms.uTurnShadowPos.value = sp.leftPos;
          leftPageMat.uniforms.uTurnShadowWidth.value = sp.leftWidth;

          // Barely perceptible physical weight shift as the leaf sweeps across the spine
          const weightShift = Math.sin(Math.PI * turnState.progress) * 0.008;
          bookGroup.rotation.z =
            (turnState.progress - 0.5) *
            -0.008 *
            Math.sin(Math.PI * turnState.progress);
          bookGroup.position.y = weightShift;
        } else {
          bookGroup.rotation.z = 0;
          bookGroup.position.y = 0;
        }
      } else {
        // Gentle hover corner-peek lifts just the bottom outer corner to invite page turning
        const targetPeek = hoverPeekSide ? 0.072 : 0;
        if (Math.abs(targetPeek - hoverPeekAmount) > 0.0008) {
          hoverPeekAmount +=
            (targetPeek - hoverPeekAmount) * (1 - Math.exp(-13 * dt));
          keepAnimating = true;
        } else {
          hoverPeekAmount = targetPeek;
        }

        if (hoverPeekAmount > 0.002 && hoverPeekSide) {
          const { leftPage, rightPage } = pageStateRef.current;
          const total = pageStateRef.current.pageCount;
          if (hoverPeekSide === 'right') {
            const nextL = leftPage + 2 <= total ? leftPage + 2 : null;
            setPageMaterialTex(
              turnFrontMat,
              rightPage ? textureCache.get(rightPage) : null,
            );
            setPageMaterialTex(
              turnBackMat,
              nextL ? textureCache.get(nextL) : null,
            );
            const p = hoverPeekAmount;
            deformTurningPageGeometry(
              turnFrontGeo,
              'front',
              p,
              dims.pageWidth,
              dims.pageHeight,
              currentThickness.leftThickness,
              currentThickness.rightThickness,
              dims.spineHalfGap,
              0.36,
            );
            deformTurningPageGeometry(
              turnBackGeo,
              'back',
              p,
              dims.pageWidth,
              dims.pageHeight,
              currentThickness.leftThickness,
              currentThickness.rightThickness,
              dims.spineHalfGap,
              0.36,
            );
            turnFrontMat.uniforms.uTurnProgress.value = p;
            turnBackMat.uniforms.uTurnProgress.value = p;
            rightPageMat.uniforms.uTurnShadow.value = p * 2.4;
            rightPageMat.uniforms.uTurnShadowPos.value = 0.88;
            rightPageMat.uniforms.uTurnShadowWidth.value = 0.14;
            leftPageMat.uniforms.uTurnShadow.value = 0;
          } else {
            const prevR = leftPage - 1 >= 1 ? leftPage - 1 : null;
            setPageMaterialTex(
              turnFrontMat,
              prevR ? textureCache.get(prevR) : null,
            );
            setPageMaterialTex(turnBackMat, textureCache.get(leftPage));
            const p = 1 - hoverPeekAmount;
            deformTurningPageGeometry(
              turnFrontGeo,
              'front',
              p,
              dims.pageWidth,
              dims.pageHeight,
              currentThickness.leftThickness,
              currentThickness.rightThickness,
              dims.spineHalfGap,
              -0.36,
            );
            deformTurningPageGeometry(
              turnBackGeo,
              'back',
              p,
              dims.pageWidth,
              dims.pageHeight,
              currentThickness.leftThickness,
              currentThickness.rightThickness,
              dims.spineHalfGap,
              -0.36,
            );
            turnFrontMat.uniforms.uTurnProgress.value = p;
            turnBackMat.uniforms.uTurnProgress.value = p;
            leftPageMat.uniforms.uTurnShadow.value = hoverPeekAmount * 2.4;
            leftPageMat.uniforms.uTurnShadowPos.value = 0.88;
            leftPageMat.uniforms.uTurnShadowWidth.value = 0.14;
            rightPageMat.uniforms.uTurnShadow.value = 0;
          }
          turnFrontMesh.visible = true;
          turnBackMesh.visible = true;
        } else {
          turnFrontMesh.visible = false;
          turnBackMesh.visible = false;
          leftPageMat.uniforms.uTurnShadow.value = 0;
          rightPageMat.uniforms.uTurnShadow.value = 0;
          turnFrontMat.uniforms.uTurnProgress.value = 0;
          turnBackMat.uniforms.uTurnProgress.value = 0;
        }

        // Brief damped physical settle on the hardcover body right after page landing
        if (settleTimer > 0) {
          settleTimer = Math.max(0, settleTimer - dt);
          const norm = settleTimer / 0.22;
          const wave = Math.sin(norm * Math.PI * 2.0) * norm * norm;
          bookGroup.rotation.z = wave * 0.0045 * settleDirSign;
          bookGroup.position.y = Math.abs(wave) * 0.0025;
          keepAnimating = true;
        } else {
          bookGroup.rotation.z = 0;
          bookGroup.position.y = 0;
        }
      }

      if (dirty || keepAnimating) {
        renderer.render(scene, camera);
        dirty = false;
      }

      if (keepAnimating) {
        rafId = window.requestAnimationFrame(frame);
      }
    };

    requestRender();

    return () => {
      disposed = true;
      controlsRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();

      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('pointerup', finishPointer);
      renderer.domElement.removeEventListener('pointercancel', finishPointer);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('dblclick', onDoubleClick);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);

      textureCache.dispose();
      deskTexture?.dispose();
      contactShadowTex.dispose();
      clothTex?.dispose();
      headbandTex?.dispose();
      pageEdgeTex?.dispose();

      deskMesh.geometry.dispose();
      deskMat.dispose();
      contactShadowMesh.geometry.dispose();
      contactShadowMat.dispose();
      rightCastShadowMesh.geometry.dispose();
      rightCastShadowMat.dispose();
      leftBoardMesh.geometry.dispose();
      rightBoardMesh.geometry.dispose();
      spineBridgeMesh.geometry.dispose();
      leftEndpaperMesh.geometry.dispose();
      rightEndpaperMesh.geometry.dispose();
      clothMat.dispose();
      endpaperMat.dispose();
      gutterLinerMesh.geometry.dispose();
      gutterLinerMat.dispose();
      topHeadbandMesh.geometry.dispose();
      bottomHeadbandMesh.geometry.dispose();
      headbandMat.dispose();
      leftBlockMesh.geometry.dispose();
      rightBlockMesh.geometry.dispose();
      pageEdgeMat.dispose();
      leftPageGeo.dispose();
      rightPageGeo.dispose();
      leftPageMat.dispose();
      rightPageMat.dispose();
      turnFrontGeo.dispose();
      turnBackGeo.dispose();
      turnFrontMat.dispose();
      turnBackMat.dispose();

      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [pdf, pageCount, clothPalette.cloth, clothPalette.clothDeep]);

  // Keep 3D book synchronized when page changes externally (outline jump, search, toolbar input)
  useEffect(() => {
    controlsRef.current?.syncSpread(currentLeftPage, currentRightPage);
  }, [currentLeftPage, currentRightPage]);

  // Keyboard navigation while inside 3D hardcover view
  useEffect(() => {
    if (suspended) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        controlsRef.current?.triggerTurn('next');
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        controlsRef.current?.triggerTurn('prev');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [suspended]);

  const spreadLabel = currentRightPage
    ? `P.${currentLeftPage}–${currentRightPage} / ${pageCount}`
    : `P.${currentLeftPage} / ${pageCount}`;

  return (
    <div
      className="folio-3d-stage"
      data-lighting={lightingPreset}
      aria-label={`3D 精装阅读：${bookTitle}`}
    >
      <div className="folio-3d-canvas-host" ref={hostRef} />

      {!hintDismissed && (
        <div className="folio-3d-gesture-hint" role="note">
          <span>单击或拖拽页边翻页 · 滚轮缩放 · 右键微调视角</span>
          <button
            type="button"
            aria-label="关闭操作提示"
            onClick={() => setHintDismissed(true)}
          >
            ×
          </button>
        </div>
      )}

      <div
        className="folio-3d-dock"
        role="toolbar"
        aria-label="3D 精装书桌控制"
      >
        <div className="folio-3d-dock-group" role="group" aria-label="书桌光照">
          {(['lamp', 'daylight', 'night'] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              className={`folio-3d-dock-btn${lightingPreset === preset ? ' is-active' : ''}`}
              aria-pressed={lightingPreset === preset}
              onClick={() => selectLighting(preset)}
            >
              {preset === 'lamp'
                ? '暖台灯'
                : preset === 'daylight'
                  ? '日光桌'
                  : '深夜桌'}
            </button>
          ))}
        </div>

        <span className="folio-3d-dock-sep" aria-hidden="true" />

        <div className="folio-3d-dock-group" role="group" aria-label="翻页控制">
          <button
            type="button"
            className="folio-3d-dock-btn is-icon"
            disabled={!canGoPrev}
            aria-label="上一跨页"
            title="上一跨页 (←)"
            onClick={() => controlsRef.current?.triggerTurn('prev')}
          >
            ‹
          </button>
          <span className="folio-3d-dock-readout">{spreadLabel}</span>
          <button
            type="button"
            className="folio-3d-dock-btn is-icon"
            disabled={!canGoNext}
            aria-label="下一跨页"
            title="下一跨页 (→)"
            onClick={() => controlsRef.current?.triggerTurn('next')}
          >
            ›
          </button>
        </div>

        <span className="folio-3d-dock-sep" aria-hidden="true" />

        <div
          className="folio-3d-dock-group"
          role="group"
          aria-label="视角与缩放"
        >
          <button
            type="button"
            className="folio-3d-dock-btn is-icon"
            aria-label="缩小书本"
            onClick={() => controlsRef.current?.adjustZoom(-0.18)}
          >
            −
          </button>
          <button
            type="button"
            className="folio-3d-dock-btn is-zoom"
            title="双击或点击重置视角与缩放"
            onClick={() => controlsRef.current?.resetCamera()}
          >
            {zoomPercent}%
          </button>
          <button
            type="button"
            className="folio-3d-dock-btn is-icon"
            aria-label="放大书本"
            onClick={() => controlsRef.current?.adjustZoom(0.18)}
          >
            +
          </button>
        </div>

        <span className="folio-3d-dock-sep" aria-hidden="true" />

        <button
          type="button"
          className="folio-3d-dock-btn is-exit"
          title="切回平铺双页模式（支持划词标注与双语翻译）"
          onClick={onExitFolioMode}
        >
          平铺双页
        </button>
      </div>
    </div>
  );
}

export default FolioPdfBook3D;
