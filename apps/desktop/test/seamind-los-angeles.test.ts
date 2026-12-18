import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Vector3 } from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  ASCII_SCENE_STORAGE_KEY,
  readStoredAsciiScenePreset,
} from '../src/terminal/agent/seamind-ascii-scene';
import {
  Rig,
  cameras,
} from '../src/terminal/agent/scenes/los-angeles/cameras/rig';
import {
  losAngeles,
  views,
  weatherOptions,
} from '../src/terminal/agent/scenes/los-angeles/config/preset';
import {
  detailLevel,
  bridgePoint,
  type City,
  type Building,
} from '../src/terminal/agent/scenes/los-angeles/world/layout';
import { blockGeometry } from '../src/terminal/agent/scenes/los-angeles/architecture/blocks';
import { atmosphere } from '../src/terminal/agent/scenes/los-angeles/weather/state';
import { routes } from '../src/terminal/agent/scenes/los-angeles/traffic/routes';

const dir = new URL('../public/scenes/los-angeles/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, dir));
const manifest: City & {
  files: Record<string, { sha256: string; bytes: number }>;
} = JSON.parse(read('manifest.json').toString());
const { world } = manifest;

describe('Los Angeles offline production pack', () => {
  it('lists every file, keeps runtime assets local, and fits the initial budget', () => {
    expect(manifest.version).toBe(1);
    const files = readdirSync(dir, {
      recursive: true,
      encoding: 'utf8',
      withFileTypes: true,
    }).filter((f) => f.isFile() && f.name !== 'manifest.json');
    expect(files.length).toBe(Object.keys(manifest.files).length);
    let total = 0;
    for (const [path, record] of Object.entries(manifest.files)) {
      expect(path).not.toMatch(/\.\.|:\/\/|^\/|\.blend$/);
      const bytes = read(path);
      expect(bytes.length).toBe(record.bytes);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(
        record.sha256,
      );
      total += bytes.length;
    }
    expect(total).toBeLessThan(15e6);
    expect(read('previews/overview.webp').toString('ascii', 8, 12)).toBe(
      'WEBP',
    );
  });
  it('decodes each compressed Meshopt stream, including unloaded quality levels', async () => {
    await MeshoptDecoder.ready;
    expect(Object.keys(manifest.assets)).toHaveLength(10);
    expect(Object.keys(manifest.props)).toHaveLength(11);
    for (const [name, files] of Object.entries({
      ...manifest.assets,
      ...manifest.props,
    })) {
      expect(files).toHaveLength(3);
      for (const file of files) {
        const glb = read(file);
        expect(glb.readUInt32LE(8), name).toBe(glb.length);
        const end = 20 + glb.readUInt32LE(12);
        const doc = JSON.parse(glb.toString('utf8', 20, end));
        expect(doc.extensionsRequired).toContain('EXT_meshopt_compression');
        expect(doc.images ?? []).toHaveLength(0);
        const data = glb.subarray(end + 8);
        for (const view of doc.bufferViews) {
          const ext = view.extensions?.EXT_meshopt_compression;
          if (!ext) continue;
          const offset = ext.byteOffset ?? 0;
          const target = new Uint8Array(ext.count * ext.byteStride);
          MeshoptDecoder.decodeGltfBuffer(
            target,
            ext.count,
            ext.byteStride,
            data.subarray(offset, offset + ext.byteLength),
            ext.mode,
            ext.filter,
          );
          expect(target.length).toBe(view.byteLength);
        }
      }
    }
  });
  it('preserves hand-authored plots and keeps streets clear across 512m boundaries', () => {
    const grid = world.blockSize;
    const reserved = new Set(
      world.plots.map((p) =>
        [Math.floor(p.x / grid), Math.floor(p.z / grid)].join(),
      ),
    );
    let total = 0;
    expect(manifest.districts.length).toBe(40);
    for (const tile of manifest.districts) {
      const records: Building[] = JSON.parse(read(tile.file).toString());
      expect(records).toHaveLength(tile.count);
      for (const [x, z, w, d, h] of records) {
        const i = Math.floor(x / grid),
          j = Math.floor(z / grid);
        expect(reserved.has([i, j].join())).toBe(false);
        expect(Math.abs(x - (i + 0.5) * grid) + w / 2).toBeLessThan(
          grid / 2 - 10,
        );
        expect(Math.abs(z - (j + 0.5) * grid) + d / 2).toBeLessThan(
          grid / 2 - 10,
        );
        expect(
          x >= tile.x &&
            x < tile.x + world.districtSize &&
            z >= tile.z &&
            z < tile.z + world.districtSize &&
            h > 0,
        ).toBe(true);
        total++;
      }
    }
    expect(total).toBeGreaterThan(2000);
    const sample: Building[] = [[64, 64, 70, 65, 160, 0, 21]];
    const levels = [0, 1, 2].map((level) => blockGeometry(sample, level, 4));
    expect(levels[0].index!.count).toBeLessThan(levels[1].index!.count);
    expect(levels[1].index!.count).toBeLessThan(levels[2].index!.count);
    expect(detailLevel(92, 0)).toBe(0);
    expect(detailLevel(92, 1)).toBe(1);
    expect(detailLevel(340, 1)).toBe(1);
    expect(detailLevel(340, 2)).toBe(2);
  });
  it('frames the bridge and keeps every camera above sea level and its target above the composer', () => {
    expect(views.map(([id]) => id)).toEqual(Object.keys(cameras));
    const rig = new Rig();
    for (const aspect of [1, 1.52, 1.78]) {
      rig.camera.aspect = aspect;
      for (const [name] of views) {
        rig.focus(name);
        rig.update(1);
        expect(rig.camera.position.y).toBeGreaterThan(world.ground);
        const target = new Vector3(...cameras[name].target).project(rig.camera);
        expect(target.y).toBeGreaterThan(-0.55);
        if (name === 'overview') {
          const b = world.bridge;
          const p = new Vector3(
            ...bridgePoint(b, -b.span / 2, b.tower, 21),
          ).project(rig.camera);
          expect(p.x).toBeGreaterThan(-1);
          expect(p.y).toBeGreaterThan(0.25);
          expect(p.y).toBeLessThan(0.96);
        }
        rig.orbit(1e3, -1e3);
        rig.magnify(-1e3);
        rig.update(1);
        expect(rig.camera.position.y).toBeGreaterThan(100);
        expect(rig.moving()).toBe(false);
      }
    }
  });
  it('keeps lamp and vehicle placement deterministic in the four weather conditions', () => {
    const a = routes(world);
    expect(a).toEqual(routes(world));
    for (const [, y, z, t] of a)
      if (t < 4) {
        expect(y).toBeGreaterThan(world.bridge.deck);
        expect(Math.abs(z)).toBeLessThan(17);
      }
    expect(weatherOptions.map((w) => atmosphere(w.id, false).y)).toEqual([
      0, 0, 1, 0,
    ]);
    expect(atmosphere('after', true).w).toBeLessThan(
      atmosphere('after', false).w,
    );
  });
});
afterEach(() => vi.unstubAllGlobals());
it('remembers the LA camera and weather separately and accepts the new preset', () => {
  const state = new Map([[ASCII_SCENE_STORAGE_KEY, 'los-angeles-3d']]);
  const store = {
    getItem: (k: string) => state.get(k),
    setItem: (k: string, v: string) => state.set(k, v),
  };
  vi.stubGlobal('window', { localStorage: store });
  vi.stubGlobal('localStorage', store);
  expect(readStoredAsciiScenePreset()).toBe('los-angeles-3d');
  losAngeles.writeView?.('span');
  losAngeles.writeWeather('mist');
  expect(losAngeles.readView?.()).toBe('span');
  expect(losAngeles.readWeather()).toBe('mist');
  losAngeles.writeWeather('bad');
  expect(losAngeles.readWeather()).toBe('after');
  expect(store.getItem('seamind.agent.rioWeather.v1')).toBeUndefined();
});
