import { memo, useEffect, useRef, useState } from 'react';
import { THEME_PALETTE_CHANGED_EVENT } from '../../ui/theme-engine';
import type { AsciiWorldPalette } from './seamind-ascii-scene';
import type { DitherSceneConfig } from './seamind-dither-engine';
import { SeamindDitherWorld } from './SeamindDitherWorld';
import type {
  Rio3DWorldHandle,
  RioCameraPreset,
} from './seamind-rio-3d-engine';
import type { RioLodMetrics } from './seamind-rio-3d-geometry';

export interface SeamindRio3DWorldProps {
  active: boolean;
  config: DitherSceneConfig;
  readPalette: (el: HTMLElement) => AsciiWorldPalette;
  className?: string;
}

const INTERACTIVE_SELECTOR = [
  '.ag-composer-shell',
  '.ag-more-menu',
  '.ag-context-picker',
  '.t-agent-model-popover',
  '.ag-autocomplete',
  '.ag-rio-hud',
  'button',
  'input',
  'textarea',
  'a',
  '[contenteditable]',
  '[role="button"]',
].join(', ');

const LOD_LABELS = ['全景 LOD0', '街区 LOD1', '精模 LOD2'] as const;

export const SeamindRio3DWorld = memo(function SeamindRio3DWorld({
  active,
  config,
  readPalette,
  className = '',
}: SeamindRio3DWorldProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Rio3DWorldHandle | null>(null);
  const requestRenderRef = useRef<(() => void) | null>(null);
  const readPaletteRef = useRef(readPalette);
  readPaletteRef.current = readPalette;
  const configRef = useRef(config);
  configRef.current = config;

  const [webglFailed, setWebglFailed] = useState(false);
  const [activeView, setActiveView] = useState<RioCameraPreset>('overview');
  const [metrics, setMetrics] = useState<RioLodMetrics>({
    tier: 0,
    zoomFactor: 1,
    activeChunks: 6,
    totalChunks: 6,
    renderedInstances: 0,
  });

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!active || webglFailed || !host || !canvas) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const stage = host.parentElement ?? host;
    let disposed = false;
    let engine: Rio3DWorldHandle | null = null;
    let palette = readPaletteRef.current(host);
    let raf = 0;
    let startMs = performance.now();
    let lastHudUpdate = 0;
    let typingTimer = 0;
    let dirty = true;

    const pointer = { u: 0.5, v: 0.5, strength: 0 };
    const targetPointer = { u: 0.5, v: 0.5, strength: 0 };
    let activeRipple: { u: number; v: number; at: number } | null = null;
    let dragState: { id: number; x: number; y: number; moved: boolean } | null =
      null;

    const stopLoop = () => {
      if (raf) {
        window.cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const needsFrames = () => {
      if (document.hidden || typingTimer || !engine) return false;
      if (dirty || engine.isMoving()) return true;
      if (!motionQuery.matches && configRef.current.animated) return true;
      if (pointer.strength > 0.015 || targetPointer.strength > 0.015)
        return true;
      if (activeRipple !== null) return true;
      return false;
    };

    const schedule = () => {
      if (!disposed && !raf && !document.hidden) {
        raf = window.requestAnimationFrame(tick);
      }
    };

    requestRenderRef.current = () => {
      dirty = true;
      schedule();
    };

    const tick = (now: number) => {
      raf = 0;
      if (disposed || document.hidden || !engine) return;

      pointer.u += (targetPointer.u - pointer.u) * 0.28;
      pointer.v += (targetPointer.v - pointer.v) * 0.28;
      pointer.strength += (targetPointer.strength - pointer.strength) * 0.22;
      if (pointer.strength < 0.008 && targetPointer.strength === 0) {
        pointer.strength = 0;
      }

      let rippleParam: { u: number; v: number; age: number } | null = null;
      if (activeRipple) {
        const age = (now - activeRipple.at) / 1400;
        if (age >= 1) {
          activeRipple = null;
        } else {
          rippleParam = { u: activeRipple.u, v: activeRipple.v, age };
        }
      }

      const timeSec = (now - startMs) * 0.001;
      const nextMetrics = engine.render(
        timeSec,
        palette,
        {
          ...configRef.current,
          animated: !motionQuery.matches && configRef.current.animated,
        },
        pointer,
        rippleParam,
      );
      dirty = false;

      if (now - lastHudUpdate > 140) {
        lastHudUpdate = now;
        setMetrics((prev) =>
          prev.tier === nextMetrics.tier &&
          Math.abs(prev.zoomFactor - nextMetrics.zoomFactor) < 0.05 &&
          prev.activeChunks === nextMetrics.activeChunks &&
          prev.renderedInstances === nextMetrics.renderedInstances
            ? prev
            : nextMetrics,
        );
      }

      if (needsFrames()) schedule();
    };

    const syncSize = () => {
      if (!engine) return;
      const rect = host.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      engine.resize(rect.width, rect.height, configRef.current.grainSize);
      dirty = true;
      schedule();
    };

    const syncPalette = () => {
      palette = readPaletteRef.current(host);
      dirty = true;
      schedule();
    };

    const onWheel = (event: WheelEvent) => {
      const el = event.target as HTMLElement | null;
      if (el?.closest(INTERACTIVE_SELECTOR)) return;
      if (!engine) return;
      event.preventDefault();
      const rect = host.getBoundingClientRect();
      const u = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0.5;
      const v =
        rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5;
      engine.zoomBy(event.deltaY, u, v);
      dirty = true;
      schedule();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !engine) return;
      const el = event.target as HTMLElement | null;
      if (el?.closest(INTERACTIVE_SELECTOR)) return;
      dragState = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        moved: false,
      };
    };

    const onPointerMove = (event: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        targetPointer.u = (event.clientX - rect.left) / rect.width;
        targetPointer.v = (event.clientY - rect.top) / rect.height;
        targetPointer.strength = 1;
      }
      if (dragState && dragState.id === event.pointerId && engine) {
        const dx = event.clientX - dragState.x;
        const dy = event.clientY - dragState.y;
        if (Math.hypot(dx, dy) > 3) dragState.moved = true;
        if (dragState.moved) {
          engine.orbitBy(
            dx / Math.max(1, rect.width),
            dy / Math.max(1, rect.height),
          );
          dragState.x = event.clientX;
          dragState.y = event.clientY;
          dirty = true;
        }
      }
      schedule();
    };

    const onPointerUp = (event: PointerEvent) => {
      if (!dragState || dragState.id !== event.pointerId) return;
      const wasDrag = dragState.moved;
      dragState = null;
      if (!wasDrag) {
        const rect = host.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          activeRipple = {
            u: (event.clientX - rect.left) / rect.width,
            v: (event.clientY - rect.top) / rect.height,
            at: performance.now(),
          };
          schedule();
        }
      }
    };

    const onPointerLeave = () => {
      targetPointer.strength = 0;
      dragState = null;
      schedule();
    };

    const onDoubleClick = (event: MouseEvent) => {
      const el = event.target as HTMLElement | null;
      if (el?.closest(INTERACTIVE_SELECTOR) || !engine) return;
      engine.focusPreset('overview');
      setActiveView('overview');
      dirty = true;
      schedule();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement | null;
      if (!el?.closest('textarea, input, [contenteditable]')) return;
      if (typingTimer) window.clearTimeout(typingTimer);
      stopLoop();
      typingTimer = window.setTimeout(() => {
        typingTimer = 0;
        if (needsFrames()) schedule();
      }, 360);
    };

    const onVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startMs = performance.now();
        dirty = true;
        schedule();
      }
    };

    const ro = new ResizeObserver(syncSize);
    ro.observe(host);

    const shell = host.closest<HTMLElement>('.app-shell[data-theme]');
    const themeObserver = new MutationObserver(syncPalette);
    if (shell) {
      themeObserver.observe(shell, {
        attributes: true,
        attributeFilter: ['data-theme', 'class', 'style'],
      });
    }

    window.addEventListener(THEME_PALETTE_CHANGED_EVENT, syncPalette);
    document.addEventListener('visibilitychange', onVisibility);
    stage.addEventListener('wheel', onWheel, { passive: false });
    stage.addEventListener('pointerdown', onPointerDown);
    stage.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    stage.addEventListener('pointerleave', onPointerLeave);
    stage.addEventListener('dblclick', onDoubleClick);
    stage.addEventListener('keydown', onKeyDown, true);

    void import('./seamind-rio-3d-engine')
      .then(({ createRio3DWorld }) => {
        if (disposed) return;
        engine = createRio3DWorld(canvas);
        engineRef.current = engine;
        syncSize();
        dirty = true;
        schedule();
      })
      .catch(() => {
        if (!disposed) setWebglFailed(true);
      });

    return () => {
      disposed = true;
      stopLoop();
      if (typingTimer) window.clearTimeout(typingTimer);
      ro.disconnect();
      themeObserver.disconnect();
      window.removeEventListener(THEME_PALETTE_CHANGED_EVENT, syncPalette);
      document.removeEventListener('visibilitychange', onVisibility);
      stage.removeEventListener('wheel', onWheel);
      stage.removeEventListener('pointerdown', onPointerDown);
      stage.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      stage.removeEventListener('pointerleave', onPointerLeave);
      stage.removeEventListener('dblclick', onDoubleClick);
      stage.removeEventListener('keydown', onKeyDown, true);
      engine?.dispose();
      engineRef.current = null;
      requestRenderRef.current = null;
    };
  }, [active, webglFailed]);

  // Re-sync grain size / palette / animation toggle cleanly without recreating WebGL context
  useEffect(() => {
    const host = hostRef.current;
    const engine = engineRef.current;
    if (!host || !engine) return;
    const rect = host.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      engine.resize(rect.width, rect.height, config.grainSize);
    }
    requestRenderRef.current?.();
  }, [config.grainSize, config.colorMode, config.animated]);

  if (!active) return null;
  if (webglFailed) {
    return (
      <SeamindDitherWorld
        active={active}
        config={config}
        readPalette={readPalette}
        className={className}
      />
    );
  }

  const jumpTo = (preset: RioCameraPreset) => {
    setActiveView(preset);
    engineRef.current?.focusPreset(preset);
    requestRenderRef.current?.();
  };

  return (
    <>
      <div
        ref={hostRef}
        className={`ag-ascii-world-backdrop ag-rio-3d-world is-active${className ? ` ${className}` : ''}`}
        data-ascii-renderer="rio-3d"
        aria-hidden="true"
      >
        <canvas ref={canvasRef} className="ag-ascii-world-canvas" />
      </div>
      <div
        className="ag-rio-hud"
        role="group"
        aria-label="里约 3D 视角与 LOD 控制"
      >
        <span
          className="ag-rio-hud-stat"
          title="滚轮缩放探索细节 · 拖拽环绕 · 双击复位"
        >
          {metrics.zoomFactor.toFixed(1)}× · {LOD_LABELS[metrics.tier]}
        </span>
        {(
          [
            ['overview', '全景'],
            ['christ', '基督像'],
            ['sugarloaf', '面包山'],
            ['harbor', '帆船'],
            ['city', '湾岸城'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`ag-rio-hud-btn${activeView === id ? ' is-active' : ''}`}
            onClick={() => jumpTo(id)}
          >
            {label}
          </button>
        ))}
      </div>
    </>
  );
});
