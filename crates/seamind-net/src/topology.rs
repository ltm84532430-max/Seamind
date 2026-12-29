use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum DeviceKind {
    Host,
    Server,
    Switch,
    Router,
    NatGateway,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NicConfig {
    pub id: String,
    pub name: String,
    pub mac: String,
    pub ip: Option<String>,
    #[serde(default = "default_netmask")]
    pub netmask: String,
    #[serde(default)]
    pub is_wan: bool,
}

fn default_netmask() -> String {
    "255.255.255.0".into()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteEntry {
    pub dest: String,
    pub mask: String,
    pub next_hop: Option<String>,
    pub nic_id: String,
    #[serde(default = "default_metric")]
    pub metric: u8,
}

fn default_metric() -> u8 {
    1
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FirewallAction {
    Allow,
    Deny,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FirewallRule {
    pub action: FirewallAction,
    /// "any" | "tcp" | "udp" | "icmp"
    pub proto: String,
    /// Optional prefix filter e.g. "192.168.1.0/24" or "*"
    #[serde(default = "default_any")]
    pub src_cidr: String,
    pub dst_port: Option<u16>,
}

fn default_any() -> String {
    "*".into()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsRecord {
    pub domain: String,
    pub ip: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServiceConfig {
    #[serde(default)]
    pub dns_enabled: bool,
    #[serde(default)]
    pub dns_records: Vec<DnsRecord>,
    #[serde(default)]
    pub http_enabled: bool,
    #[serde(default = "default_http_port")]
    pub http_port: u16,
    #[serde(default)]
    pub http_body: String,
    #[serde(default)]
    pub echo_enabled: bool,
    #[serde(default = "default_echo_port")]
    pub echo_port: u16,
    #[serde(default)]
    pub dhcp_enabled: bool,
    #[serde(default)]
    pub dhcp_pool_start: String,
    #[serde(default)]
    pub dhcp_pool_end: String,
    #[serde(default)]
    pub dhcp_mask: String,
    #[serde(default)]
    pub dhcp_gateway: String,
    #[serde(default)]
    pub dhcp_dns: String,
}

fn default_http_port() -> u16 {
    80
}
fn default_echo_port() -> u16 {
    55555
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetNode {
    pub id: String,
    pub name: String,
    pub kind: DeviceKind,
    pub x: i32,
    pub y: i32,
    pub nics: Vec<NicConfig>,
    pub default_gateway: Option<String>,
    pub dns_server: Option<String>,
    #[serde(default)]
    pub routes: Vec<RouteEntry>,
    #[serde(default)]
    pub firewall_rules: Vec<FirewallRule>,
    #[serde(default)]
    pub services: ServiceConfig,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetLink {
    pub id: String,
    pub a_node_id: String,
    pub a_nic_id: String,
    pub b_node_id: String,
    pub b_nic_id: String,
    #[serde(default = "default_latency")]
    pub latency_ms: u32,
    #[serde(default = "default_bw")]
    pub bandwidth_mbps: u32,
    #[serde(default)]
    pub loss_rate: f32,
    #[serde(default = "default_mtu")]
    pub mtu: u16,
    #[serde(default = "default_up")]
    pub up: bool,
}

fn default_latency() -> u32 {
    5
}
fn default_bw() -> u32 {
    100
}
fn default_mtu() -> u16 {
    1500
}
fn default_up() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetTopology {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub nodes: Vec<NetNode>,
    pub links: Vec<NetLink>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkPatch {
    pub latency_ms: Option<u32>,
    pub bandwidth_mbps: Option<u32>,
    pub loss_rate: Option<f32>,
    pub mtu: Option<u16>,
    pub up: Option<bool>,
}

// =============================================================================
// Trace, Inspection & Command Result DTOs
// =============================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FrameStatus {
    Delivered,
    DroppedLoss,
    DroppedLinkDown,
    DroppedTtl,
    DroppedAcl,
    DroppedMtu,
    Fragmented,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameTraceEvent {
    pub id: u64,
    pub depart_us: u64,
    pub arrive_us: u64,
    pub link_id: String,
    pub from_node_id: String,
    pub from_nic_id: String,
    pub to_node_id: String,
    pub to_nic_id: String,
    pub protocol: String,
    pub src_mac: String,
    pub dst_mac: String,
    pub src_ip: Option<String>,
    pub dst_ip: Option<String>,
    pub ttl: Option<u8>,
    pub src_port: Option<u16>,
    pub dst_port: Option<u16>,
    pub byte_len: usize,
    pub info: String,
    pub status: FrameStatus,
    /// Full RFC wire-format Ethernet II frame bytes (skip serialization overhead unless needed; kept in Rust for PCAP export)
    #[serde(skip)]
    pub raw_bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SatEntryView {
    pub mac: String,
    pub nic_id: String,
    pub learned_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArpEntryView {
    pub ip: String,
    pub mac: String,
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NatEntryView {
    pub proto: String,
    pub lan_ip: String,
    pub lan_port: u16,
    pub wan_ip: String,
    pub wan_port: u16,
    pub remote_ip: String,
    pub remote_port: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TcpSocketView {
    pub local_ip: String,
    pub local_port: u16,
    pub remote_ip: String,
    pub remote_port: u16,
    pub state: String,
    pub snd_una: u32,
    pub snd_nxt: u32,
    pub rcv_nxt: u32,
    pub cwnd: u32,
    pub ssthresh: u32,
    pub retransmits: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeInspectSnapshot {
    pub node_id: String,
    pub name: String,
    pub kind: DeviceKind,
    pub nics: Vec<NicConfig>,
    pub default_gateway: Option<String>,
    pub dns_server: Option<String>,
    pub sat_table: Vec<SatEntryView>,
    pub arp_table: Vec<ArpEntryView>,
    pub routes: Vec<RouteEntry>,
    pub nat_table: Vec<NatEntryView>,
    pub tcp_sockets: Vec<TcpSocketView>,
    pub log_lines: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetSessionSnapshot {
    pub topology: NetTopology,
    pub sim_time_us: u64,
    pub pending_events: usize,
    pub total_frames: usize,
    pub traces: Vec<FrameTraceEvent>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandRunResult {
    pub ok: bool,
    pub node_id: String,
    pub command: String,
    pub stdout: String,
    pub new_traces: Vec<FrameTraceEvent>,
    pub snapshot: NetSessionSnapshot,
}
