import { describe, expect, it } from 'vitest';
import type { BufferAttribute, BufferGeometry } from 'three';
import {
  buildRioBayBoats,
  buildRioCityChunks,
  evaluateRioElevation,
  resolveRioLodTier,
  RIO_LANDMARKS,
} from '../src/terminal/agent/seamind-rio-3d-geometry';
import {
  buildArchitecturalTowerGeometry,
  buildChristArmsGeometry,
  buildChristHeadGeometry,
  buildChristRobeGeometry,
  buildSculptedSailboatGeometries,
  buildTropicalCanopyGeometry,
} from '../src/terminal/agent/seamind-rio-3d-models';
import {
  DEFAULT_LIGHT_WORLD_PALETTE,
  type AsciiWorldPalette,
} from '../src/terminal/agent/seamind-ascii-scene';
import { resolveRioAtmosphere } from '../src/terminal/agent/seamind-rio-3d-shaders';

function countTriangles(geom: BufferGeometry): number {
  if (geom.index) return geom.index.count / 3;
  return geom.attributes.position.count / 3;
}

function assertValidGeometry(geom: BufferGeometry) {
  const pos = geom.attributes.position as BufferAttribute;
  const norm = geom.attributes.normal as BufferAttribute | undefined;
  expect(pos.count).toBeGreaterThan(0);
  expect(norm).toBeDefined();
  for (let i = 0; i < pos.count; i += 1) {
    expect(Number.isFinite(pos.getX(i))).toBe(true);
    expect(Number.isFinite(pos.getY(i))).toBe(true);
    expect(Number.isFinite(pos.getZ(i))).toBe(true);
  }
}

describe('seamind-rio-3d procedural Rio de Janeiro terrain, sculpted models & atmosphere', () => {
  it('sculpts Corcovado summit, Sugarloaf granite peak, Urca hill, and submerged Guanabara Bay', () => {
    const corcovadoY = evaluateRioElevation(
      RIO_LANDMARKS.corcovado.x,
      RIO_LANDMARKS.corcovado.z,
    );
    const sugarloafY = evaluateRioElevation(
      RIO_LANDMARKS.sugarloaf.x,
      RIO_LANDMARKS.sugarloaf.z,
    );
    const urcaY = evaluateRioElevation(
      RIO_LANDMARKS.urca.x,
      RIO_LANDMARKS.urca.z,
    );
    const bayY = evaluateRioElevation(4, -26);

    expect(corcovadoY).toBeGreaterThan(20);
    expect(sugarloafY).toBeGreaterThan(14);
    expect(urcaY).toBeGreaterThan(8);
    expect(bayY).toBeLessThan(0);
  });

  it('transitions cleanly across LOD 0 (far), LOD 1 (mid), and LOD 2 (close)', () => {
    expect(resolveRioLodTier(95)).toBe(0);
    expect(resolveRioLodTier(60)).toBe(1);
    expect(resolveRioLodTier(24)).toBe(2);
  });

  it('generates spatially chunked buildings, close-up LOD2 window bands, hillside trees, and shoreline/bay boats', () => {
    const chunks = buildRioCityChunks();
    expect(chunks.length).toBeGreaterThanOrEqual(5);

    let totalLod0 = 0;
    let totalLod1 = 0;
    let totalLod2Windows = 0;
    let totalTrees = 0;
    for (const chunk of chunks) {
      expect(chunk.radius).toBeGreaterThan(10);
      totalLod0 += chunk.buildingsLod0.length;
      totalLod1 += chunk.buildingsLod1.length;
      totalLod2Windows += chunk.windowsLod2.length;
      totalTrees += chunk.treesLod1.length;
    }

    expect(totalLod0).toBeGreaterThan(20);
    expect(totalLod1).toBeGreaterThan(30);
    expect(totalLod2Windows).toBeGreaterThan(60);
    expect(totalTrees).toBeGreaterThan(80);

    const boats = buildRioBayBoats();
    expect(boats.length).toBeGreaterThan(15);
    expect(boats.some((b) => b.shoreCluster)).toBe(true);
    for (const boat of boats) {
      expect(evaluateRioElevation(boat.x, boat.z)).toBeLessThan(0);
    }
  });

  it('builds high-polygon sculpted Christ the Redeemer statue and multi-part sailboats with clean topology', () => {
    const robe = buildChristRobeGeometry();
    const arms = buildChristArmsGeometry();
    const head = buildChristHeadGeometry();
    assertValidGeometry(robe);
    assertValidGeometry(arms);
    assertValidGeometry(head);

    const statueTris =
      countTriangles(robe) + countTriangles(arms) + countTriangles(head);
    expect(statueTris).toBeGreaterThan(5000);
    robe.dispose();
    arms.dispose();
    head.dispose();

    const boatKit = buildSculptedSailboatGeometries();
    assertValidGeometry(boatKit.hull);
    assertValidGeometry(boatKit.cabin);
    assertValidGeometry(boatKit.rigging);
    assertValidGeometry(boatKit.sails);
    assertValidGeometry(boatKit.wake);

    const boatTris =
      countTriangles(boatKit.hull) +
      countTriangles(boatKit.cabin) +
      countTriangles(boatKit.rigging) +
      countTriangles(boatKit.sails);
    expect(boatTris).toBeGreaterThan(1000);
    boatKit.dispose();

    const tower = buildArchitecturalTowerGeometry();
    const canopy = buildTropicalCanopyGeometry();
    assertValidGeometry(tower);
    assertValidGeometry(canopy);
    expect(countTriangles(tower)).toBeGreaterThanOrEqual(30);
    expect(countTriangles(canopy)).toBeGreaterThanOrEqual(100);
    tower.dispose();
    canopy.dispose();
  });

  it('adapts volumetric dawn/dusk atmosphere lighting to light and dark themes', () => {
    const lightPalette: AsciiWorldPalette = {
      ...DEFAULT_LIGHT_WORLD_PALETTE,
      isDark: false,
      background: { r: 247, g: 248, b: 250 },
    };
    const darkPalette: AsciiWorldPalette = {
      ...DEFAULT_LIGHT_WORLD_PALETTE,
      isDark: true,
      background: { r: 20, g: 24, b: 30 },
    };

    const morningMist = resolveRioAtmosphere(lightPalette, 'theme');
    const moonlitNight = resolveRioAtmosphere(darkPalette, 'theme');
    const darkDawn = resolveRioAtmosphere(darkPalette, 'emerald');
    const blueHour = resolveRioAtmosphere(lightPalette, 'cobalt');

    expect(morningMist.isNight).toBe(false);
    expect(moonlitNight.isNight).toBe(true);
    expect(darkDawn.isNight).toBe(true);
    expect(blueHour.isNight).toBe(true);
    expect(moonlitNight.windowEmissiveIntensity).toBeGreaterThan(
      morningMist.windowEmissiveIntensity,
    );
    expect(moonlitNight.rimStrength).toBeGreaterThan(morningMist.rimStrength);
  });
});
