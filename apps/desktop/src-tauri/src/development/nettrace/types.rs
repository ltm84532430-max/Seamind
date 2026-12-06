use serde::{Deserialize, Serialize};
use std::net::IpAddr;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProbeKind {
    #[default]
    Icmp,
}

impl ProbeKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Icmp => "icmp",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "icmp" => Self::Icmp,
            _ => Self::Icmp,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReplyKind {
    Echo,
    TimeExceeded,
    Unreachable,
    Timeout,
    Error,
}

impl ReplyKind {
    pub fn answered(self) -> bool {
        matches!(self, Self::Echo | Self::TimeExceeded | Self::Unreachable)
    }

    pub fn code(self) -> u8 {
        match self {
            Self::Echo => 0,
            Self::TimeExceeded => 1,
            Self::Unreachable => 2,
            Self::Timeout => 3,
            Self::Error => 4,
        }
    }

    pub fn from_code(c: u8) -> Self {
        match c {
            0 => Self::Echo,
            1 => Self::TimeExceeded,
            2 => Self::Unreachable,
            3 => Self::Timeout,
            _ => Self::Error,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HopSample {
    pub ttl: u8,
    pub addr: Option<IpAddr>,
    pub rtt_us: Option<u32>,
    pub kind: ReplyKind,
}

impl HopSample {
    pub fn lost(ttl: u8, kind: ReplyKind) -> Self {
        Self {
            ttl,
            addr: None,
            rtt_us: None,
            kind,
        }
    }

    pub fn rtt_ms(&self) -> Option<f64> {
        self.rtt_us.map(|us| f64::from(us) / 1000.0)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoundRecord {
    pub ts_ms: i64,
    #[serde(default)]
    pub probe: ProbeKind,
    pub dst: IpAddr,
    pub path_len: u8,
    pub reached: bool,
    pub hops: Vec<HopSample>,
}

impl RoundRecord {
    pub fn hop(&self, ttl: u8) -> Option<&HopSample> {
        let idx = usize::from(ttl).checked_sub(1)?;
        match self.hops.get(idx) {
            Some(h) if h.ttl == ttl => Some(h),
            _ => self.hops.iter().find(|h| h.ttl == ttl),
        }
    }

    pub fn destination(&self) -> Option<&HopSample> {
        if self.reached {
            self.hop(self.path_len)
        } else {
            None
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HopStatus {
    Ok,
    Silent,
    RateLimited,
    Lossy,
    NoReply,
    Unreachable,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HopStats {
    pub ttl: u8,
    pub addr: Option<IpAddr>,
    pub sent: u32,
    pub recv: u32,
    pub unreachable: u32,
    pub loss_pct: f64,
    pub last_ms: Option<f64>,
    pub last_lost: bool,
    pub avg_ms: Option<f64>,
    pub min_ms: Option<f64>,
    pub max_ms: Option<f64>,
    pub jitter_ms: Option<f64>,
    pub status: HopStatus,
    pub dest: bool,
    pub is_loss_origin: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Verdict {
    pub rounds: u32,
    pub not_sent_rounds: u32,
    pub dest_ttl: Option<u8>,
    pub dest_loss_pct: Option<f64>,
    pub dest_avg_ms: Option<f64>,
    pub origin_ttl: Option<u8>,
    pub origin_addr: Option<String>,
    pub silent_hops: Vec<u8>,
    pub rate_limited_hops: Vec<u8>,
    pub unreachable_hops: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RouteChangeKind {
    Address,
    Router,
    Length,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteChange {
    pub ts_ms: i64,
    pub kind: RouteChangeKind,
    pub ttl: Option<u8>,
    pub before: Option<String>,
    pub after: Option<String>,
    pub before_len: Option<u8>,
    pub after_len: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bucket {
    pub ts_ms: i64,
    pub sent: u32,
    pub recv: u32,
    pub lost_path: u32,
    pub lost_partial: u32,
    pub avg_ms: Option<f64>,
    pub min_ms: Option<f64>,
    pub max_ms: Option<f64>,
    pub jitter_ms: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpecialIpKind {
    Private,
    Cgnat,
    Loopback,
    LinkLocal,
    Documentation,
    Benchmarking,
    Multicast,
    Reserved,
}

impl SpecialIpKind {
    pub fn is_own(self) -> bool {
        matches!(
            self,
            Self::Private | Self::Cgnat | Self::Loopback | Self::LinkLocal
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GeoLevel {
    Own,
    City,
    Country,
    #[default]
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PhysicsVerdict {
    Ok,
    Doubtful,
    Impossible,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LatLon {
    pub lat: f64,
    pub lon: f64,
}

impl LatLon {
    pub fn new(lat: f64, lon: f64) -> Self {
        Self { lat, lon }
    }

    pub fn is_valid(self) -> bool {
        self.lat.is_finite()
            && self.lon.is_finite()
            && (-90.0..=90.0).contains(&self.lat)
            && (-180.0..=180.0).contains(&self.lon)
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HopGeo {
    pub level: GeoLevel,
    pub special: Option<SpecialIpKind>,
    pub city: Option<String>,
    pub region: Option<String>,
    pub cc: Option<String>,
    pub country: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub asn: Option<u32>,
    pub as_org: Option<String>,
    pub dist_km: Option<f64>,
    pub fiber_ms: Option<f64>,
    pub vacuum_ms: Option<f64>,
    pub rtt_ms: Option<f64>,
    pub extra_ms: Option<f64>,
    pub verdict: Option<PhysicsVerdict>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeLocation {
    pub lat: f64,
    pub lon: f64,
    pub city: Option<String>,
    pub cc: Option<String>,
    pub country: Option<String>,
    pub manual: bool,
    pub ttl: Option<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NetTraceMode {
    Real,
    Sim,
}

impl Default for NetTraceMode {
    fn default() -> Self {
        Self::Real
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetTraceSettings {
    pub mode: NetTraceMode,
    pub pps_limit: u32,
    pub warn_ms: f64,
    pub bad_ms: f64,
    pub alert_loss_pct: f64,
    pub alerts_enabled: bool,
    pub retention_days: u32,
    pub public_geo_lookup: bool,
    pub manual_home: Option<LatLon>,
}

impl Default for NetTraceSettings {
    fn default() -> Self {
        Self {
            mode: NetTraceMode::Real,
            pps_limit: super::budget::DEFAULT_PPS,
            warn_ms: 100.0,
            bad_ms: 200.0,
            alert_loss_pct: 10.0,
            alerts_enabled: true,
            retention_days: 30,
            public_geo_lookup: false,
            manual_home: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetConfigRow {
    pub id: i64,
    pub host: String,
    pub interval_ms: u64,
    pub paused: bool,
    pub created_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinConfigRow {
    pub target_id: i64,
    pub ttl: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverviewRow {
    pub row_key: String,
    pub kind: String, // "target" | "pin"
    pub target_id: i64,
    pub host: String,
    pub dst: Option<String>,
    pub ttl: Option<u8>,
    pub hop_addr: Option<String>,
    pub hop_name: Option<String>,
    pub interval_ms: u64,
    pub paused: bool,
    pub status: HopStatus,
    pub silent: bool,
    pub loss_pct: Option<f64>,
    pub partial_loss_pct: Option<f64>,
    pub sent: u32,
    pub avg_ms: Option<f64>,
    pub min_ms: Option<f64>,
    pub last_ms: Option<f64>,
    pub jitter_ms: Option<f64>,
    pub origin_ttl: Option<u8>,
    pub error: Option<String>,
    pub buckets: Vec<Bucket>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertEventDto {
    pub id: String,
    pub target_id: i64,
    pub host: String,
    pub kind: String, // "down" | "loss"
    pub active: bool,
    pub message: String,
    pub ts_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverviewSnapshot {
    pub mode: NetTraceMode,
    pub now_ms: i64,
    pub from_ms: i64,
    pub to_ms: i64,
    pub bucket_ms: i64,
    pub rows: Vec<OverviewRow>,
    pub findings: Vec<String>,
    pub alerts: Vec<AlertEventDto>,
    pub recent_hosts: Vec<String>,
    pub pps_sent: f64,
    pub pps_limit: u32,
    pub pps_skipped: bool,
    pub db_bytes: u64,
    pub target_count: usize,
    pub pin_count: usize,
    pub settings: NetTraceSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceHopRow {
    pub ttl: u8,
    pub addr: Option<String>,
    pub name: Option<String>,
    pub sent: u32,
    pub recv: u32,
    pub loss_pct: f64,
    pub last_ms: Option<f64>,
    pub last_lost: bool,
    pub avg_ms: Option<f64>,
    pub min_ms: Option<f64>,
    pub max_ms: Option<f64>,
    pub jitter_ms: Option<f64>,
    pub status: HopStatus,
    pub dest: bool,
    pub is_loss_origin: bool,
    pub pinned: bool,
    pub geo: Option<HopGeo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceSnapshot {
    pub mode: NetTraceMode,
    pub target_id: i64,
    pub host: String,
    pub dst: Option<String>,
    pub probe: ProbeKind,
    pub interval_ms: u64,
    pub paused: bool,
    pub error: Option<String>,
    pub now_ms: i64,
    pub from_ms: i64,
    pub to_ms: i64,
    pub bucket_ms: i64,
    pub selected_ttl: Option<u8>,
    pub verdict: Verdict,
    pub findings: Vec<String>,
    pub hops: Vec<TraceHopRow>,
    pub home: Option<HomeLocation>,
    pub changes: Vec<RouteChange>,
    pub dest_buckets: Vec<Bucket>,
    pub selected_hop_buckets: Vec<Bucket>,
    pub latest_round_reached: Option<bool>,
    pub latest_round_path_len: Option<u8>,
    pub latest_round_ts_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryStripCell {
    pub ts_ms: i64,
    pub rounds: u32,
    pub lost_rounds: u32,
    pub loss_pct: f64,
    pub avg_ms: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryStripSnapshot {
    pub span_ms: i64,
    pub from_ms: i64,
    pub to_ms: i64,
    pub step_ms: i64,
    pub cells: Vec<HistoryStripCell>,
    pub earliest_ms: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CompareVerdict {
    New,
    Gone,
    Rerouted,
    Worse,
    Better,
    Same,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareHopRow {
    pub ttl: u8,
    pub before_addr: Option<String>,
    pub after_addr: Option<String>,
    pub before_name: Option<String>,
    pub after_name: Option<String>,
    pub before_loss_pct: Option<f64>,
    pub after_loss_pct: Option<f64>,
    pub before_avg_ms: Option<f64>,
    pub after_avg_ms: Option<f64>,
    pub loss_delta_pct: Option<f64>,
    pub avg_delta_ms: Option<f64>,
    pub verdict: CompareVerdict,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompareSnapshot {
    pub target_id: i64,
    pub host: String,
    pub from_a_ms: i64,
    pub to_a_ms: i64,
    pub from_b_ms: i64,
    pub to_b_ms: i64,
    pub rounds_a: u32,
    pub rounds_b: u32,
    pub dest_loss_a: Option<f64>,
    pub dest_loss_b: Option<f64>,
    pub dest_avg_a: Option<f64>,
    pub dest_avg_b: Option<f64>,
    pub rows: Vec<CompareHopRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportExportResult {
    pub format: String,
    pub file_path: Option<String>,
    pub content: String,
    pub byte_len: usize,
}
