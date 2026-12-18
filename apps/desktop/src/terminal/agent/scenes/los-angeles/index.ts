import { budget } from '../../../../performance/memory/cache-budget';
import { isInteracting } from '../../../../performance/scheduler/interaction-scheduler';
import {
  DepthTexture,
  PerspectiveCamera,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import type { WorldHandle } from '../core/contracts';
import { read, release } from '../core/resource-manager';
import { Flight } from './drone/flight';
import type { Airspace } from './collision/airspace';
import { chart } from './districts/plan';
import { landscape } from './districts/landscape';
import { Director } from './cameras/director';
import { fleet } from './marine/fleet';
import { shower } from './effects/rain';
import type { HarborPhysics } from './simulation/physics';
import { Rig } from './cameras/rig';
import { uniforms, atmosphere } from './weather/state';
import { base, Streaming } from './world/streaming';
import type { City } from './world/layout';
import { horizon } from './atmosphere/sky';
import { avenue } from './roads/ground';
import { bay } from './ocean/bay';
import { lights } from './lighting/lights';
import { exposure } from './bridge/exposure';
import { mainStreet } from './traffic/main-street';
import { traffic } from './traffic/routes';
import { waterfront } from './world/port';
import { film } from './effects/film';
export async function createHarbor(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  invalidate: () => void,
  night: boolean,
  initialWeather: string,
): Promise<WorldHandle> {
  const city: City = JSON.parse(
    new TextDecoder().decode(await read(base + 'manifest.json', signal)),
  );
  if (city.version !== 2 && city.version !== 1)
    throw new Error('Unknown harbor package');
  if (city.version === 1)
    city.world.plan = {
      piers: Array.from({ length: 49 }, (_, i) => i - 24),
      coast: [],
      routes: [],
    };
  signal.throwIfAborted();
  const gl = new WebGLRenderer({ canvas, powerPreference: 'high-performance' });
  const world = new Scene(),
    rig = new Rig(),
    camera = rig.camera.clone(),
    mirror = new PerspectiveCamera();
  const director = new Director();
  let air: Airspace | undefined, flight: Flight | undefined;
  let main: Awaited<ReturnType<typeof mainStreet>> | undefined;
  let sim: HarborPhysics | undefined,
    boats: Awaited<ReturnType<typeof fleet>> | undefined;
  let paused = false,
    lastTime = 0;
  const env = uniforms(initialWeather, night, city.world.marine.waves),
    size = new Vector2(1, 1);
  const pavement = new WebGLRenderTarget(),
    reflection = new WebGLRenderTarget(),
    frame = new WebGLRenderTarget(1, 1, {
      samples: 4,
      depthTexture: new DepthTexture(1, 1),
    });
  const post = film(
    env,
    frame.texture,
    frame.depthTexture!,
    size,
    city.world.film,
  );
  const stream = new Streaming(world, city, env, signal, invalidate);
  const ground = city.world.ground;
  const ocean = bay(env, reflection.texture, size);
  const street = avenue(
    env,
    pavement.texture,
    size,
    city.world.blockSize,
    ground,
  );
  const look = new Vector3();
  const rain = shower(env);
  let weather = initialWeather,
    quality = 1,
    previous = 0,
    disposed = false,
    transition = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    air?.dispose();
    air = undefined;
    flight = undefined;
    sim?.dispose();
    sim = undefined;
    stream.dispose();
    release(world);
    release(post.scene);
    frame.dispose();
    pavement.dispose();
    reflection.dispose();
    gl.dispose();
  }
  try {
    horizon(world, env, city.world);
    const port = waterfront(env, city),
      districts = city.version === 2 ? landscape(city, env) : new Scene();
    world.add(
      rain,
      ocean,
      street,
      lights(env, city),
      port,
      districts,
      exposure(city.world.bridge, env),
      traffic(env, city.world),
    );
    await stream.start(camera);
    main = await mainStreet(city, env, signal);
    world.add(main.root);
    try {
      const { openPhysics } = await import('./simulation/physics');
      signal.throwIfAborted();
      sim = await openPhysics(city);
      signal.throwIfAborted();
      boats = await fleet(city, env, signal, sim);
      world.add(boats.root);
      if (city.version === 2)
        try {
          const { Airspace } = await import('./collision/airspace');
          signal.throwIfAborted();
          air = new Airspace(city, env, sim);
          air.traffic = main.sim;
          air.addScenery(port);
          air.addScenery(districts);
          stream.connect(air);
          flight = new Flight(air);
        } catch (error) {
          air?.dispose();
          air = undefined;
          signal.throwIfAborted();
          console.warn('Flight data unavailable', error);
        }
    } catch (error) {
      sim?.dispose();
      sim = undefined;
      signal.throwIfAborted();
      console.warn(
        'Harbor simulation unavailable, using observation mode',
        error,
      );
    }
    signal.throwIfAborted();
    // Link shaders while the offline preview is still visible. Compile against
    // the same output color spaces as the scene and final screen passes.
    gl.setRenderTarget(frame);
    const scenery = gl.compileAsync(world, camera);
    gl.setRenderTarget(null);
    await Promise.all([scenery, gl.compileAsync(post.scene, post.camera)]);
    signal.throwIfAborted();
  } catch (error) {
    dispose();
    throw error;
  }
  function reflect(height: number, buffer: WebGLRenderTarget) {
    mirror.copy(camera);
    mirror.position.y = height * 2 - camera.position.y;
    camera.getWorldDirection(look);
    look.y = -look.y;
    mirror.lookAt(look.add(mirror.position));
    gl.setRenderTarget(buffer);
    gl.render(world, mirror);
  }
  return {
    resize(w, h, q) {
      if (w <= 0 || h <= 0) return;
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        Math.sqrt([0, 3800000, 2073600, 950000][q] / (w * h)),
        // Reserve room for color, depth, MSAA, post and reflection targets.
        Math.sqrt(budget.gpu / (w * h * (q === 1 ? 72 : q === 2 ? 48 : 32))),
      );
      const width = Math.max(1, Math.floor(w * ratio)),
        height = Math.max(1, Math.floor(h * ratio));
      quality = q;
      size.set(width, height);
      env.pixelScale.value = height;
      gl.setSize(width, height, false);
      const samples = q === 1 ? 4 : q === 2 ? 2 : 0;
      if (frame.samples !== samples) {
        frame.dispose();
        frame.samples = samples;
      }
      frame.setSize(width, height);
      reflection.setSize(
        Math.ceil(width / (q + 1)),
        Math.ceil(height / (q + 1)),
      );
      pavement.setSize(Math.ceil(width / (q + 2)), Math.ceil(height / (q + 2)));
      street.material.uniforms.reflection.value =
        q === 3 ? reflection.texture : pavement.texture;
      camera.aspect = rig.camera.aspect = w / h;
    },
    render(time, palette, config) {
      const now = performance.now(),
        dt = Math.min(0.048, (now - previous) / 1000);
      previous = now;
      const seconds = paused ? 0 : Math.max(0, Math.min(0.1, time - lastTime));
      lastTime = time;
      const flying = director.mode === 'drone';
      const live = config.animated || director.mode === 'drive' || flying;
      const goal = atmosphere(
        weather,
        config.colorMode === 'cobalt' ||
          (config.colorMode === 'theme' && palette.isDark),
      );
      const climate = env.climate.value;
      const wet = climate.z;
      climate.lerp(goal, live ? 1 - Math.exp(-seconds * 0.59) : 1);
      if (live)
        climate.z =
          wet +
          (goal.z - wet) *
            (1 - Math.exp(-seconds * (goal.z > wet ? 0.46 : 0.21)));
      transition = climate.clone().sub(goal).length() > 0.001;
      if (!transition) climate.copy(goal);
      env.wind.value = 0.71 + climate.y * 0.48 + climate.z * 0.29;
      if (live && sim) sim.advance(seconds, env.wind.value);
      env.clock.value = sim ? sim.clock.seconds : time;
      boats?.update();
      if (live) main?.update(seconds);
      if (director.mode === 'view') {
        rig.update(config.animated ? dt : 1);
        camera.copy(rig.camera);
      } else if (flying && flight) {
        stream.prepare(flight.position, flight.velocity);
        flight.advance(seconds, !config.animated);
        flight.camera(camera);
      } else director.update(camera, seconds, sim, !config.animated);
      rain.visible = false;
      stream.update(
        camera,
        size.y,
        quality,
        live && director.mode !== 'view',
        flying,
      );
      // The two surfaces share an approximation in low-power mode.
      ocean.visible = street.visible = false;
      reflect(0, reflection);
      // Keep the water aligned with the live camera. Share its reflection
      // with wet streets only while the user is manipulating the view.
      const shared = quality === 3 || isInteracting();
      street.material.uniforms.reflection.value = shared
        ? reflection.texture
        : pavement.texture;
      // From the bay, the street plane is entirely behind a north-facing chase camera.
      camera.getWorldDirection(look);
      const halfFov = Math.atan(
        Math.tan((camera.fov * Math.PI) / 360) * Math.hypot(1, camera.aspect),
      );
      if (!shared && (camera.position.z >= 0 || look.z > -Math.sin(halfFov)))
        reflect(ground, pavement);
      ocean.visible = street.visible = true;
      rain.visible = climate.y > 0.01 && !shared;
      gl.setRenderTarget(frame);
      gl.render(world, camera);
      gl.setRenderTarget(null);
      post.focus.value =
        director.mode === 'cruise' && quality === 1 ? director.focus : 0;
      gl.render(post.scene, post.camera);
    },
    flightMap: flight ? chart(city) : undefined,
    flight: flight ? () => flight!.telemetry() : undefined,
    droneInput(key, down) {
      if (!paused && director.mode === 'drone') flight?.input(key, down);
    },
    hover: () => flight?.hover(),
    setMode(mode) {
      if (mode === 'drone' && !flight) return false;
      if (mode === 'drone') flight?.reset();
      if (director.mode === 'drone') flight?.hover();
      if (mode === 'drive' && !sim) return false;
      if (director.mode === 'cruise' && mode !== 'cruise') rig.adopt(camera);
      if (director.mode === 'drive') {
        sim?.reset();
      }
      director.begin(mode, camera);
      paused = false;
      return true;
    },
    driveInput(key, down) {
      if (!paused && director.mode === 'drive') sim?.input(key, down);
    },
    pause(state) {
      paused = state;
      if (state) {
        sim?.keys.clear();
        flight?.hover();
      }
    },
    telemetry: sim ? () => sim!.telemetry() : undefined,
    focusPreset: (id) => rig.focus(id),
    orbitBy: (x, y) =>
      director.mode === 'drone'
        ? flight?.look(x, y)
        : director.mode === 'drive'
          ? director.orbit(x, y)
          : rig.orbit(x, y),
    zoomBy: (d) =>
      director.mode === 'drone'
        ? flight?.zoom(d)
        : director.mode === 'drive'
          ? director.zoom(d)
          : rig.magnify(d),
    setWeather: (id) => {
      weather = id;
      transition = true;
    },
    isMoving: () => director.mode !== 'view' || rig.moving() || transition,
    dispose,
  };
}
