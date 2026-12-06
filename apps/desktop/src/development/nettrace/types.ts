export type ProbeKind = 'icmp';

export type HopStatus =
  'ok' | 'silent' | 'rate_limited' | 'lossy' | 'no_reply' | 'unreachable';

export type RouteChangeKind = 'address' | 'router' | 'length';

export type SpecialIpKind =
  | 'private'
  | 'cgnat'
  | 'loopback'
  | 'link_local'
  | 'documentation'
  | 'benchmarking'
  | 'multicast'
  | 'reserved';

export type GeoLevel = 'own' | 'city' | 'country' | 'none';

export type PhysicsVerdict = 'ok' | 'doubtful' | 'impossible';

export type NetTraceMode = 'real' | 'sim';

export type CompareVerdict =
  'new' | 'gone' | 'rerouted' | 'worse' | 'better' | 'same';

export interface LatLon {
  lat: number;
  lon: number;
}

export interface Bucket {
  tsMs: number;
  sent: number;
  recv: number;
  lostPath: number;
  lostPartial: number;
  avgMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  jitterMs: number | null;
}

export interface HopGeo {
  level: GeoLevel;
  special: SpecialIpKind | null;
  city: string | null;
  region: string | null;
  cc: string | null;
  country: string | null;
  lat: number | null;
  lon: number | null;
  asn: number | null;
  asOrg: string | null;
  distKm: number | null;
  fiberMs: number | null;
  vacuumMs: number | null;
  rttMs: number | null;
  extraMs: number | null;
  verdict: PhysicsVerdict | null;
}

export interface HomeLocation {
  lat: number;
  lon: number;
  city: string | null;
  cc: string | null;
  country: string | null;
  manual: boolean;
  ttl: number | null;
}

export interface Verdict {
  rounds: number;
  notSentRounds: number;
  destTtl: number | null;
  destLossPct: number | null;
  destAvgMs: number | null;
  originTtl: number | null;
  originAddr: string | null;
  silentHops: number[];
  rateLimitedHops: number[];
  unreachableHops: number[];
}

export interface RouteChange {
  tsMs: number;
  kind: RouteChangeKind;
  ttl: number | null;
  before: string | null;
  after: string | null;
  beforeLen: number | null;
  afterLen: number | null;
}

export interface NetTraceSettings {
  mode: NetTraceMode;
  ppsLimit: number;
  warnMs: number;
  badMs: number;
  alertLossPct: number;
  alertsEnabled: boolean;
  retentionDays: number;
  publicGeoLookup: boolean;
  manualHome: LatLon | null;
}

export interface TargetConfigRow {
  id: number;
  host: string;
  intervalMs: number;
  paused: boolean;
  createdMs: number;
}

export interface OverviewRow {
  rowKey: string;
  kind: 'target' | 'pin';
  targetId: number;
  host: string;
  dst: string | null;
  ttl: number | null;
  hopAddr: string | null;
  hopName: string | null;
  intervalMs: number;
  paused: boolean;
  status: HopStatus;
  silent: boolean;
  lossPct: number | null;
  partialLossPct: number | null;
  sent: number;
  avgMs: number | null;
  minMs: number | null;
  lastMs: number | null;
  jitterMs: number | null;
  originTtl: number | null;
  error: string | null;
  buckets: Bucket[];
}

export interface AlertEventDto {
  id: string;
  targetId: number;
  host: string;
  kind: 'down' | 'loss';
  active: boolean;
  message: string;
  tsMs: number;
}

export interface OverviewSnapshot {
  mode: NetTraceMode;
  nowMs: number;
  fromMs: number;
  toMs: number;
  bucketMs: number;
  rows: OverviewRow[];
  findings: string[];
  alerts: AlertEventDto[];
  recentHosts: string[];
  ppsSent: number;
  ppsLimit: number;
  ppsSkipped: boolean;
  dbBytes: number;
  targetCount: number;
  pinCount: number;
  settings: NetTraceSettings;
}

export interface TraceHopRow {
  ttl: number;
  addr: string | null;
  name: string | null;
  sent: number;
  recv: number;
  lossPct: number;
  lastMs: number | null;
  lastLost: boolean;
  avgMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  jitterMs: number | null;
  status: HopStatus;
  dest: boolean;
  isLossOrigin: boolean;
  pinned: boolean;
  geo: HopGeo | null;
}

export interface TraceSnapshot {
  mode: NetTraceMode;
  targetId: number;
  host: string;
  dst: string | null;
  probe: ProbeKind;
  intervalMs: number;
  paused: boolean;
  error: string | null;
  nowMs: number;
  fromMs: number;
  toMs: number;
  bucketMs: number;
  selectedTtl: number | null;
  verdict: Verdict;
  findings: string[];
  hops: TraceHopRow[];
  home: HomeLocation | null;
  changes: RouteChange[];
  destBuckets: Bucket[];
  selectedHopBuckets: Bucket[];
  latestRoundReached: boolean | null;
  latestRoundPathLen: number | null;
  latestRoundTsMs: number | null;
}

export interface HistoryStripCell {
  tsMs: number;
  rounds: number;
  lostRounds: number;
  lossPct: number;
  avgMs: number | null;
}

export interface HistoryStripSnapshot {
  spanMs: number;
  fromMs: number;
  toMs: number;
  stepMs: number;
  cells: HistoryStripCell[];
  earliestMs: number | null;
}

export interface CompareHopRow {
  ttl: number;
  beforeAddr: string | null;
  afterAddr: string | null;
  beforeName: string | null;
  afterName: string | null;
  beforeLossPct: number | null;
  afterLossPct: number | null;
  beforeAvgMs: number | null;
  afterAvgMs: number | null;
  lossDeltaPct: number | null;
  avgDeltaMs: number | null;
  verdict: CompareVerdict;
}

export interface CompareSnapshot {
  targetId: number;
  host: string;
  fromAMs: number;
  toAMs: number;
  fromBMs: number;
  toBMs: number;
  roundsA: number;
  roundsB: number;
  destLossA: number | null;
  destLossB: number | null;
  destAvgA: number | null;
  destAvgB: number | null;
  rows: CompareHopRow[];
}

export interface ReportExportResult {
  format: string;
  filePath: string | null;
  content: string;
  byteLen: number;
}

export const WINDOW_OPTIONS = [
  { secs: 300, label: '5 分钟' },
  { secs: 600, label: '10 分钟' },
  { secs: 1800, label: '30 分钟' },
  { secs: 3600, label: '1 小时' },
  { secs: 21600, label: '6 小时' },
  { secs: 86400, label: '24 小时' },
] as const;

export const INTERVAL_OPTIONS = [
  { ms: 500, label: '0.5s' },
  { ms: 1000, label: '1s' },
  { ms: 2500, label: '2.5s' },
  { ms: 5000, label: '5s' },
  { ms: 10000, label: '10s' },
  { ms: 30000, label: '30s' },
  { ms: 60000, label: '60s' },
] as const;

export function hopStatusLabel(status: HopStatus): string {
  switch (status) {
    case 'ok':
      return '正常';
    case 'silent':
      return '静默';
    case 'rate_limited':
      return '限速';
    case 'lossy':
      return '丢包';
    case 'no_reply':
      return '无响应';
    case 'unreachable':
      return '不可达';
  }
}

export function formatMs(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return v < 10 ? v.toFixed(1) : Math.round(v).toString();
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatClockTime(tsMs: number, withDate = false): string {
  const d = new Date(tsMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  if (!withDate) return `${hh}:${mm}:${ss}`;
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${mo}-${da} ${hh}:${mm}`;
}
