import {
  Box3,
  Frustum,
  Matrix4,
  Mesh,
  Vector3,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
  type ShaderMaterial,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { Airspace } from '../collision/airspace';
import { blockGeometry } from '../architecture/blocks';
import { cityMaterial } from '../materials/facade';
import type { Environment } from '../weather/state';
import { type City, type Building, detailLevel } from './layout';
import { read, release } from '../../core/resource-manager';
export const base = '/scenes/los-angeles/';
type Tile = {
  bounds: Box3;
  geometry?: Mesh;
  buildings?: Building[];
  pending?: Promise<void>;
  retryAt?: number;
  tier: number;
};
export class Streaming {
  private air?: Airspace;
  private ahead = new Vector3();
  connect(air: Airspace) {
    for (const entry of this.levels.values()) air.addScenery(entry.object);
    this.air = air;
  }
  prepare(position: Vector3, velocity: Vector3) {
    this.ahead.copy(position).addScaledVector(velocity, 3.5);
    this.ahead.y = 0;
    for (const [file, tile] of this.tiles) {
      if (tile.bounds.distanceToPoint(this.ahead) > 560) continue;
      if (tile.buildings) this.air?.district(file, tile.buildings);
      else this.prefetch(file, tile);
    }
  }
  private prefetch(file: string, tile: Tile) {
    if (tile.pending || performance.now() < (tile.retryAt ?? 0)) return;
    // Keep flight fenced off while the local file is unavailable. A transient
    // failure must not leave a rejected promise for the next observation view.
    void this.load(file, tile).catch(() => {
      tile.pending = undefined;
      tile.retryAt = performance.now() + 2000;
    });
  }
  private load(file: string, tile: Tile) {
    tile.pending = read(base + file, this.signal).then((bytes) => {
      tile.buildings = JSON.parse(new TextDecoder().decode(bytes));
    });
    return tile.pending;
  }
  private loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private tiles = new Map<string, Tile>();
  private levels = new Map<string, { object: Object3D; tier: number }>();
  private pending = new Set<string>();
  private cityMaterial: ShaderMaterial;
  private frustum = new Frustum();
  private projection = new Matrix4();
  private fault?: unknown;
  private dead = false;
  constructor(
    private scene: Scene,
    private city: City,
    private env: Environment,
    private signal: AbortSignal,
    private invalidate: () => void,
  ) {
    this.cityMaterial = cityMaterial(env);
    const step = city.world.districtSize;
    for (const d of city.districts)
      this.tiles.set(d.file, {
        bounds: new Box3(
          new Vector3(d.x, 0, d.z),
          new Vector3(d.x + step, 210, d.z + step),
        ),
        tier: -1,
      });
  }
  private async model(name: string, tier: number) {
    const { world, assets } = this.city;
    const plot = world.plots.find((p) => p.asset === name);
    const raw = await read(base + assets[name][tier], this.signal);
    this.signal.throwIfAborted();
    const { scene: obj } = await this.loader.parseAsync(raw, base);
    if (this.dead || this.signal.aborted) {
      release(obj);
      return;
    }
    const mats = new Map<string, ShaderMaterial>();
    obj.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      const old = child.material;
      let mat = mats.get(old.name);
      if (!mat) {
        mat = cityMaterial(
          this.env,
          old.name,
          plot ? plot.x + plot.z * 0.337 : 13,
        );
        mats.set(old.name, mat);
      }
      old.dispose();
      child.material = mat;
    });
    if (plot) obj.position.set(plot.x, world.ground, plot.z);
    else {
      obj.position.set(...world.bridge.origin);
      obj.rotation.y = world.bridge.yaw;
    }
    const prev = this.levels.get(name);
    this.scene.add(obj);
    if (prev) {
      prev.object.removeFromParent();
      release(prev.object);
    }
    this.levels.set(name, { object: obj, tier });
  }
  async start(camera: PerspectiveCamera) {
    await Promise.all([
      ...Object.keys(this.city.assets).map((name) => this.model(name, 1)),
      ...this.districts(camera, 1000, 1),
    ]);
  }
  private districts(
    camera: PerspectiveCamera,
    scale: number,
    quality: number,
    budgeted = false,
    flying = false,
  ) {
    this.frustum.setFromProjectionMatrix(
      this.projection.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      ),
    );
    const jobs: Promise<void>[] = [];
    let rebuilt = 0;
    const deadline = performance.now() + 2.5;
    for (const [file, tile] of this.tiles) {
      const dist = tile.bounds.distanceToPoint(camera.position);
      if (!this.frustum.intersectsBox(tile.bounds) && (!flying || dist > 400)) {
        if (tile.geometry && dist > 850) {
          tile.geometry.removeFromParent();
          tile.geometry.geometry.dispose();
          tile.geometry = undefined;
          tile.tier = -1;
        }
        continue;
      }
      if (!tile.buildings) {
        if (!flying) jobs.push(tile.pending ?? this.load(file, tile));
        else this.prefetch(file, tile);
        continue;
      }
      const tier = Math.min(
        3 - quality,
        detailLevel((92 * scale) / Math.max(1, dist), tile.tier),
      );
      if (tier !== tile.tier) {
        // Limit CPU work while traversing a district boundary. Still frames must finish in one pass.
        if (
          budgeted &&
          rebuilt &&
          (rebuilt >= 3 || performance.now() >= deadline)
        )
          continue;
        rebuilt++;
        const g = blockGeometry(tile.buildings, tier, this.city.world.ground);
        if (tile.geometry) {
          tile.geometry.geometry.dispose();
          tile.geometry.geometry = g;
        } else {
          tile.geometry = new Mesh(g, this.cityMaterial);
          this.scene.add(tile.geometry);
        }
        tile.tier = tier;
      }
    }
    return jobs;
  }
  update(
    camera: PerspectiveCamera,
    height: number,
    quality: number,
    budgeted = false,
    flying = false,
  ) {
    if (this.fault) throw this.fault;
    const scale = (height * camera.projectionMatrix.elements[5]) / 2;
    const jobs = this.districts(camera, scale, quality, budgeted, flying);
    const { bridge, plots } = this.city.world;
    for (const [name, entry] of this.levels) {
      if (budgeted && this.pending.size >= 2) break;
      if (this.pending.has(name)) continue;
      const p = plots.find((p) => p.asset === name);
      const d = camera.position.distanceTo(entry.object.position);
      const tier = Math.min(
        3 - quality,
        detailLevel(((p?.h ?? bridge.tower) * scale) / d, entry.tier),
      );
      if (entry.tier === tier) continue;
      this.pending.add(name);
      jobs.push(
        this.model(name, tier).finally(() => this.pending.delete(name)),
      );
    }
    if (jobs.length)
      void Promise.all(jobs)
        .catch((err) => {
          this.fault = err;
        })
        .finally(() => {
          if (!this.dead) this.invalidate();
        });
  }
  dispose() {
    this.dead = true;
    this.cityMaterial.dispose();
    this.tiles.clear();
    this.levels.clear();
  }
}
