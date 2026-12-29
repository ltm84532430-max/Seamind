import { invoke } from '@tauri-apps/api/core';

export type DeviceKind =
  'HOST' | 'SERVER' | 'SWITCH' | 'ROUTER' | 'NAT_GATEWAY';
export type FirewallAction = 'allow' | 'deny';
export type FrameStatus =
  | 'delivered'
  | 'droppedLoss'
  | 'droppedLinkDown'
  | 'droppedTtl'
  | 'droppedAcl'
  | 'droppedMtu'
  | 'fragmented';

export interface NicConfig {
  id: string;
  name: string;
  mac: string;
  ip: string | null;
  netmask: string;
  isWan: boolean;
}

export interface RouteEntry {
  dest: string;
  mask: string;
  nextHop: string | null;
  nicId: string;
  metric: number;
}

export interface FirewallRule {
  action: FirewallAction;
  proto: string;
  srcCidr: string;
  dstPort: number | null;
}

export interface DnsRecord {
  domain: string;
  ip: string;
}

export interface ServiceConfig {
  dnsEnabled: boolean;
  dnsRecords: DnsRecord[];
  httpEnabled: boolean;
  httpPort: number;
  httpBody: string;
  echoEnabled: boolean;
  echoPort: number;
  dhcpEnabled: boolean;
  dhcpPoolStart: string;
  dhcpPoolEnd: string;
  dhcpMask: string;
  dhcpGateway: string;
  dhcpDns: string;
}

export interface NetNode {
  id: string;
  name: string;
  kind: DeviceKind;
  x: number;
  y: number;
  nics: NicConfig[];
  defaultGateway: string | null;
  dnsServer: string | null;
  routes: RouteEntry[];
  firewallRules: FirewallRule[];
  services: ServiceConfig;
}

export interface NetLink {
  id: string;
  aNodeId: string;
  aNicId: string;
  bNodeId: string;
  bNicId: string;
  latencyMs: number;
  bandwidthMbps: number;
  lossRate: number;
  mtu: number;
  up: boolean;
}

export interface NetTopology {
  id: string;
  name: string;
  description: string;
  nodes: NetNode[];
  links: NetLink[];
}

export interface LinkPatch {
  latencyMs?: number | null;
  bandwidthMbps?: number | null;
  lossRate?: number | null;
  mtu?: number | null;
  up?: boolean | null;
}

export interface FrameTraceEvent {
  id: number;
  departUs: number;
  arriveUs: number;
  linkId: string;
  fromNodeId: string;
  fromNicId: string;
  toNodeId: string;
  toNicId: string;
  protocol: string;
  srcMac: string;
  dstMac: string;
  srcIp: string | null;
  dstIp: string | null;
  ttl: number | null;
  srcPort: number | null;
  dstPort: number | null;
  byteLen: number;
  info: string;
  status: FrameStatus;
}

export interface SatEntryView {
  mac: string;
  nicId: string;
  learnedAtMs: number;
}

export interface ArpEntryView {
  ip: string;
  mac: string;
  updatedAtMs: number;
}

export interface NatEntryView {
  proto: string;
  lanIp: string;
  lanPort: number;
  wanIp: string;
  wanPort: number;
  remoteIp: string;
  remotePort: number;
}

export interface TcpSocketView {
  localIp: string;
  localPort: number;
  remoteIp: string;
  remotePort: number;
  state: string;
  sndUna: number;
  sndNxt: number;
  rcvNxt: number;
  cwnd: number;
  ssthresh: number;
  retransmits: number;
}

export interface NodeInspectSnapshot {
  nodeId: string;
  name: string;
  kind: DeviceKind;
  nics: NicConfig[];
  defaultGateway: string | null;
  dnsServer: string | null;
  satTable: SatEntryView[];
  arpTable: ArpEntryView[];
  routes: RouteEntry[];
  natTable: NatEntryView[];
  tcpSockets: TcpSocketView[];
  logLines: string[];
}

export interface NetSessionSnapshot {
  topology: NetTopology;
  simTimeUs: number;
  pendingEvents: number;
  totalFrames: number;
  traces: FrameTraceEvent[];
}

export interface CommandRunResult {
  ok: boolean;
  nodeId: string;
  command: string;
  stdout: string;
  newTraces: FrameTraceEvent[];
  snapshot: NetSessionSnapshot;
}

// =============================================================================
// Tauri Native Rust Engine Bridge (crates/seamind-net)
// =============================================================================

export async function netGetPresets(): Promise<NetTopology[]> {
  return invoke<NetTopology[]>('net_get_presets');
}

export async function netSyncTopology(
  sessionId: string,
  topology: NetTopology,
): Promise<NetSessionSnapshot> {
  return invoke<NetSessionSnapshot>('net_sync_topology', {
    sessionId,
    topology,
  });
}

export async function netResetSession(
  sessionId: string,
  topology: NetTopology,
): Promise<NetSessionSnapshot> {
  return invoke<NetSessionSnapshot>('net_reset_session', {
    sessionId,
    topology,
  });
}

export async function netUpdateLink(
  sessionId: string,
  linkId: string,
  patch: LinkPatch,
): Promise<NetSessionSnapshot> {
  return invoke<NetSessionSnapshot>('net_update_link', {
    sessionId,
    linkId,
    patch,
  });
}

export async function netRunCommand(
  sessionId: string,
  nodeId: string,
  commandLine: string,
): Promise<CommandRunResult> {
  return invoke<CommandRunResult>('net_run_command', {
    sessionId,
    nodeId,
    commandLine,
  });
}

export async function netStepEvents(
  sessionId: string,
  maxEvents: number,
): Promise<NetSessionSnapshot> {
  return invoke<NetSessionSnapshot>('net_step_events', {
    sessionId,
    maxEvents,
  });
}

export async function netRunUntilIdle(
  sessionId: string,
  maxEvents?: number,
): Promise<NetSessionSnapshot> {
  return invoke<NetSessionSnapshot>('net_run_until_idle', {
    sessionId,
    maxEvents: maxEvents ?? null,
  });
}

export async function netInspectNode(
  sessionId: string,
  nodeId: string,
): Promise<NodeInspectSnapshot> {
  return invoke<NodeInspectSnapshot>('net_inspect_node', {
    sessionId,
    nodeId,
  });
}

export async function netExportPcap(
  sessionId: string,
  linkId?: string,
  nodeId?: string,
): Promise<string> {
  return invoke<string>('net_export_pcap', {
    sessionId,
    linkId: linkId ?? null,
    nodeId: nodeId ?? null,
  });
}
