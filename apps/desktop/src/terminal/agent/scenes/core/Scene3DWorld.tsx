import { afterInteraction } from '../../../../performance/scheduler/interaction-scheduler';
import { frames } from '../../../../performance/scheduler/frame-scheduler';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { THEME_PALETTE_CHANGED_EVENT } from '../../../../ui/theme-engine';
import type { AsciiWorldPalette } from '../../seamind-ascii-scene';
import type { DitherSceneConfig } from '../../seamind-dither-engine';
import { SeamindDitherWorld } from '../../SeamindDitherWorld';
import { DroneHud } from '../los-angeles/drone/DroneHud';
import { flightControls } from '../los-angeles/drone/input';
import { BoatHud, sailingKeys } from '../los-angeles/marine/BoatHud';
import type {
  BoatTelemetry,
  DroneTelemetry,
  SceneMode,
  WorldDefinition,
  WorldHandle,
} from './contracts';

export interface Scene3DWorldProps {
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
  '.ag-boat-hud',
  'button',
  'input',
  'textarea',
  'a',
  '[contenteditable]',
  '[role="button"]',
].join(', ');

export const Scene3DWorld = memo(function Scene3DWorld({
  world,
  active,
  config,
  readPalette,
  className = '',
}: Scene3DWorldProps & { world: WorldDefinition }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<WorldHandle | null>(null);
  const requestRenderRef = useRef<(() => void) | null>(null);
  const readPaletteRef = useRef(readPalette);
  readPaletteRef.current = readPalette;
  const configRef = useRef(config);
  configRef.current = config;

  const [webglFailed, setWebglFailed] = useState(false);
  const [activeView, setActiveView] = useState<string>(
    () => world.readView?.() ?? 'overview',
  );
  const [weather, setWeatherState] = useState<string>(() =>
    world.readWeather(),
  );
  const weatherRef = useRef<string>(weather);
  weatherRef.current = weather;
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<SceneMode>('view');
  const [reduced, setReduced] = useState(false);
  const [drone, setDrone] = useState<DroneTelemetry>();
  const [hidden, setHidden] = useState(false);
  const [locked, setLocked] = useState(false);
  const [boat, setBoat] = useState<BoatTelemetry>();
  const modeRef = useRef<SceneMode>('view');
  const hud = useRef<HTMLDivElement>(null);
  const changeMode = useCallback((next: SceneMode) => {
    if (modeRef.current === next || !engineRef.current?.setMode?.(next)) return;
    if (next === 'drone') {
      setDrone(engineRef.current.flight?.());
      setHidden(false);
      setLocked(false);
    }
    modeRef.current = next;
    setMode(next);
    requestRenderRef.current?.();
  }, []);
  useEffect(() => {
    if (mode === 'cruise' && (!config.animated || reduced)) changeMode('view');
  }, [config.animated, mode, reduced, changeMode]);
  useEffect(() => {
    const stage = hostRef.current?.parentElement;
    if (
      !stage ||
      (mode !== 'drive' && mode !== 'drone') ||
      !active ||
      webglFailed
    )
      return;
    const composer = stage.querySelector<HTMLElement>(
      '.ag-composer-region textarea,textarea.ag-composer-region,.ag-composer-region [contenteditable=true]',
    );
    stage.dataset.harborDrive = mode;
    const unbind =
      mode === 'drone' && engineRef.current
        ? flightControls(
            stage,
            engineRef.current,
            () => changeMode('view'),
            () => setHidden((h) => !h),
            setLocked,
          )
        : undefined;
    hud.current?.focus({ preventScroll: true });
    return () => {
      unbind?.();
      delete stage.dataset.harborDrive;
      if (stage.isConnected && document.hasFocus())
        composer?.focus({ preventScroll: true });
    };
  }, [mode, active, webglFailed, changeMode]);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!active || webglFailed || !host || !canvas) return;

    setReady(false);
    setBoat(undefined);
    setMode('view');
    modeRef.current = 'view';
    delete host.dataset.ready;
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const stage = host.parentElement ?? host;
    setReduced(motionQuery.matches);
    let lastHud = -100,
      paused = false;
    let disposed = false;
    let engine: WorldHandle | null = null;
    let palette = readPaletteRef.current(host);
    let raf = 0;
    const started = performance.now();
    let sceneTime = 0;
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
        frames.cancel(raf);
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
      if (!disposed && !raf && !document.hidden && !paused) {
        raf = frames.request(null, tick, 2);
      }
    };

    requestRenderRef.current = () => {
      dirty = true;
      schedule();
    };

    const unsubscribe = afterInteraction(() => requestRenderRef.current?.());
    const tick = (now: number) => {
      raf = 0;
      if (disposed || document.hidden || !engine) return;

      if (typingTimer) return;
      const minInterval = engine.isMoving()
        ? world.id === 'la'
          ? 15
          : 0
        : configRef.current.grainSize === 3
          ? 96
          : weatherRef.current === 'rain' || weatherRef.current === 'storm'
            ? 16
            : 32;
      if (!dirty && now - lastFrame < minInterval) {
        schedule();
        return;
      }
      if (
        modeRef.current === 'drive' ||
        modeRef.current === 'drone' ||
        (!motionQuery.matches && configRef.current.animated)
      )
        sceneTime += Math.min(100, now - lastFrame) * 0.001;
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

      try {
        engine.render(
          world.id === 'rio' ? (now - started) * 0.001 : sceneTime,
          palette,
          {
            ...configRef.current,
            animated: !motionQuery.matches && configRef.current.animated,
          },
          rippleParam,
        );
      } catch (error) {
        console.error('3D render failed', error);
        fail();
        return;
      }
      if (modeRef.current === 'drone' && now - lastHud >= 70) {
        setDrone(engine.flight?.());
        lastHud = now;
      }
      if (modeRef.current === 'drive' && now - lastHud >= 90) {
        setBoat(engine.telemetry?.());
        lastHud = now;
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
      setReduced(motionQuery.matches);
      palette = readPaletteRef.current(host);
      dirty = true;
      schedule();
    };

    const onWheel = (event: WheelEvent) => {
      const el = event.target as HTMLElement | null;
      if (el?.closest(INTERACTIVE_SELECTOR)) return;
      if (!engine) return;
      if (modeRef.current === 'cruise') changeMode('view');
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
      if (modeRef.current === 'drive' || modeRef.current === 'drone') {
        event.preventDefault();
        hud.current?.focus({ preventScroll: true });
      }
      dragState = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        moved: false,
      };
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!dragState || document.pointerLockElement === stage) return;
      const rect = host.getBoundingClientRect();
      if (dragState && dragState.id === event.pointerId && engine) {
        const dx = event.clientX - dragState.x;
        const dy = event.clientY - dragState.y;
        if (Math.hypot(dx, dy) > 3) dragState.moved = true;
        if (dragState.moved) {
          if (modeRef.current === 'cruise') changeMode('view');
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
      if (
        world.id === 'rio' &&
        !wasDrag &&
        !motionQuery.matches &&
        configRef.current.animated
      ) {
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
      if (modeRef.current === 'drive' || modeRef.current === 'drone') return;
      changeMode('view');
      engine.focusPreset('overview');
      world.writeView?.('overview');
      setActiveView('overview');
      dirty = true;
      schedule();
    };

    const onDriveKey = (event: KeyboardEvent) => {
      if (modeRef.current !== 'drive' || event.isComposing) return;
      const down = event.type === 'keydown';
      if (down && (event.altKey || event.ctrlKey || event.metaKey)) return;
      if (event.code === 'Escape' && down) {
        event.preventDefault();
        event.stopPropagation();
        changeMode('view');
      } else if (sailingKeys.has(event.code)) {
        if (
          event.code === 'Space' &&
          (event.target as HTMLElement)?.closest('button')
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) engine?.driveInput?.(event.code, down);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (modeRef.current === 'drive') {
        onDriveKey(event);
        return;
      }
      const el = event.target as HTMLElement | null;
      if (!el?.closest('textarea, input, [contenteditable]')) return;
      if (typingTimer) window.clearTimeout(typingTimer);
      stopLoop();
      typingTimer = window.setTimeout(() => {
        typingTimer = 0;
        if (needsFrames()) schedule();
      }, 360);
    };

    const onFocusOut = () => {
      if (modeRef.current === 'drive')
        for (const key of sailingKeys) engine?.driveInput?.(key, false);
    };
    const onVisibility = (event: Event) => {
      paused =
        document.hidden ||
        (world.id === 'la' && (event.type === 'blur' || !document.hasFocus()));
      engine?.pause?.(paused);
      if (paused) {
        stopLoop();
      } else {
        dirty = true;
        schedule();
      }
    };

    canvas.addEventListener('webglcontextlost', fail);
    motionQuery.addEventListener('change', syncPalette);
    // The canvas already fills its host with CSS. Reallocate WebGL
    // attachments only once after a burst of native resize events.
    let resizeTimer: number | undefined;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        if (!disposed) syncSize();
      }, 120);
    });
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
    stage.addEventListener('pointercancel', onPointerLeave);
    stage.addEventListener('dblclick', onDoubleClick);
    stage.addEventListener('keydown', onKeyDown, true);
    stage.addEventListener('keyup', onDriveKey, true);
    stage.addEventListener('focusout', onFocusOut);
    window.addEventListener('blur', onVisibility);
    window.addEventListener('focus', onVisibility);

    const start = async () => {
      if (disposed) return;
      const night =
        configRef.current.colorMode === 'cobalt' ||
        (configRef.current.colorMode === 'theme' && palette.isDark);
      engine = await world.create(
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
      const initialView = world.readView?.() ?? 'overview';
      if (initialView !== 'overview') engine.focusPreset(initialView);
      setActiveView(initialView);
      engineRef.current = engine;
      setBoat(engine.telemetry?.());
      syncSize();
      dirty = true;
      schedule();
    };
    void start().catch((error) => {
      if (!disposed) {
        console.error('3D initialization failed', error);
        fail();
      }
    });

    return () => {
      disposed = true;
      controller.abort();
      canvas.removeEventListener('webglcontextlost', fail);
      motionQuery.removeEventListener('change', syncPalette);
      unsubscribe();
      stopLoop();
      if (typingTimer) window.clearTimeout(typingTimer);
      window.clearTimeout(resizeTimer);
      ro.disconnect();
      themeObserver.disconnect();
      window.removeEventListener(THEME_PALETTE_CHANGED_EVENT, syncPalette);
      document.removeEventListener('visibilitychange', onVisibility);
      stage.removeEventListener('wheel', onWheel);
      stage.removeEventListener('pointerdown', onPointerDown);
      stage.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      stage.removeEventListener('pointerleave', onPointerLeave);
      stage.removeEventListener('pointercancel', onPointerLeave);
      stage.removeEventListener('dblclick', onDoubleClick);
      stage.removeEventListener('keydown', onKeyDown, true);
      stage.removeEventListener('keyup', onDriveKey, true);
      stage.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('blur', onVisibility);
      window.removeEventListener('focus', onVisibility);
      engine?.dispose();
      engineRef.current = null;
      requestRenderRef.current = null;
    };
  }, [active, webglFailed, world, changeMode]);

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
  if (webglFailed && world.id === 'la')
    return (
      <div
        className={`ag-ascii-world-backdrop ag-la-3d-world is-active ${className}`}
        data-ascii-renderer="la-preview"
        aria-hidden="true"
      />
    );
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

  const jumpTo = (preset: string) => {
    changeMode('view');
    world.writeView?.(preset);
    setActiveView(preset);
    engineRef.current?.focusPreset(preset);
    requestRenderRef.current?.();
  };

  const selectWeather = (next: string) => {
    if (next === 'storm' && weather === 'storm') {
      engineRef.current?.triggerLightning?.();
      requestRenderRef.current?.();
      return;
    }
    if (modeRef.current === 'drive' || modeRef.current === 'drone')
      hud.current?.focus({ preventScroll: true });
    setWeatherState(next);
    world.writeWeather(next);
    engineRef.current?.setWeather(next);
    requestRenderRef.current?.();
  };

  return (
    <>
      <div
        ref={hostRef}
        className={`ag-ascii-world-backdrop ag-${world.id}-3d-world is-active${className ? ` ${className}` : ''}`}
        data-lighting={config.colorMode}
        data-weather={weather}
        data-ascii-renderer={world.id + '-3d'}
        aria-hidden="true"
      >
        <canvas ref={canvasRef} className="ag-ascii-world-canvas" />
      </div>
      <div
        className="ag-rio-hud"
        style={mode === 'drone' && hidden ? { display: 'none' } : undefined}
        role="group"
        aria-label={world.label + ' 3D 视角与天气'}
        title={
          mode === 'drone'
            ? '点击锁定视角 · 滚轮调整焦距 · Esc 退出'
            : mode === 'drive'
              ? '滚轮调整跟随距离 · 拖拽环顾'
              : '滚轮缩放 · 拖拽环绕 · 双击复位'
        }
      >
        {mode === 'drive' || mode === 'drone' ? (
          <button
            className="ag-rio-hud-btn"
            type="button"
            onClick={() => changeMode('view')}
          >
            {mode === 'drone' ? '退出飞行' : '退出驾驶'}
          </button>
        ) : (
          world.views.map(([id, label]) => (
            <button
              key={id}
              disabled={!ready}
              aria-pressed={mode === 'view' && activeView === id}
              type="button"
              className={`ag-rio-hud-btn${mode === 'view' && activeView === id ? ' is-active' : ''}`}
              onClick={() => jumpTo(id)}
            >
              {label}
            </button>
          ))
        )}
        <span className="ag-rio-hud-sep" aria-hidden="true" />
        {world.weather.map((opt) => (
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
        {world.id === 'la' && mode !== 'drive' && mode !== 'drone' && (
          <>
            <span className="ag-rio-hud-sep" aria-hidden="true" />
            <button
              type="button"
              className={
                'ag-rio-hud-btn' + (mode === 'cruise' ? ' is-active' : '')
              }
              aria-pressed={mode === 'cruise'}
              disabled={!ready || !config.animated || reduced}
              title={
                !config.animated || reduced
                  ? '启用动画并关闭系统减少动态效果后可巡航'
                  : '电影巡航 · 拖动接管镜头'
              }
              onClick={() => changeMode(mode === 'cruise' ? 'view' : 'cruise')}
            >
              巡航
            </button>
            <button
              type="button"
              className="ag-rio-hud-btn"
              disabled={!ready || !boat}
              title={
                ready && !boat
                  ? '物理模块不可用，可继续观景'
                  : '小艇驾驶 · Esc 返回'
              }
              onClick={() => changeMode('drive')}
            >
              驾驶
            </button>
            <button
              type="button"
              className="ag-rio-hud-btn"
              disabled={!ready || !engineRef.current?.flightMap}
              title={
                ready && !engineRef.current?.flightMap
                  ? '飞行碰撞数据不可用'
                  : '第一人称自由飞行 · Esc 返回'
              }
              onClick={() => changeMode('drone')}
            >
              无人机
            </button>
          </>
        )}
      </div>
      {mode === 'drone' && drone && engineRef.current?.flightMap && (
        <DroneHud
          hud={hud}
          data={drone}
          map={engineRef.current.flightMap}
          hidden={hidden}
          locked={locked}
        />
      )}
      {mode === 'drive' && boat && <BoatHud hud={hud} boat={boat} />}
    </>
  );
});
