import { memo, useEffect, useRef, useState } from 'react';
import { THEME_PALETTE_CHANGED_EVENT } from '../../ui/theme-engine';
import type { AsciiWorldPalette } from './seamind-ascii-scene';
import type { DitherSceneConfig } from './seamind-dither-engine';
import { SeamindDitherWorld } from './SeamindDitherWorld';
import type {
  Rio3DWorldHandle,
  RioCameraPreset,
  RioWeatherPreset,
} from './seamind-rio-3d-engine';
import {
  readStoredRioWeather,
  RIO_WEATHER_OPTIONS,
  writeStoredRioWeather,
} from './seamind-rio-3d-weather';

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
  const [weather, setWeatherState] = useState<RioWeatherPreset>(() =>
    readStoredRioWeather(),
  );
  const weatherRef = useRef<RioWeatherPreset>(weather);
  weatherRef.current = weather;
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!active || webglFailed || !host || !canvas) return;

    setReady(false);
    delete host.dataset.ready;
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const stage = host.parentElement ?? host;
    let disposed = false;
    let engine: Rio3DWorldHandle | null = null;
    let palette = readPaletteRef.current(host);
    let raf = 0;
    const startMs = performance.now();
    let lastFrame = -100;
    const controller = new AbortController();
    const fail = () => {
      if (!disposed) {
        stopLoop();
        setWebglFailed(true);
      }
    };
    let typingTimer = 0;
    let dirty = true;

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

      if (typingTimer) return;
      const minInterval = engine.isMoving()
        ? 0
        : configRef.current.grainSize === 3
          ? 96
          : weatherRef.current === 'rain' || weatherRef.current === 'storm'
            ? 16
            : 32;
      if (!dirty && now - lastFrame < minInterval) {
        schedule();
        return;
      }
      lastFrame = now;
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
      try {
        engine.render(
          timeSec,
          palette,
          {
            ...configRef.current,
            animated: !motionQuery.matches && configRef.current.animated,
          },
          rippleParam,
        );
      } catch (error) {
        console.error('Rio render failed', error);
        fail();
        return;
      }
      if (!host.dataset.ready) {
        host.dataset.ready = 'true';
        setReady(true);
      }
      dirty = false;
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
      if (!dragState) return;
      const rect = host.getBoundingClientRect();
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
      if (!wasDrag && !motionQuery.matches && configRef.current.animated) {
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
        dirty = true;
        schedule();
      }
    };

    canvas.addEventListener('webglcontextlost', fail);
    motionQuery.addEventListener('change', syncPalette);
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
      .then(async ({ createRio3DWorld }) => {
        if (disposed) return;
        const night =
          configRef.current.colorMode === 'cobalt' ||
          (configRef.current.colorMode === 'theme' && palette.isDark);
        engine = await createRio3DWorld(
          canvas,
          controller.signal,
          () => requestRenderRef.current?.(),
          night,
          weatherRef.current,
        );
        if (disposed) {
          engine.dispose();
          return;
        }
        setActiveView('overview');
        engineRef.current = engine;
        syncSize();
        dirty = true;
        schedule();
      })
      .catch((error) => {
        if (!disposed) {
          console.error('Rio initialization failed', error);
          fail();
        }
      });

    return () => {
      disposed = true;
      controller.abort();
      canvas.removeEventListener('webglcontextlost', fail);
      motionQuery.removeEventListener('change', syncPalette);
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

  const selectWeather = (next: RioWeatherPreset) => {
    if (next === 'storm' && weather === 'storm') {
      engineRef.current?.triggerLightning();
      requestRenderRef.current?.();
      return;
    }
    setWeatherState(next);
    writeStoredRioWeather(next);
    engineRef.current?.setWeather(next);
    requestRenderRef.current?.();
  };

  return (
    <>
      <div
        ref={hostRef}
        className={`ag-ascii-world-backdrop ag-rio-3d-world is-active${className ? ` ${className}` : ''}`}
        data-lighting={config.colorMode}
        data-weather={weather}
        data-ascii-renderer="rio-3d"
        aria-hidden="true"
      >
        <canvas ref={canvasRef} className="ag-ascii-world-canvas" />
      </div>
      <div
        className="ag-rio-hud"
        role="group"
        aria-label="里约 3D 视角与天气"
        title="滚轮缩放 · 拖拽环绕 · 双击复位"
      >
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
            disabled={!ready}
            aria-pressed={activeView === id}
            type="button"
            className={`ag-rio-hud-btn${activeView === id ? ' is-active' : ''}`}
            onClick={() => jumpTo(id)}
          >
            {label}
          </button>
        ))}
        <span className="ag-rio-hud-sep" aria-hidden="true" />
        {RIO_WEATHER_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            disabled={!ready}
            aria-pressed={weather === opt.id}
            type="button"
            title={opt.hint}
            className={`ag-rio-hud-btn ag-rio-weather-btn${weather === opt.id ? ' is-active' : ''}`}
            onClick={() => selectWeather(opt.id)}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </>
  );
});
