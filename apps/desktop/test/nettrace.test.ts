import { describe, expect, it } from 'vitest';
import {
  buildMapNodes,
  buildPacketClock,
  computeLonCenter,
  createEqualEarth,
  decodeLandRings,
  detectLongJump,
  geoDistanceKm,
  geoInterpolate,
  layoutMapGeometry,
  packetPointAt,
  redactTraceForExport,
} from '../src/development/nettrace/geo-projection';
import type { TraceSnapshot } from '../src/development/nettrace/types';

describe('NetTrace Cartographic Engine & Privacy Redaction', () => {
  it('round-trips Equal Earth forward and inverse projection within 0.01 degrees', () => {
    const proj = createEqualEarth(105, 320, 500, 300);
    const samples: Array<[number, number]> = [
      [121.47, 31.23], // Shanghai
      [-122.42, 37.77], // San Francisco
      [8.68, 50.11], // Frankfurt
      [151.21, -33.87], // Sydney
      [-46.63, -23.55], // Sao Paulo
    ];
    for (const [lon, lat] of samples) {
      const pt = proj.project([lon, lat]);
      const back = proj.invert(pt);
      expect(back).not.toBeNull();
      expect(Math.abs(back![0] - lon)).toBeLessThan(0.01);
      expect(Math.abs(back![1] - lat)).toBeLessThan(0.01);
    }
  });

  it('centers trans-Pacific routes cleanly across the antimeridian', () => {
    const lc = computeLonCenter([
      [121.47, 31.23], // Shanghai
      [139.65, 35.68], // Tokyo
      [-122.42, 37.77], // San Francisco
    ]);
    // Midpoint across Pacific lies near the antimeridian (~170..-170)
    expect(Math.abs(lc)).toBeGreaterThan(140);
  });

  it('decodes offline Natural Earth 1:110m TopoJSON land polygons cleanly', () => {
    const rings = decodeLandRings();
    expect(rings.length).toBeGreaterThan(100);
    for (const ring of rings) {
      expect(ring.length).toBeGreaterThanOrEqual(3);
      for (const [lon, lat] of ring) {
        expect(lon).toBeGreaterThanOrEqual(-181);
        expect(lon).toBeLessThanOrEqual(181);
        expect(lat).toBeGreaterThanOrEqual(-90);
        expect(lat).toBeLessThanOrEqual(90);
      }
    }
  });

  it('computes accurate great-circle distance, interpolation, long-jump split, and monotone packet clock', () => {
    const sh: [number, number] = [121.47, 31.23];
    const sf: [number, number] = [-122.42, 37.77];
    const d = geoDistanceKm(sh, sf);
    expect(d).toBeGreaterThan(9500);
    expect(d).toBeLessThan(10300);

    const mid = geoInterpolate(sh, sf)(0.5);
    expect(mid[1]).toBeGreaterThan(42); // Great circle bulges north over Pacific

    const mockTrace: TraceSnapshot = {
      mode: 'sim',
      targetId: 1,
      host: 'far.example',
      dst: '198.18.7.12',
      probe: 'icmp',
      intervalMs: 2500,
      paused: false,
      error: null,
      nowMs: 1_000_000,
      fromMs: 400_000,
      toMs: 1_000_000,
      bucketMs: 5000,
      selectedTtl: 4,
      verdict: {
        rounds: 40,
        notSentRounds: 0,
        destTtl: 4,
        destLossPct: 0,
        destAvgMs: 165,
        originTtl: null,
        originAddr: null,
        silentHops: [],
        rateLimitedHops: [],
        unreachableHops: [],
      },
      findings: [],
      home: {
        lat: 31.23,
        lon: 121.47,
        city: 'Shanghai',
        cc: 'CN',
        country: 'China',
        manual: false,
        ttl: 2,
      },
      changes: [],
      destBuckets: [],
      selectedHopBuckets: [],
      latestRoundReached: true,
      latestRoundPathLen: 4,
      latestRoundTsMs: 1_000_000,
      hops: [
        {
          ttl: 1,
          addr: '192.168.1.1',
          name: 'gateway.home.local',
          sent: 40,
          recv: 40,
          lossPct: 0,
          lastMs: 0.5,
          lastLost: false,
          avgMs: 0.5,
          minMs: 0.4,
          maxMs: 0.9,
          jitterMs: 0.1,
          status: 'ok',
          dest: false,
          isLossOrigin: false,
          pinned: false,
          geo: {
            level: 'own',
            special: 'private',
            city: null,
            region: null,
            cc: null,
            country: null,
            lat: null,
            lon: null,
            asn: null,
            asOrg: null,
            distKm: null,
            fiberMs: null,
            vacuumMs: null,
            rttMs: null,
            extraMs: null,
            verdict: null,
          },
        },
        {
          ttl: 2,
          addr: '203.0.113.12',
          name: 'core1.isp.example',
          sent: 40,
          recv: 40,
          lossPct: 0,
          lastMs: 4.0,
          lastLost: false,
          avgMs: 4.0,
          minMs: 3.5,
          maxMs: 5.0,
          jitterMs: 0.3,
          status: 'ok',
          dest: false,
          isLossOrigin: false,
          pinned: false,
          geo: {
            level: 'city',
            special: null,
            city: 'Shanghai',
            region: 'Shanghai',
            cc: 'CN',
            country: 'China',
            lat: 31.23,
            lon: 121.47,
            asn: 64500,
            asOrg: 'Local ISP',
            distKm: 0,
            fiberMs: 0,
            vacuumMs: 0,
            rttMs: 3.5,
            extraMs: 3.5,
            verdict: 'ok',
          },
        },
        {
          ttl: 3,
          addr: '198.51.100.30',
          name: 'ae-30.transit.example',
          sent: 40,
          recv: 40,
          lossPct: 0,
          lastMs: 28,
          lastLost: false,
          avgMs: 28,
          minMs: 25,
          maxMs: 33,
          jitterMs: 1.2,
          status: 'ok',
          dest: false,
          isLossOrigin: false,
          pinned: false,
          geo: {
            level: 'city',
            special: null,
            city: 'Tokyo',
            region: 'Tokyo',
            cc: 'JP',
            country: 'Japan',
            lat: 35.68,
            lon: 139.65,
            asn: 64502,
            asOrg: 'NTT Transit',
            distKm: 1760,
            fiberMs: 17.6,
            vacuumMs: 11.7,
            rttMs: 25,
            extraMs: 7.4,
            verdict: 'ok',
          },
        },
        {
          ttl: 4,
          addr: '198.18.7.12',
          name: 'far.example',
          sent: 40,
          recv: 40,
          lossPct: 0,
          lastMs: 165,
          lastLost: false,
          avgMs: 165,
          minMs: 158,
          maxMs: 178,
          jitterMs: 3.1,
          status: 'ok',
          dest: true,
          isLossOrigin: false,
          pinned: false,
          geo: {
            level: 'city',
            special: null,
            city: 'San Francisco',
            region: 'California',
            cc: 'US',
            country: 'United States',
            lat: 37.77,
            lon: -122.42,
            asn: 64511,
            asOrg: 'Demo Target',
            distKm: 9890,
            fiberMs: 99,
            vacuumMs: 66,
            rttMs: 158,
            extraMs: 59,
            verdict: 'ok',
          },
        },
      ],
    };

    const nodes = buildMapNodes(mockTrace.hops, mockTrace.home);
    const jump = detectLongJump(nodes);
    expect(jump).not.toBeNull();
    expect(jump!.km).toBeGreaterThan(4500);

    const proj = createEqualEarth(170, 260, 400, 250);
    const { placed } = layoutMapGeometry(nodes, proj, 800, 500, null);
    const clock = buildPacketClock(placed);
    expect(clock.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < clock.length; i++) {
      expect(clock[i].c).toBeGreaterThan(clock[i - 1].c);
    }
    expect(packetPointAt(clock, 50)).not.toBeNull();

    // Privacy redaction must mask private hop 1 and leading ISP hop 2, keeping transit/dest intact
    const redacted = redactTraceForExport(mockTrace);
    expect(redacted.hops[0].addr).toBe('hidden');
    expect(redacted.hops[1].addr).toBe('hidden');
    expect(redacted.hops[1].geo?.city).toBeNull();
    expect(redacted.home?.city).toBeNull();
    expect(redacted.hops[2].geo?.city).toBe('Tokyo');
    expect(redacted.hops[3].geo?.city).toBe('San Francisco');
  });
});
