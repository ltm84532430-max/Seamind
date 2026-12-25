import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  buildContributionBarLayout,
  computeHeatmapMonthLabels,
  CONTRIBUTION_BAR_BASE_HEIGHT,
  CONTRIBUTION_BAR_STEP,
  type GitHubContributionPalette,
} from './ide-github-model';
import type { IdeGitHubContributionDay } from './ide-types';

export interface IdeGitHubContributions3DProps {
  weeks: readonly (readonly IdeGitHubContributionDay[])[];
  maxDaily: number;
  palette: GitHubContributionPalette;
  resetSignal: number;
  onHoverDay: (day: IdeGitHubContributionDay | null) => void;
  onFallbackTo2D?: () => void;
}

const DEFAULT_CAMERA_TARGET = new THREE.Vector3(0, 0.8, 0.3);
const GROW_DURATION_MS = 460;
const RESET_DURATION_MS = 320;
const GREEN_LEVEL_HEX = ['#9be9a8', '#40c463', '#30a14e', '#216e39'] as const;

interface ThemeColors {
  tray: THREE.Color;
  trayBorder: THREE.Color;
  level0: THREE.Color;
  levels: [THREE.Color, THREE.Color, THREE.Color, THREE.Color];
  axisText: string;
  hoverRing: THREE.Color;
}

function readCssVar(styles: CSSStyleDeclaration, name: string): string {
  return styles.getPropertyValue(name).trim();
}

function parseCssColor(raw: string, fallback: string): THREE.Color {
  const c = new THREE.Color();
  try {
    if (raw) {
      c.set(raw);
      return c;
    }
  } catch {
    // Fallback below if browser returns color-mix()/oklch() format Three cannot parse
  }
  c.set(fallback);
  return c;
}

function resolveThemeColors(
  host: HTMLElement,
  palette: GitHubContributionPalette,
): ThemeColors {
  const styles = getComputedStyle(host);
  const rootStyles = getComputedStyle(document.documentElement);
  const shell = host.closest('.app-shell');
  const themeAttr = shell?.getAttribute('data-theme') ?? 'light';
  const isDark =
    themeAttr === 'dark' || themeAttr === 'navy' || themeAttr === 'purple';

  const getToken = (name: string) =>
    readCssVar(styles, name) || readCssVar(rootStyles, name);

  const canvasBg = parseCssColor(
    getToken('--ui-surface-canvas'),
    isDark ? '#141920' : '#f8f8f5',
  );
  const subtleBg = parseCssColor(
    getToken('--ui-surface-subtle'),
    isDark ? '#202731' : '#ebebea',
  );
  const borderColor = parseCssColor(
    getToken('--ui-border-default'),
    isDark ? '#323c4a' : '#d2d4d0',
  );
  const inkPrimary = parseCssColor(
    getToken('--ui-ink-primary'),
    isDark ? '#e6edf3' : '#1f2328',
  );
  const accentPrimary = parseCssColor(
    getToken('--ui-accent-solid') || getToken('--ui-accent-primary'),
    '#2f7cf6',
  );

  const levels: [THREE.Color, THREE.Color, THREE.Color, THREE.Color] =
    palette === 'accent'
      ? [
          subtleBg.clone().lerp(accentPrimary, 0.28),
          subtleBg.clone().lerp(accentPrimary, 0.52),
          subtleBg.clone().lerp(accentPrimary, 0.78),
          accentPrimary
            .clone()
            .lerp(new THREE.Color(isDark ? '#ffffff' : '#0b1929'), 0.14),
        ]
      : [
          new THREE.Color(GREEN_LEVEL_HEX[0]),
          new THREE.Color(GREEN_LEVEL_HEX[1]),
          new THREE.Color(GREEN_LEVEL_HEX[2]),
          new THREE.Color(GREEN_LEVEL_HEX[3]),
        ];

  const level0 = subtleBg.clone().lerp(canvasBg, isDark ? 0.18 : 0.22);
  const tray = canvasBg.clone().lerp(borderColor, isDark ? 0.24 : 0.18);
  const axisText =
    getToken('--ui-ink-muted') || (isDark ? '#8d96a0' : '#656d76');

  return {
    tray,
    trayBorder: borderColor,
    level0,
    levels,
    axisText,
    hoverRing: inkPrimary,
  };
}

function buildMonthLabelTexture(
  weeks: readonly (readonly IdeGitHubContributionDay[])[],
  gridWidth: number,
  color: string,
): { texture: THREE.CanvasTexture; planeDepth: number } {
  const canvas = document.createElement('canvas');
  const texW = 1536;
  const texH = 96;
  canvas.width = texW;
  canvas.height = texH;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, texW, texH);
    ctx.fillStyle = color;
    ctx.font = '600 34px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    const labels = computeHeatmapMonthLabels(weeks);
    const weekCount = Math.max(1, weeks.length);
    for (const item of labels) {
      const rawX = ((item.weekIndex + 0.5) / weekCount) * texW;
      const halfText = ctx.measureText(item.label).width / 2;
      const x = Math.max(halfText + 4, Math.min(texW - halfText - 4, rawX));
      ctx.fillText(item.label, x, texH / 2);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return { texture, planeDepth: gridWidth * (texH / texW) };
}

export const IdeGitHubContributions3D = memo(function IdeGitHubContributions3D({
  weeks,
  maxDaily,
  palette,
  resetSignal,
  onHoverDay,
  onFallbackTo2D,
}: IdeGitHubContributions3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onHoverDayRef = useRef(onHoverDay);
  const onFallbackRef = useRef(onFallbackTo2D);
  onHoverDayRef.current = onHoverDay;
  onFallbackRef.current = onFallbackTo2D;

  const layout = useMemo(
    () => buildContributionBarLayout(weeks, maxDaily),
    [weeks, maxDaily],
  );

  const stateRef = useRef<{
    applyPalette: (p: GitHubContributionPalette) => void;
    updateData: (nextLayout: typeof layout, nextWeeks: typeof weeks) => void;
    triggerReset: () => void;
  } | null>(null);

  const paletteRef = useRef(palette);
  paletteRef.current = palette;

  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const weeksRef = useRef(weeks);
  weeksRef.current = weeks;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'default',
      });
    } catch {
      onFallbackRef.current?.();
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.domElement.className = 'igh-3d-canvas';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 2, 0.1, 200);
    const defaultCameraPos = new THREE.Vector3(10.5, 21.5, 31.5);
    camera.position.copy(defaultCameraPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(DEFAULT_CAMERA_TARGET);
    controls.enableDamping = true;
    controls.dampingFactor = 0.09;
    controls.enablePan = false;
    controls.minPolarAngle = 0.24;
    controls.maxPolarAngle = Math.PI / 2 - 0.14;
    controls.minDistance = 12;
    controls.maxDistance = 68;
    controls.update();

    // Balanced editorial studio lighting for crisp 3-face shading without shadow-map cost
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x808892, 1.05);
    scene.add(hemiLight);
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.92);
    keyLight.position.set(16, 36, 20);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xffffff, 0.34);
    fillLight.position.set(-22, 14, -14);
    scene.add(fillLight);

    // Base tray and hairline border
    const trayHeight = 0.24;
    const trayGeo = new THREE.BoxGeometry(1, trayHeight, 1);
    const trayMat = new THREE.MeshStandardMaterial({
      roughness: 0.9,
      metalness: 0,
    });
    const trayMesh = new THREE.Mesh(trayGeo, trayMat);
    trayMesh.position.y = -trayHeight / 2;
    scene.add(trayMesh);

    const borderGeo = new THREE.EdgesGeometry(trayGeo);
    const borderMat = new THREE.LineBasicMaterial({
      transparent: true,
      opacity: 0.72,
    });
    const borderLines = new THREE.LineSegments(borderGeo, borderMat);
    borderLines.position.copy(trayMesh.position);
    scene.add(borderLines);

    // Month label plane resting flush in front of the tray
    const labelGeo = new THREE.PlaneGeometry(1, 1);
    labelGeo.rotateX(-Math.PI / 2);
    const labelMat = new THREE.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
    });
    const labelMesh = new THREE.Mesh(labelGeo, labelMat);
    labelMesh.position.y = 0.01;
    scene.add(labelMesh);
    let currentLabelTexture: THREE.CanvasTexture | null = null;

    // Bar geometry translated so scale.y grows cleanly upward from y=0
    const barWidth = CONTRIBUTION_BAR_STEP * 0.78;
    const barGeo = new THREE.BoxGeometry(barWidth, 1, barWidth);
    barGeo.translate(0, 0.5, 0);
    const barMat = new THREE.MeshStandardMaterial({
      roughness: 0.42,
      metalness: 0.04,
    });

    const MAX_INSTANCES = 54 * 7;
    const instancedMesh = new THREE.InstancedMesh(
      barGeo,
      barMat,
      MAX_INSTANCES,
    );
    instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(instancedMesh);

    // Subtle wireframe cap around hovered bar
    const hoverBoxGeo = new THREE.BoxGeometry(
      barWidth * 1.07,
      1,
      barWidth * 1.07,
    ).translate(0, 0.5, 0);
    const hoverEdgesGeo = new THREE.EdgesGeometry(hoverBoxGeo);
    hoverBoxGeo.dispose();
    const hoverEdgesMat = new THREE.LineBasicMaterial({
      transparent: true,
      opacity: 0.9,
    });
    const hoverOutline = new THREE.LineSegments(hoverEdgesGeo, hoverEdgesMat);
    hoverOutline.visible = false;
    scene.add(hoverOutline);

    let themeColors = resolveThemeColors(container, paletteRef.current);
    let activeLayout = layoutRef.current;
    let activeWeeks = weeksRef.current;
    let hoveredIdx = -1;
    let growthStart = performance.now();
    let growthDone = false;
    let resetStart: number | null = null;
    const resetFromPos = new THREE.Vector3();
    const resetFromTarget = new THREE.Vector3();

    const dummy = new THREE.Object3D();
    const tempColor = new THREE.Color();
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2(99, 99);
    let pointerActive = false;
    let rafId = 0;
    let disposed = false;

    const syncTrayAndLabels = () => {
      const padX = 1.4;
      const padZ = 1.25;
      const w = activeLayout.gridWidth + padX;
      const d = activeLayout.gridDepth + padZ;
      trayMesh.scale.set(w, 1, d);
      borderLines.scale.set(w, 1, d);

      if (currentLabelTexture) {
        currentLabelTexture.dispose();
      }
      const built = buildMonthLabelTexture(
        activeWeeks,
        activeLayout.gridWidth,
        themeColors.axisText,
      );
      currentLabelTexture = built.texture;
      labelMesh.scale.set(activeLayout.gridWidth, 1, built.planeDepth);
      labelMesh.position.z =
        activeLayout.gridDepth / 2 + 0.75 + built.planeDepth / 2;
      labelMat.map = currentLabelTexture;
      labelMat.needsUpdate = true;
    };

    const colorForItem = (level: 0 | 1 | 2 | 3 | 4, isHovered: boolean) => {
      const base =
        level === 0 ? themeColors.level0 : themeColors.levels[level - 1];
      tempColor.copy(base);
      if (isHovered) {
        tempColor.lerp(new THREE.Color('#ffffff'), level === 0 ? 0.2 : 0.22);
      }
      return tempColor;
    };

    const applyThemeToScene = () => {
      trayMat.color.copy(themeColors.tray);
      borderMat.color.copy(themeColors.trayBorder);
      hoverEdgesMat.color.copy(themeColors.hoverRing);
      syncTrayAndLabels();
    };

    const updateBarInstances = (progress: number) => {
      const eased = 1 - Math.pow(1 - progress, 3);
      const count = Math.min(MAX_INSTANCES, activeLayout.items.length);
      instancedMesh.count = count;

      for (let i = 0; i < count; i += 1) {
        const item = activeLayout.items[i];
        const h =
          CONTRIBUTION_BAR_BASE_HEIGHT +
          (item.targetHeight - CONTRIBUTION_BAR_BASE_HEIGHT) * eased;
        dummy.position.set(item.x, 0, item.z);
        dummy.scale.set(1, h, 1);
        dummy.updateMatrix();
        instancedMesh.setMatrixAt(i, dummy.matrix);
        instancedMesh.setColorAt(i, colorForItem(item.level, i === hoveredIdx));
      }

      instancedMesh.instanceMatrix.needsUpdate = true;
      if (instancedMesh.instanceColor) {
        instancedMesh.instanceColor.needsUpdate = true;
      }

      if (hoveredIdx >= 0 && hoveredIdx < count) {
        const item = activeLayout.items[hoveredIdx];
        const h =
          CONTRIBUTION_BAR_BASE_HEIGHT +
          (item.targetHeight - CONTRIBUTION_BAR_BASE_HEIGHT) * eased;
        hoverOutline.position.set(item.x, 0, item.z);
        hoverOutline.scale.set(1, h + 0.02, 1);
        hoverOutline.visible = true;
      } else {
        hoverOutline.visible = false;
      }
    };

    const updateHoverHit = () => {
      if (!pointerActive) return;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(instancedMesh, false);
      const nextIdx =
        hits.length > 0 && typeof hits[0].instanceId === 'number'
          ? hits[0].instanceId
          : -1;
      if (nextIdx !== hoveredIdx) {
        hoveredIdx = nextIdx;
        if (hoveredIdx >= 0 && hoveredIdx < activeLayout.items.length) {
          onHoverDayRef.current(activeLayout.items[hoveredIdx].day);
          renderer.domElement.style.cursor = 'pointer';
        } else {
          onHoverDayRef.current(null);
          renderer.domElement.style.cursor = 'grab';
        }
        const progress = growthDone
          ? 1
          : Math.min(1, (performance.now() - growthStart) / GROW_DURATION_MS);
        updateBarInstances(progress);
      }
    };

    const fitCamera = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      // Scale camera distance mildly so narrow split panes never clip left/right weeks
      const aspectFactor =
        camera.aspect < 2.2 ? 2.2 / Math.max(1.1, camera.aspect) : 1;
      defaultCameraPos.set(
        9.0 * aspectFactor,
        18.0 * aspectFactor,
        28.5 * aspectFactor,
      );
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };

    const requestFrame = () => {
      if (disposed || rafId) return;
      rafId = requestAnimationFrame(tick);
    };

    const tick = (now: number) => {
      rafId = 0;
      if (disposed) return;

      let needsMore = false;

      if (!growthDone) {
        const p = Math.min(1, (now - growthStart) / GROW_DURATION_MS);
        updateBarInstances(p);
        if (p < 1) {
          needsMore = true;
        } else {
          growthDone = true;
        }
      }

      if (resetStart !== null) {
        const p = Math.min(1, (now - resetStart) / RESET_DURATION_MS);
        const eased = 1 - Math.pow(1 - p, 3);
        camera.position.lerpVectors(resetFromPos, defaultCameraPos, eased);
        controls.target.lerpVectors(
          resetFromTarget,
          DEFAULT_CAMERA_TARGET,
          eased,
        );
        if (p >= 1) {
          resetStart = null;
        } else {
          needsMore = true;
        }
      }

      if (controls.update()) {
        needsMore = true;
      }

      renderer.render(scene, camera);

      if (needsMore) {
        requestFrame();
      }
    };

    // Pointer & keyboard interaction
    const onPointerMove = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      pointerActive = true;
      updateHoverHit();
      requestFrame();
    };

    const onPointerLeave = () => {
      pointerActive = false;
      if (hoveredIdx !== -1) {
        hoveredIdx = -1;
        onHoverDayRef.current(null);
        renderer.domElement.style.cursor = 'grab';
        updateBarInstances(growthDone ? 1 : 0);
        requestFrame();
      }
    };

    const onDoubleClick = () => {
      resetFromPos.copy(camera.position);
      resetFromTarget.copy(controls.target);
      resetStart = performance.now();
      requestFrame();
    };

    const onContextLost = (event: Event) => {
      event.preventDefault();
      onFallbackRef.current?.();
    };

    const onControlsChange = () => {
      requestFrame();
    };

    controls.addEventListener('change', onControlsChange);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('dblclick', onDoubleClick);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.style.cursor = 'grab';

    fitCamera();
    camera.position.copy(defaultCameraPos);
    controls.update();
    applyThemeToScene();
    updateBarInstances(0);
    requestFrame();

    const ro = new ResizeObserver(() => {
      fitCamera();
      requestFrame();
    });
    ro.observe(container);

    const themeObserver = new MutationObserver(() => {
      themeColors = resolveThemeColors(container, paletteRef.current);
      applyThemeToScene();
      updateBarInstances(growthDone ? 1 : 0);
      requestFrame();
    });
    const shell = container.closest('.app-shell') ?? document.documentElement;
    themeObserver.observe(shell, {
      attributes: true,
      attributeFilter: [
        'data-theme',
        'data-theme-preset',
        'data-theme-base',
        'data-theme-accent',
        'style',
      ],
    });
    if (shell !== document.documentElement) {
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['style', 'data-theme'],
      });
    }

    stateRef.current = {
      applyPalette: (nextPalette) => {
        themeColors = resolveThemeColors(container, nextPalette);
        applyThemeToScene();
        updateBarInstances(growthDone ? 1 : 0);
        requestFrame();
      },
      updateData: (nextLayout, nextWeeks) => {
        activeLayout = nextLayout;
        activeWeeks = nextWeeks;
        hoveredIdx = -1;
        onHoverDayRef.current(null);
        growthStart = performance.now();
        growthDone = false;
        syncTrayAndLabels();
        updateBarInstances(0);
        requestFrame();
      },
      triggerReset: () => {
        resetFromPos.copy(camera.position);
        resetFromTarget.copy(controls.target);
        resetStart = performance.now();
        requestFrame();
      },
    };

    return () => {
      disposed = true;
      stateRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      themeObserver.disconnect();
      controls.removeEventListener('change', onControlsChange);
      controls.dispose();
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('dblclick', onDoubleClick);
      renderer.domElement.removeEventListener(
        'webglcontextlost',
        onContextLost,
      );
      trayGeo.dispose();
      trayMat.dispose();
      borderGeo.dispose();
      borderMat.dispose();
      labelGeo.dispose();
      labelMat.dispose();
      if (currentLabelTexture) currentLabelTexture.dispose();
      barGeo.dispose();
      barMat.dispose();
      hoverEdgesGeo.dispose();
      hoverEdgesMat.dispose();
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    stateRef.current?.updateData(layout, weeks);
  }, [layout, weeks]);

  useEffect(() => {
    stateRef.current?.applyPalette(palette);
  }, [palette]);

  const firstResetRef = useRef(true);
  useEffect(() => {
    if (firstResetRef.current) {
      firstResetRef.current = false;
      return;
    }
    stateRef.current?.triggerReset();
  }, [resetSignal]);

  return (
    <div
      ref={containerRef}
      className="igh-heatmap-3d-wrap"
      role="img"
      aria-label="GitHub 3D 高度柱状贡献图（可拖拽旋转、滚轮缩放、双击复位）"
    />
  );
});
