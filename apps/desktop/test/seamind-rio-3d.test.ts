import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { MeshStandardMaterial, PerspectiveCamera, Vector3 } from 'three';
import {
  buildRioBayBoats,
  resolveRioLodTier,
  RioField,
  RIO_LANDMARKS,
  RIO_VIEWS,
  type RioSceneManifest,
} from '../src/terminal/agent/seamind-rio-3d-geometry';
import {
  cityGroup,
  type CityIndex,
} from '../src/terminal/agent/seamind-rio-3d-landscape';
import { buildSculptedSailboatGeometries } from '../src/terminal/agent/seamind-rio-3d-models';
import { resolveRioAtmosphere } from '../src/terminal/agent/seamind-rio-3d-shaders';
import {
  cloneRioWeatherParams,
  evaluateLightningEnvelope,
  lerpRioWeatherParams,
  RIO_WEATHER_PRESETS,
  RioLightningController,
} from '../src/terminal/agent/seamind-rio-3d-weather';
import { DEFAULT_LIGHT_WORLD_PALETTE } from '../src/terminal/agent/seamind-ascii-scene';

const bytes = (file: string) =>
  readFileSync(new URL('../public/rio/' + file, import.meta.url));
const raw = (name: string) =>
  new Uint8Array(gunzipSync(bytes(name + '.bin.gz'))).buffer;
const manifest: RioSceneManifest = JSON.parse(
  bytes('manifest.json').toString(),
);
const field = new RioField(
  manifest,
  new Int16Array(raw('ground')),
  new Uint8Array(raw('surface')),
);

describe('Rio offline survey and Blender assets', () => {
  it('keeps a complete, self-contained asset pack within budget', () => {
    expect(manifest.version).toBe(1);
    const assets = readdirSync(new URL('../public/rio/', import.meta.url));
    expect(Object.keys(manifest.files).sort()).toEqual(
      assets.filter((name) => name !== 'manifest.json').sort(),
    );
    let size = 0;
    for (const [key, { bytes: length, sha256 }] of Object.entries(
      manifest.files,
    )) {
      const data = bytes(key);
      expect(data.length).toBe(length);
      expect(createHash('sha256').update(data).digest('hex')).toBe(sha256);
      size += length;
    }
    expect(size).toBeLessThan(150e6);
    expect(raw('horizon').byteLength).toBe(513 * 513 * 2);
    expect(raw('avenues').byteLength % 10).toBe(0);
    expect(
      () => new RioField(manifest, field.heights, new Uint8Array()),
    ).toThrow();
  });
  it('anchors the viewing platform, cable stations, and bay to real elevations', () => {
    for (const point of Object.values(RIO_LANDMARKS)) {
      expect(Math.abs(field.height(point.x, point.z) - point.y)).toBeLessThan(
        0.15,
      );
    }
    for (let i = 0; i < 360; i++) {
      const a = (i * Math.PI) / 180;
      expect(field.height(Math.cos(a) * 15, Math.sin(a) * 15)).toBeCloseTo(
        701.2,
        1,
      );
    }
    expect(field.height(3550, -570)).toBeLessThan(0);
    expect(field.height(3010, -200)).toBeGreaterThan(0);
  });
  it('has three distinct meshopt LODs with shared local materials and hysteresis', () => {
    for (const [i, model] of manifest.monument.entries()) {
      const glb = bytes(model.file);
      expect(glb.readUInt32LE(8)).toBe(glb.length);
      const doc = JSON.parse(
        glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)),
      );
      expect(doc.extensionsRequired).toContain('EXT_meshopt_compression');
      const stone = doc.meshes[0].primitives.find(
        (part: { material: number }) =>
          doc.materials[part.material].name === 'Soapstone',
      );
      // Blender's baked recess shading and stone tile basis must survive LOD reduction.
      const attrs = stone.attributes;
      for (const key of ['TANGENT', 'TEXCOORD_0', 'NORMAL', 'COLOR_0']) {
        expect(doc.accessors[attrs[key]].count).toBe(
          doc.accessors[attrs.POSITION].count,
        );
      }
      for (const ref of [...doc.images, ...doc.buffers]) {
        if (ref.uri) expect(manifest.files[ref.uri]).toBeDefined();
      }
      const faces = doc.meshes[0].primitives.reduce(
        (n: number, p: { indices: number }) =>
          n + doc.accessors[p.indices].count / 3,
        0,
      );
      expect(faces).toBe(model.triangles);
      expect(faces).toBeGreaterThan([8000, 40000, 120000][i]);
      expect(faces).toBeLessThan([15000, 60000, 200000][i]);
    }
    expect(resolveRioLodTier(50)).toBe(0);
    expect(resolveRioLodTier(310)).toBe(1);
    expect(resolveRioLodTier(450)).toBe(2);
    expect(resolveRioLodTier(412, 2)).toBe(2);
    expect(resolveRioLodTier(412, 1)).toBe(1);
  });
  it('has valid district indices and continuous foundations at footprint corners', () => {
    const city: CityIndex = JSON.parse(bytes('city.json').toString());
    const mat = new MeshStandardMaterial();
    expect(city.count).toBeGreaterThan(15000);
    let gap = -Infinity,
      invalid = 0;
    for (const part of city.parts) {
      const data = raw(part.name);
      const blocks = cityGroup(part, data, mat);
      expect(blocks.children.length).toBe(part.batches.length);
      let offset = 0;
      for (const [x, z, n, indices] of part.batches) {
        const verts = new Int16Array(data, offset, n * 6);
        for (let i = 0; i < verts.length; i += 6) {
          if (verts[i + 5] > 0 && verts[i + 4] < 0)
            gap = Math.max(
              gap,
              verts[i + 1] * 0.1 -
                field.height(x + verts[i] * 0.1, z + verts[i + 2] * 0.1),
            );
        }
        offset += n * 12;
        for (const idx of new Uint32Array(data, offset, indices))
          if (idx >= n) invalid++;
        offset += indices * 4;
      }
      expect(offset).toBe(data.byteLength);
    }
    expect(invalid).toBe(0);
    expect(gap).toBeLessThanOrEqual(0.01);
    mat.dispose();
  });
  it('frames the monument above the composer and keeps presets above ground', () => {
    for (const {
      pos: [x, y, z],
    } of Object.values(RIO_VIEWS))
      expect(y).toBeGreaterThan(field.height(x, z) + 2);
    for (const aspect of [1, 1.52, 1.78]) {
      const { pos, look, fov } = RIO_VIEWS.overview;
      const cam = new PerspectiveCamera(
        Math.max(fov, (2 * Math.atan(0.35 / aspect) * 180) / Math.PI),
        aspect,
        0.8,
        46000,
      );
      cam.position.set(...pos);
      cam.lookAt(...look);
      cam.updateMatrixWorld();
      for (const pt of [
        [0, 739, 0],
        [0, 701.2, 0],
        [0, 731, 14],
        [0, 731, -14],
        [5542, 392, -205],
      ]) {
        const p = new Vector3(...pt).project(cam);
        expect(Math.abs(p.x)).toBeLessThan(0.98);
        expect(p.y).toBeGreaterThan(-0.51);
        expect(p.y).toBeLessThan(0.94);
      }
    }
  });
  it('keeps vessels in the water throughout their drift envelope', () => {
    const boats = buildRioBayBoats(field);
    expect(boats.length).toBeGreaterThan(35);
    expect(new Set(boats.map((b) => b.kind)).size).toBe(3);
    for (const b of boats)
      for (const drift of [-8, 0, 8]) {
        expect(
          field.height(
            b.x + drift * Math.sin(b.yaw),
            b.z + drift * Math.cos(b.yaw),
          ),
        ).toBeLessThan(0);
      }
    const kit = buildSculptedSailboatGeometries();
    for (const g of [kit.sails, kit.hull, kit.cabin, kit.rigging, kit.wake]) {
      expect(g.attributes.position.array.every(Number.isFinite)).toBe(true);
      expect(g.attributes.normal.count).toBe(g.attributes.position.count);
    }
    kit.dispose();
  });
  it('respects explicit dawn and dusk independently of the shell theme', () => {
    const dark = { ...DEFAULT_LIGHT_WORLD_PALETTE, isDark: true };
    expect(resolveRioAtmosphere(dark, 'theme').isNight).toBe(true);
    expect(resolveRioAtmosphere(dark, 'emerald').isNight).toBe(false);
    expect(
      resolveRioAtmosphere(DEFAULT_LIGHT_WORLD_PALETTE, 'cobalt')
        .windowEmissiveIntensity,
    ).toBeGreaterThan(0);
  });

  it('transitions weather presets smoothly and generates thunderstorm lighting, wetness, height fog and lightning pulses', () => {
    const clearAtmo = resolveRioAtmosphere(
      DEFAULT_LIGHT_WORLD_PALETTE,
      'emerald',
      RIO_WEATHER_PRESETS.clear,
    );
    const stormAtmo = resolveRioAtmosphere(
      DEFAULT_LIGHT_WORLD_PALETTE,
      'emerald',
      RIO_WEATHER_PRESETS.storm,
    );
    const mistAtmo = resolveRioAtmosphere(
      DEFAULT_LIGHT_WORLD_PALETTE,
      'emerald',
      RIO_WEATHER_PRESETS.mist,
    );

    // Storm dims direct sunlight, thickens fog, activates daytime warm building windows & Christ uplight
    expect(stormAtmo.intensity).toBeLessThan(clearAtmo.intensity * 0.3);
    expect(stormAtmo.fogDensity).toBeGreaterThan(clearAtmo.fogDensity * 2);
    expect(stormAtmo.windowEmissiveIntensity).toBeGreaterThan(0.7);
    expect(stormAtmo.monumentUplightIntensity).toBeGreaterThan(
      clearAtmo.monumentUplightIntensity,
    );
    expect(mistAtmo.fogDensity).toBeGreaterThan(clearAtmo.fogDensity * 1.3);

    // Smooth weather interpolation converges from clear -> storm cleanly
    const cur = cloneRioWeatherParams(RIO_WEATHER_PRESETS.clear);
    expect(lerpRioWeatherParams(cur, RIO_WEATHER_PRESETS.storm, 0.5)).toBe(
      true,
    );
    expect(cur.rainIntensity).toBeCloseTo(0.5, 4);
    expect(cur.wetness).toBeCloseTo(0.5, 4);
    for (let i = 0; i < 40; i += 1) {
      lerpRioWeatherParams(cur, RIO_WEATHER_PRESETS.storm, 0.35);
    }
    expect(lerpRioWeatherParams(cur, RIO_WEATHER_PRESETS.storm, 0.35)).toBe(
      false,
    );
    expect(cur.rainIntensity).toBe(1);

    // Double-flicker lightning envelope peaks sharply then decays to zero
    expect(evaluateLightningEnvelope(0.028).flash).toBeGreaterThan(0.8);
    expect(evaluateLightningEnvelope(0.145).flash).toBeGreaterThan(0.7);
    expect(evaluateLightningEnvelope(0.8).flash).toBe(0);

    // Lightning controller stays quiet in clear weather and strikes cleanly in storm
    const ctrl = new RioLightningController();
    const camPos = new Vector3(-157, 758, -28);
    const camFwd = new Vector3(1, -0.1, 0).normalize();
    expect(ctrl.update(2.0, 0, camPos, camFwd).flash).toBe(0);
    ctrl.update(0.0, 1.0, camPos, camFwd);
    ctrl.update(1.08, 1.0, camPos, camFwd);
    const hit = ctrl.update(1.108, 1.0, camPos, camFwd);
    expect(hit.strikeCount).toBe(1);
    expect(hit.flash).toBeGreaterThan(0.8);
    expect(hit.boltAlpha).toBeGreaterThan(0.8);
    expect(hit.strikeOrigin.y).toBeGreaterThan(camPos.y);
  });
});
