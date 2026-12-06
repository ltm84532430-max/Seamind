/**
 * Zero-dependency Equal Earth cartographic projection, TopoJSON decoder,
 * great-circle interpolation, long-jump ocean split, Union-Find marker grouping,
 * monotone RTT packet clock, and privacy-redacted export helper.
 */

import { COUNTRY_POINTS, LAND_110M } from './land-110m-data';
import type { HomeLocation, TraceHopRow, TraceSnapshot } from './types';

// Savric et al. (2018) Equal Earth constants
const A1 = 1.340264;
const A2 = -0.081106;
const A3 = 0.000893;
const A4 = 0.003796;
const M = Math.sqrt(3) / 2;
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const EARTH_KM = 6371;

export type LonLat = [number, number];
export type ScreenPt = [number, number];

export function normLon(lon: number): number {
  return (((lon % 360) + 540) % 360) - 180;
}

export function geoDistanceKm(a: LonLat, b: LonLat): number {
  const lat1 = a[1] * DEG;
  const lat2 = b[1] * DEG;
  const dLat = (b[1] - a[1]) * DEG;
  const dLon = normLon(b[0] - a[0]) * DEG;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h))));
}

/** Spherical linear interpolation along the great circle between two [lon, lat] points. */
export function geoInterpolate(a: LonLat, b: LonLat): (t: number) => LonLat {
  const lam0 = a[0] * DEG;
  const phi0 = a[1] * DEG;
  const lam1 = b[0] * DEG;
  const phi1 = b[1] * DEG;
  const x0 = Math.cos(phi0) * Math.cos(lam0);
  const y0 = Math.cos(phi0) * Math.sin(lam0);
  const z0 = Math.sin(phi0);
  const x1 = Math.cos(phi1) * Math.cos(lam1);
  const y1 = Math.cos(phi1) * Math.sin(lam1);
  const z1 = Math.sin(phi1);
  const dot = Math.max(-1, Math.min(1, x0 * x1 + y0 * y1 + z0 * z1));
  const omega = Math.acos(dot);
  if (omega < 1e-6) return () => [a[0], a[1]];
  const sinO = Math.sin(omega);
  return (t: number): LonLat => {
    const wa = Math.sin((1 - t) * omega) / sinO;
    const wb = Math.sin(t * omega) / sinO;
    const x = wa * x0 + wb * x1;
    const y = wa * y0 + wb * y1;
    const z = Math.max(-1, Math.min(1, wa * z0 + wb * z1));
    return [Math.atan2(y, x) * RAD, Math.asin(z) * RAD];
  };
}

/** Raw Equal Earth forward projection from radians (lambda, phi) -> unit sphere (x, y). */
function equalEarthRaw(lambda: number, phi: number): [number, number] {
  const sinPhi = Math.sin(Math.max(-Math.PI / 2, Math.min(Math.PI / 2, phi)));
  const theta = Math.asin(Math.max(-1, Math.min(1, M * sinPhi)));
  const t2 = theta * theta;
  const t6 = t2 * t2 * t2;
  const denom = M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2));
  const x = (lambda * Math.cos(theta)) / denom;
  const y = theta * (A1 + A2 * t2 + t6 * (A3 + A4 * t2));
  return [x, y];
}

/** Raw Equal Earth inverse projection via Newton-Raphson iterations. */
function equalEarthInvertRaw(x: number, y: number): [number, number] | null {
  let theta = y;
  for (let i = 0; i < 8; i++) {
    const t2 = theta * theta;
    const t6 = t2 * t2 * t2;
    const f = theta * (A1 + A2 * t2 + t6 * (A3 + A4 * t2)) - y;
    const df = A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2);
    const delta = f / df;
    theta -= delta;
    if (Math.abs(delta) < 1e-10) break;
  }
  const t2 = theta * theta;
  const t6 = t2 * t2 * t2;
  const sinPhi = Math.sin(theta) / M;
  if (Math.abs(sinPhi) > 1.0001) return null;
  const phi = Math.asin(Math.max(-1, Math.min(1, sinPhi)));
  const cosTheta = Math.cos(theta);
  if (Math.abs(cosTheta) < 1e-9) return null;
  const lambda =
    (x * M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))) / cosTheta;
  if (Math.abs(lambda) > Math.PI + 1e-4) return null;
  return [lambda, phi];
}

export interface EqualEarthProjection {
  lonCenter: number;
  scale: number;
  tx: number;
  ty: number;
  project(ll: LonLat): ScreenPt;
  invert(pt: ScreenPt): LonLat | null;
}

export function createEqualEarth(
  lonCenter: number,
  scale: number,
  tx: number,
  ty: number,
): EqualEarthProjection {
  const lc = normLon(lonCenter);
  return {
    lonCenter: lc,
    scale,
    tx,
    ty,
    project(ll: LonLat): ScreenPt {
      const lam = normLon(ll[0] - lc) * DEG;
      const phi = Math.max(-89.9, Math.min(89.9, ll[1])) * DEG;
      const [rx, ry] = equalEarthRaw(lam, phi);
      return [tx + rx * scale, ty - ry * scale];
    },
    invert(pt: ScreenPt): LonLat | null {
      const rx = (pt[0] - tx) / scale;
      const ry = (ty - pt[1]) / scale;
      const inv = equalEarthInvertRaw(rx, ry);
      if (!inv) return null;
      const lon = normLon(inv[0] * RAD + lc);
      const lat = inv[1] * RAD;
      if (
        !Number.isFinite(lon) ||
        !Number.isFinite(lat) ||
        Math.abs(lat) > 90
      ) {
        return null;
      }
      return [lon, lat];
    },
  };
}

let cachedLandRings: LonLat[][] | null = null;

/** Decode quantized delta-encoded Natural Earth 1:110m TopoJSON polygons once and memoize. */
export function decodeLandRings(): LonLat[][] {
  if (cachedLandRings) return cachedLandRings;
  const { scale, translate } = LAND_110M.transform;
  const decodedArcs: LonLat[][] = LAND_110M.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    return arc.map(([dx, dy]) => {
      x += dx;
      y += dy;
      return [x * scale[0] + translate[0], y * scale[1] + translate[1]];
    });
  });

  const rings: LonLat[][] = [];
  for (const geom of LAND_110M.objects.land.geometries) {
    for (const poly of geom.arcs) {
      for (const ringIndices of poly) {
        const ring: LonLat[] = [];
        for (const rawIdx of ringIndices) {
          const rev = rawIdx < 0;
          const arc = decodedArcs[rev ? ~rawIdx : rawIdx];
          if (!arc) continue;
          const pts = rev ? [...arc].reverse() : arc;
          for (let i = ring.length > 0 ? 1 : 0; i < pts.length; i++) {
            ring.push(pts[i]);
          }
        }
        if (ring.length >= 3) rings.push(ring);
      }
    }
  }
  cachedLandRings = rings;
  return rings;
}

export type MapNodeKind =
  'home' | 'own' | 'city' | 'country' | 'impossible' | 'unknown' | 'anchored';

export interface MapNode {
  ttl: number;
  kind: MapNodeKind;
  ll: LonLat | null;
  db: LonLat | null;
  doubtful: boolean;
  hop: TraceHopRow | null;
  p: ScreenPt | null;
}

export interface MapGroup {
  p: ScreenPt;
  kind: MapNodeKind;
  nodes: MapNode[];
  ttls: number[];
}

export interface RouteSegment {
  a: MapNode;
  b: MapNode;
  parts: ScreenPt[][];
  dashed: boolean;
  lossy: boolean;
}

export interface LongJumpInfo {
  lastTtl: number;
  firstTtl: number;
  lastLl: LonLat;
  firstLl: LonLat;
  km: number;
  farTtls: number[];
}

const NODE_RANK: Record<MapNodeKind, number> = {
  home: 0,
  own: 0,
  city: 1,
  country: 2,
  impossible: 3,
  unknown: 4,
  anchored: 5,
};

const NODE_RAD: Record<MapNodeKind, number> = {
  home: 8,
  own: 8,
  city: 5,
  country: 13,
  impossible: 8,
  unknown: 7,
  anchored: 5,
};

export function buildMapNodes(
  hops: TraceHopRow[],
  home: HomeLocation | null,
): MapNode[] {
  const nodes: MapNode[] = [];
  const homeLl: LonLat | null =
    home && Number.isFinite(home.lat) && Number.isFinite(home.lon)
      ? [home.lon, home.lat]
      : null;
  if (homeLl) {
    nodes.push({
      ttl: 0,
      kind: 'home',
      ll: homeLl,
      db: null,
      doubtful: false,
      hop: null,
      p: null,
    });
  }

  for (const h of hops) {
    const g = h.geo;
    const node: MapNode = {
      ttl: h.ttl,
      kind: 'unknown',
      ll: null,
      db: null,
      doubtful: false,
      hop: h,
      p: null,
    };
    if (g && h.addr) {
      const pt: LonLat | null =
        g.lat != null &&
        g.lon != null &&
        Number.isFinite(g.lat) &&
        Number.isFinite(g.lon)
          ? [g.lon, g.lat]
          : null;
      if (g.level === 'own') {
        node.kind = 'own';
      } else if (g.level === 'city' && pt) {
        if (g.verdict === 'impossible') {
          node.kind = h.dest ? 'anchored' : 'impossible';
          node.db = pt;
        } else {
          node.kind = 'city';
          node.ll = pt;
          node.doubtful = g.verdict === 'doubtful';
        }
      } else if ((g.level === 'country' || g.level === 'city') && g.cc) {
        const cp = pt ?? COUNTRY_POINTS[g.cc] ?? null;
        if (cp) {
          node.kind = 'country';
          node.ll = cp;
        }
      }
    }
    nodes.push(node);
  }

  const firstPlace = nodes.find(
    (n) => n.kind === 'city' || n.kind === 'country',
  );
  const base = homeLl ?? firstPlace?.ll ?? null;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.kind === 'own') {
      n.ll = base;
    } else if (n.kind === 'anchored') {
      for (let j = i - 1; j >= 0 && !n.ll; j--) {
        if (nodes[j].kind === 'city' || nodes[j].kind === 'country') {
          n.ll = nodes[j].ll;
        }
      }
      if (!n.ll) n.ll = homeLl;
    }
  }

  return nodes;
}

/** Find central meridian minimizing longitude span (avoids cutting trans-Pacific routes). */
export function computeLonCenter(pts: LonLat[]): number {
  if (pts.length === 0) return 105;
  const sorted = pts.map((p) => normLon(p[0])).sort((a, b) => a - b);
  let bestGap = -1;
  let bestIdx = 0;
  for (let i = 0; i < sorted.length; i++) {
    const next = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + 360;
    const gap = next - sorted[i];
    if (gap > bestGap) {
      bestGap = gap;
      bestIdx = i;
    }
  }
  const start = bestIdx + 1 < sorted.length ? sorted[bestIdx + 1] : sorted[0];
  let end = sorted[bestIdx];
  if (end < start) end += 360;
  return normLon((start + end) / 2);
}

/** Detect an ocean / intercontinental jump > 4,500 km where the main part would be cramped. */
export function detectLongJump(nodes: MapNode[]): LongJumpInfo | null {
  const placed = nodes.filter((n) => n.ll != null);
  for (let i = 1; i < placed.length; i++) {
    const a = placed[i - 1];
    const b = placed[i];
    if (!a.ll || !b.ll) continue;
    const km = geoDistanceKm(a.ll, b.ll);
    if (km > 4500 && i >= 2) {
      return {
        lastTtl: a.ttl,
        firstTtl: b.ttl,
        lastLl: a.ll,
        firstLl: b.ll,
        km,
        farTtls: nodes.filter((n) => n.ttl > a.ttl).map((n) => n.ttl),
      };
    }
  }
  return null;
}

export function fitProjectionToNodes(
  nodes: MapNode[],
  width: number,
  height: number,
  zoomFactor = 1,
  panOffset: ScreenPt = [0, 0],
): EqualEarthProjection {
  const pts: LonLat[] = [];
  let prev: LonLat | null = null;
  for (const n of nodes) {
    if (!n.ll) continue;
    if (prev && (prev[0] !== n.ll[0] || prev[1] !== n.ll[1])) {
      const interp = geoInterpolate(prev, n.ll);
      for (let k = 1; k <= 6; k++) pts.push(interp(k / 7));
    }
    pts.push(n.ll);
    prev = n.ll;
  }

  if (pts.length === 0) {
    const baseScale = Math.min(width / 5.4, height / 2.8) * zoomFactor;
    return createEqualEarth(
      105,
      baseScale,
      width / 2 + panOffset[0],
      height / 2 + panOffset[1],
    );
  }

  const lc = Math.round(computeLonCenter(pts));
  const lats = pts.map((p) => p[1]);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const paddedPts: LonLat[] = [
    ...pts,
    [normLon(lc - 10), midLat],
    [normLon(lc + 10), midLat],
    [lc, Math.max(-80, midLat - 6)],
    [lc, Math.min(80, midLat + 6)],
  ];

  const unit = createEqualEarth(lc, 1, 0, 0);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of paddedPts) {
    const [x, y] = unit.project(p);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }

  const spanX = Math.max(0.08, maxX - minX);
  const spanY = Math.max(0.08, maxY - minY);
  const availW = Math.max(120, width * 0.68);
  const availH = Math.max(100, height * 0.62);
  const baseScale = Math.min(availW / spanX, availH / spanY);
  const scale = Math.max(
    width / 5.8,
    Math.min(baseScale * zoomFactor, width * 12),
  );

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const tx = width / 2 - cx * scale + panOffset[0];
  const ty = height / 2 - cy * scale + panOffset[1];
  return createEqualEarth(lc, scale, tx, ty);
}

export function projectGreatCircle(
  proj: EqualEarthProjection,
  a: LonLat,
  b: LonLat,
  width: number,
  steps = 48,
): ScreenPt[][] {
  const interp = geoInterpolate(a, b);
  const parts: ScreenPt[][] = [[]];
  for (let i = 0; i <= steps; i++) {
    const pt = proj.project(interp(i / steps));
    const cur = parts[parts.length - 1];
    if (
      cur.length > 0 &&
      Math.abs(pt[0] - cur[cur.length - 1][0]) > width * 0.45
    ) {
      parts.push([pt]);
    } else {
      cur.push(pt);
    }
  }
  return parts.filter((seg) => seg.length > 1);
}

export function layoutMapGeometry(
  nodes: MapNode[],
  proj: EqualEarthProjection,
  width: number,
  height: number,
  originTtl: number | null,
): { placed: MapNode[]; groups: MapGroup[]; segments: RouteSegment[] } {
  const working: MapNode[] = nodes.map((n) => ({
    ...n,
    p: n.ll ? proj.project(n.ll) : null,
  }));

  // Place unknown / impossible hops evenly along the line between surrounding known hops.
  let i = 0;
  while (i < working.length) {
    if (working[i].p) {
      i++;
      continue;
    }
    let j = i;
    while (j < working.length && !working[j].p) j++;
    const prev = i > 0 ? working[i - 1] : null;
    const next = j < working.length ? working[j] : null;
    const runLen = j - i;
    for (let k = 0; k < runLen; k++) {
      const node = working[i + k];
      if (prev?.p && next?.p) {
        const f = (k + 1) / (runLen + 1);
        node.p = [
          prev.p[0] + (next.p[0] - prev.p[0]) * f,
          prev.p[1] + (next.p[1] - prev.p[1]) * f,
        ];
      } else if (prev?.p) {
        node.p = [
          Math.min(width - 24, prev.p[0] + 24 * (k + 1)),
          Math.max(24, Math.min(height - 24, prev.p[1])),
        ];
      } else if (next?.p) {
        node.p = [next.p[0], next.p[1]];
      }
    }
    i = j;
  }

  const placed = working.filter((n) => n.p != null);

  // Union-Find grouping of touching markers.
  const parent = placed.map((_, idx) => idx);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let a = 0; a < placed.length; a++) {
    for (let b = a + 1; b < placed.length; b++) {
      const pa = placed[a].p!;
      const pb = placed[b].p!;
      const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
      if (d < NODE_RAD[placed[a].kind] + NODE_RAD[placed[b].kind] + 2) {
        parent[find(b)] = find(a);
      }
    }
  }

  const buckets = new Map<number, MapNode[]>();
  placed.forEach((n, idx) => {
    const r = find(idx);
    const list = buckets.get(r) ?? [];
    list.push(n);
    buckets.set(r, list);
  });

  const groups: MapGroup[] = [];
  for (const list of buckets.values()) {
    list.sort((a, b) => a.ttl - b.ttl);
    let best = list[0];
    for (const n of list) {
      if (
        NODE_RANK[n.kind] < NODE_RANK[best.kind] ||
        (NODE_RANK[n.kind] === NODE_RANK[best.kind] && n.ttl < best.ttl)
      ) {
        best = n;
      }
    }
    const anchor = best.p!;
    for (const n of list) n.p = [anchor[0], anchor[1]];
    groups.push({
      p: [anchor[0], anchor[1]],
      kind: best.kind,
      nodes: list,
      ttls: list.map((n) => n.ttl),
    });
  }
  groups.sort((a, b) => a.ttls[0] - b.ttls[0]);

  const segments: RouteSegment[] = [];
  for (let s = 1; s < placed.length; s++) {
    const a = placed[s - 1];
    const b = placed[s];
    if (!a.p || !b.p) continue;
    if (Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]) < 1) continue;
    const parts =
      a.ll && b.ll
        ? projectGreatCircle(proj, a.ll, b.ll, width, 40)
        : [[a.p, b.p]];
    const dashed =
      a.kind === 'unknown' ||
      b.kind === 'unknown' ||
      a.kind === 'impossible' ||
      b.kind === 'impossible';
    const lossy = originTtl != null && b.ttl >= originTtl;
    segments.push({ a, b, parts, dashed, lossy });
  }

  return { placed, groups, segments };
}

export interface PacketStep {
  ttl: number;
  p: ScreenPt;
  c: number; // monotone clock in ms
}

/** Build monotone RTT clock (`c_i >= c_{i-1} + 0.02 * c_dest`) for animated packet travel. */
export function buildPacketClock(placed: MapNode[]): PacketStep[] {
  const raw: Array<number | null> = placed.map((n) =>
    n.ttl === 0 ? 0 : (n.hop?.minMs ?? n.hop?.avgMs ?? null),
  );
  const c: number[] = raw.map((v) =>
    v != null && Number.isFinite(v) ? v : -1,
  );
  for (let i = 0; i < c.length; i++) {
    if (c[i] >= 0) continue;
    let b = i + 1;
    while (b < c.length && c[b] < 0) b++;
    const ca = i > 0 ? c[i - 1] : 0;
    const cb = b < c.length ? c[b] : ca;
    c[i] = ca + ((cb - ca) * 1) / Math.max(1, b - (i - 1));
  }
  const cd = Math.max(1, c[c.length - 1] || 10);
  for (let i = 1; i < c.length; i++) {
    c[i] = Math.max(c[i], c[i - 1] + 0.02 * cd);
  }
  return placed.map((n, idx) => ({
    ttl: n.ttl,
    p: n.p!,
    c: c[idx],
  }));
}

export function packetPointAt(
  steps: PacketStep[],
  clockMs: number,
): { p: ScreenPt; ttl: number } | null {
  if (steps.length === 0) return null;
  if (clockMs <= steps[0].c) return { p: steps[0].p, ttl: steps[0].ttl };
  for (let i = 1; i < steps.length; i++) {
    if (clockMs <= steps[i].c) {
      const span = steps[i].c - steps[i - 1].c;
      const f = span > 0 ? (clockMs - steps[i - 1].c) / span : 1;
      return {
        p: [
          steps[i - 1].p[0] + (steps[i].p[0] - steps[i - 1].p[0]) * f,
          steps[i - 1].p[1] + (steps[i].p[1] - steps[i - 1].p[1]) * f,
        ],
        ttl: steps[i].ttl,
      };
    }
  }
  const last = steps[steps.length - 1];
  return { p: last.p, ttl: last.ttl };
}

/**
 * Privacy-redacted copy of a trace for safe public PNG sharing (Whilo-Trace privacy rules):
 * - Masks own/private/CGNAT hops & leading ISP ASN hops ("hidden")
 * - Moves home & any city within 50 km of home to its country centroid
 * - Strips distKm from impossible/doubtful hops to prevent triangulation
 */
export function redactTraceForExport(trace: TraceSnapshot): {
  title: string;
  home: HomeLocation | null;
  hops: TraceHopRow[];
} {
  const homeCc = trace.home?.cc ?? null;
  const countryPt = homeCc ? (COUNTRY_POINTS[homeCc] ?? null) : null;
  const origHomeLl: LonLat | null = trace.home
    ? [trace.home.lon, trace.home.lat]
    : null;

  let firstPublicAsn: number | null = null;
  let publicSeen = 0;
  let leftIsp = false;

  const hops: TraceHopRow[] = trace.hops.map((h) => {
    const g = h.geo;
    if (!g) return { ...h };
    if (g.level === 'own' || g.special != null) {
      return {
        ...h,
        addr: 'hidden',
        name: null,
        geo: {
          ...g,
          city: null,
          region: null,
          lat: countryPt ? countryPt[1] : null,
          lon: countryPt ? countryPt[0] : null,
          distKm: null,
        },
      };
    }
    publicSeen++;
    if (firstPublicAsn == null && g.asn != null) firstPublicAsn = g.asn;
    if (!leftIsp) {
      const stillIsp =
        firstPublicAsn != null ? g.asn === firstPublicAsn : publicSeen <= 2;
      if (stillIsp && !h.dest) {
        return {
          ...h,
          addr: 'hidden',
          name: null,
          geo: {
            ...g,
            level: homeCc ? 'country' : 'none',
            city: null,
            region: null,
            lat: countryPt ? countryPt[1] : null,
            lon: countryPt ? countryPt[0] : null,
            asn: null,
            asOrg: null,
            distKm: null,
          },
        };
      }
      leftIsp = true;
    }

    const nearHome =
      origHomeLl != null &&
      g.lat != null &&
      g.lon != null &&
      geoDistanceKm(origHomeLl, [g.lon, g.lat]) <= 50;

    if (nearHome && g.cc && COUNTRY_POINTS[g.cc]) {
      const cp = COUNTRY_POINTS[g.cc];
      return {
        ...h,
        addr: h.dest ? h.addr : 'hidden',
        name: null,
        geo: {
          ...g,
          level: 'country',
          city: null,
          region: null,
          lat: cp[1],
          lon: cp[0],
          distKm: null,
        },
      };
    }

    return {
      ...h,
      geo: {
        ...g,
        distKm:
          g.verdict === 'impossible' || g.verdict === 'doubtful'
            ? null
            : g.distKm,
      },
    };
  });

  const redactedHome: HomeLocation | null =
    trace.home && countryPt
      ? {
          lat: countryPt[1],
          lon: countryPt[0],
          city: null,
          cc: homeCc,
          country: trace.home.country,
          manual: false,
          ttl: null,
        }
      : null;

  const isPrivateHost =
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|127\.)/.test(
      trace.host,
    );

  return {
    title: isPrivateHost ? 'route (redacted)' : trace.host,
    home: redactedHome,
    hops,
  };
}
