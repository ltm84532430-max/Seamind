//! Deterministic zero-network simulator faithfully preserving Whilo-Trace's 11 scenarios
//! plus instant historical backfill for interactive simulation drills.

use super::probe::{Prober, RoundSpec, MAX_TTL};
use super::stats::assemble_round;
use super::types::{HopSample, ReplyKind, RoundRecord};
use std::collections::HashMap;
use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const SIM_BASE: u32 = u32::from_be_bytes([198, 18, 0, 0]);
const GOLDEN: u64 = 0x9e37_79b9_7f4a_7c15;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scenario {
    Mixed,
    Down,
    Unreachable,
    Loss,
    Flaky,
    Silent,
    Limit,
    Far,
    Jitter,
    Offline,
    Outage,
}

const SCENARIOS: [Scenario; 11] = [
    Scenario::Mixed,
    Scenario::Down,
    Scenario::Unreachable,
    Scenario::Loss,
    Scenario::Flaky,
    Scenario::Silent,
    Scenario::Limit,
    Scenario::Far,
    Scenario::Jitter,
    Scenario::Offline,
    Scenario::Outage,
];

fn fnv1a_mix(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    splitmix(h)
}

fn splitmix(mut z: u64) -> u64 {
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}

struct Rng(u64);
impl Rng {
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(GOLDEN);
        splitmix(self.0)
    }
    fn unit(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / ((1u64 << 53) as f64)
    }
    fn bell(&mut self) -> f64 {
        (self.unit() + self.unit() + self.unit()) / 3.0 - 0.5
    }
    fn chance(&mut self, p: f64) -> bool {
        self.unit() < p
    }
}

pub fn scenario_of_name(name: &str) -> Scenario {
    let tokens: Vec<&str> = name.split(['.', '-']).filter(|s| !s.is_empty()).collect();
    let has = |w: &str| tokens.iter().any(|&t| t == w);
    if has("down") {
        Scenario::Down
    } else if has("unreachable") {
        Scenario::Unreachable
    } else if has("loss") {
        Scenario::Loss
    } else if has("flaky") {
        Scenario::Flaky
    } else if has("silent") {
        Scenario::Silent
    } else if has("limit") {
        Scenario::Limit
    } else if has("far") {
        Scenario::Far
    } else if has("jitter") {
        Scenario::Jitter
    } else if has("offline") {
        Scenario::Offline
    } else if has("outage") {
        Scenario::Outage
    } else {
        Scenario::Mixed
    }
}

#[derive(Debug, Clone)]
struct Episodes {
    every_s: i64,
    last_s: i64,
    offset_s: i64,
    from: u8,
    share: f64,
}

#[derive(Debug, Clone)]
struct PathModel {
    seed: u64,
    len: u8,
    base_ms: f64,
    silent: Option<u8>,
    limit: Option<(u8, f64)>,
    loss: Option<(u8, f64)>,
    episodes: Option<Episodes>,
    dead_after: Option<u8>,
    unreachable: bool,
    spikes: f64,
    spike_from: u8,
    offline: Option<(i64, i64, i64)>,
}

impl PathModel {
    fn to(dst: Ipv4Addr) -> Self {
        let oct = dst.octets();
        if dst.is_private() || dst.is_loopback() || dst.is_link_local() {
            return Self::simple(dst, 1, 0.5);
        }
        if oct[0] == 100 && (oct[1] & 0b1100_0000) == 64 {
            return Self::simple(dst, 2, 3.0);
        }
        let u = u32::from_be_bytes(oct);
        let scenario = if oct[0] == 192 && oct[1] == 0 && oct[2] == 2 {
            Scenario::Down
        } else if (u & 0xfffe_0000) == SIM_BASE {
            let idx = ((u - SIM_BASE) >> 12) as usize;
            SCENARIOS.get(idx).copied().unwrap_or(Scenario::Mixed)
        } else {
            Scenario::Mixed
        };
        let h = fnv1a_mix(&oct);
        let pick = |shift: u32, m: u8| -> u8 { ((h >> shift) % u64::from(m.max(1))) as u8 };

        let bases = [6.0, 14.0, 30.0, 48.0, 75.0];
        let mut p = Self {
            seed: h,
            len: 7 + pick(0, 7),
            base_ms: bases[usize::from(pick(4, 5))] + f64::from(pick(8, 12)),
            silent: None,
            limit: None,
            loss: None,
            episodes: None,
            dead_after: None,
            unreachable: false,
            spikes: 0.0,
            spike_from: 3,
            offline: None,
        };

        match scenario {
            Scenario::Mixed => {
                if pick(16, 3) == 0 {
                    p.limit = Some((3, 0.55));
                }
                if pick(20, 4) == 0 && p.len > 6 {
                    p.silent = Some(5);
                }
                if pick(24, 3) == 0 && p.len > 5 {
                    p.episodes = Some(Episodes {
                        every_s: 600 + ((h >> 28) as i64 % 479),
                        last_s: 45 + ((h >> 36) as i64 % 60),
                        offset_s: (h >> 44) as i64 % 600,
                        from: 4,
                        share: 0.15 + f64::from(pick(50, 25)) / 100.0,
                    });
                }
            }
            Scenario::Loss => {
                p.len = p.len.max(9);
                p.loss = Some((7, 0.25));
            }
            Scenario::Flaky => {
                p.episodes = Some(Episodes {
                    every_s: 300,
                    last_s: 70,
                    offset_s: (h >> 40) as i64 % 300,
                    from: 3,
                    share: 0.35,
                });
            }
            Scenario::Down | Scenario::Unreachable => {
                let dead = 4 + pick(20, 3);
                p.len = p.len.max(dead + 3);
                p.dead_after = Some(dead);
                p.unreachable = scenario == Scenario::Unreachable;
            }
            Scenario::Silent => {
                p.len = p.len.max(8);
                p.silent = Some(4 + pick(20, 2));
            }
            Scenario::Limit => {
                p.len = p.len.max(8);
                p.limit = Some((3, 0.40));
            }
            Scenario::Far => {
                p.len = 16 + pick(0, 7);
                p.base_ms = 170.0 + f64::from(pick(8, 90));
            }
            Scenario::Jitter => {
                p.spikes = 0.12;
                p.spike_from = 3 + pick(24, p.len.saturating_sub(3).max(1));
            }
            Scenario::Offline => {
                p.offline = Some((120, 40, (h >> 40) as i64 % 120));
            }
            Scenario::Outage => {
                p.episodes = Some(Episodes {
                    every_s: 180,
                    last_s: 70,
                    offset_s: (h >> 40) as i64 % 180,
                    from: 3,
                    share: 1.0,
                });
            }
        }
        p
    }

    fn simple(dst: Ipv4Addr, len: u8, base_ms: f64) -> Self {
        Self {
            seed: fnv1a_mix(&dst.octets()),
            len,
            base_ms,
            silent: None,
            limit: None,
            loss: None,
            episodes: None,
            dead_after: None,
            unreachable: false,
            spikes: 0.0,
            spike_from: 1,
            offline: None,
        }
    }

    fn offline_at(&self, now_s: i64) -> bool {
        self.offline
            .is_some_and(|(every, last, offset)| (now_s + offset).rem_euclid(every) < last)
    }

    fn loss_at(&self, now_s: i64) -> Option<(u8, f64)> {
        let ep = self
            .episodes
            .as_ref()
            .filter(|e| (now_s + e.offset_s).rem_euclid(e.every_s) < e.last_s)
            .map(|e| (e.from, e.share));
        match (self.loss, ep) {
            (Some(a), Some(b)) => Some(if a.1 >= b.1 { a } else { b }),
            (a, b) => a.or(b),
        }
    }

    fn addr(&self, ttl: u8, dst: Ipv4Addr) -> Ipv4Addr {
        if ttl >= self.len {
            return dst;
        }
        match ttl {
            1 => Ipv4Addr::new(192, 168, 1, 1),
            2 => Ipv4Addr::new(100, 64, 0, 1),
            3 | 4 => {
                let g = (1 + (self.seed >> 48) % 3) as u8;
                Ipv4Addr::new(203, 0, 113, 10 * g + ttl)
            }
            _ => {
                let x = (self.seed >> 8).wrapping_add(u64::from(ttl) * 37) % 250;
                Ipv4Addr::new(198, 51, 100, 1 + x as u8)
            }
        }
    }

    fn rtt_ms(&self, ttl: u8) -> f64 {
        if ttl >= self.len {
            return self.base_ms;
        }
        let own = ((self.seed >> (ttl % 40)) % 30) as f64 / 10.0;
        if ttl == 1 {
            return 0.4 + own / 10.0;
        }
        let f = f64::from(ttl) / f64::from(self.len);
        0.4 + (self.base_ms - 0.4) * f.powf(1.4) + own
    }
}

/// Noise-free RTTs for TTL 1..=len, shared with `FakeGeo` so simulated cities always obey physics.
pub fn model_rtts(target: IpAddr) -> Vec<f64> {
    let IpAddr::V4(dst) = target else {
        return Vec::new();
    };
    let p = PathModel::to(dst);
    (1..=p.len).map(|ttl| p.rtt_ms(ttl)).collect()
}

pub struct SimNet {
    realtime: bool,
    seeds: AtomicU64,
    names: Mutex<HashMap<Ipv4Addr, String>>,
}

impl SimNet {
    pub fn new(realtime: bool) -> Arc<Self> {
        let seed = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(1);
        Arc::new(Self {
            realtime,
            seeds: AtomicU64::new(seed),
            names: Mutex::new(HashMap::new()),
        })
    }

    pub fn with_seed(realtime: bool, seed: u64) -> Arc<Self> {
        Arc::new(Self {
            realtime,
            seeds: AtomicU64::new(seed),
            names: Mutex::new(HashMap::new()),
        })
    }

    pub fn resolve(&self, host: &str) -> io::Result<Ipv4Addr> {
        let host = host.trim();
        if let Ok(ip) = host.parse::<Ipv4Addr>() {
            return Ok(ip);
        }
        if host.parse::<Ipv6Addr>().is_ok() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "模拟网络暂不支持 IPv6 地址",
            ));
        }
        let name = host.trim_end_matches('.').to_lowercase();
        let blank = name.is_empty() || name.chars().any(|c| c.is_whitespace() || c.is_control());
        if blank || name == "invalid" || name.ends_with(".invalid") {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "模拟网络中找不到该主机名",
            ));
        }
        let scenario = scenario_of_name(&name);
        let idx = SCENARIOS.iter().position(|&s| s == scenario).unwrap_or(0) as u32;
        let ip = Ipv4Addr::from(SIM_BASE + (idx << 12) + (fnv1a_mix(name.as_bytes()) & 0xfff) as u32);
        self.names
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(ip, host.to_string());
        Ok(ip)
    }

    pub fn reverse_name(&self, ip: IpAddr) -> Option<String> {
        let IpAddr::V4(v4) = ip else { return None };
        if let Some(n) = self.names.lock().unwrap_or_else(|e| e.into_inner()).get(&v4) {
            return Some(n.clone());
        }
        let [a, b, c, d] = v4.octets();
        match (a, b, c) {
            (192, 168, 1) => Some("gateway.home.local".into()),
            (100, 64, 0) => Some("cgnat.provider.example".into()),
            (203, 0, 113) => Some(format!("core{}-{}.provider.example", d / 10, d % 10)),
            (198, 51, 100) => Some(format!("ae-{d}.transit.example")),
            (1, 1, 1) => Some("one.one.one.one".into()),
            (8, 8, 8) => Some("dns.google".into()),
            _ => None,
        }
    }

    pub fn prober(&self) -> Box<dyn Prober> {
        let seed = splitmix(self.seeds.fetch_add(GOLDEN, Ordering::Relaxed));
        Box::new(SimProber {
            realtime: self.realtime,
            rng: Rng(seed),
        })
    }

    /// Generate synthetic historical rounds ending at `now_ms` so Simulation Mode drills
    /// immediately display rich charts, route maps, and loss attribution.
    pub fn generate_history(
        &self,
        dst: Ipv4Addr,
        now_ms: i64,
        span_ms: i64,
        interval_ms: i64,
    ) -> Vec<RoundRecord> {
        let step = interval_ms.max(500);
        let count = ((span_ms / step).clamp(1, 2000)) as usize;
        let start = now_ms - (count as i64) * step;
        let path = PathModel::to(dst);
        let mut rng = Rng(splitmix(fnv1a_mix(&dst.octets()) ^ (start as u64)));
        let mut out = Vec::with_capacity(count);
        for i in 0..count {
            let ts_ms = start + (i as i64) * step;
            let samples = sample_round(&path, dst, MAX_TTL, ts_ms / 1000, &mut rng);
            out.push(assemble_round(IpAddr::V4(dst), ts_ms, samples));
        }
        out
    }
}

struct SimProber {
    realtime: bool,
    rng: Rng,
}

impl Prober for SimProber {
    fn round(&mut self, spec: &RoundSpec) -> io::Result<Vec<HopSample>> {
        let path = PathModel::to(spec.dst);
        let now_s = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let max_ttl = spec.max_ttl.clamp(1, MAX_TTL);
        let samples = sample_round(&path, spec.dst, max_ttl, now_s, &mut self.rng);
        if self.realtime {
            let ms = (u64::from(path.len.min(max_ttl)) * 12).clamp(40, 320);
            std::thread::sleep(Duration::from_millis(ms));
        }
        Ok(samples)
    }
}

fn sample_round(
    path: &PathModel,
    dst: Ipv4Addr,
    max_ttl: u8,
    now_s: i64,
    rng: &mut Rng,
) -> Vec<HopSample> {
    if path.offline_at(now_s) {
        return (1..=max_ttl)
            .map(|ttl| HopSample::lost(ttl, ReplyKind::Error))
            .collect();
    }
    let dropped_from = path
        .loss_at(now_s)
        .filter(|&(_, share)| rng.chance(share))
        .map(|(from, _)| from);
    let spike_ms = (path.spikes > 0.0 && rng.chance(path.spikes))
        .then(|| 40.0 + 120.0 * rng.unit());

    (1..=max_ttl)
        .map(|ttl| {
            if dropped_from.is_some_and(|from| ttl >= from) {
                return HopSample::lost(ttl, ReplyKind::Timeout);
            }
            if let Some(dead) = path.dead_after.filter(|&d| ttl > d) {
                if path.unreachable && ttl == dead + 1 {
                    return HopSample {
                        ttl,
                        addr: Some(IpAddr::V4(path.addr(dead, dst))),
                        rtt_us: None,
                        kind: ReplyKind::Unreachable,
                    };
                }
                return HopSample::lost(ttl, ReplyKind::Timeout);
            }
            if path.silent == Some(ttl) {
                return HopSample::lost(ttl, ReplyKind::Timeout);
            }
            if let Some((lim_ttl, ans_share)) = path.limit {
                if lim_ttl == ttl && !rng.chance(ans_share) {
                    return HopSample::lost(ttl, ReplyKind::Timeout);
                }
            }
            let base = path.rtt_ms(ttl);
            let jitter = base * 0.08 * rng.bell() + 0.3 * rng.unit();
            let extra = spike_ms
                .filter(|_| ttl >= path.spike_from)
                .unwrap_or(0.0);
            let rtt_ms = (base + jitter + extra).max(0.2);
            let kind = if ttl >= path.len {
                ReplyKind::Echo
            } else {
                ReplyKind::TimeExceeded
            };
            HopSample {
                ttl,
                addr: Some(IpAddr::V4(path.addr(ttl, dst))),
                rtt_us: Some((rtt_ms * 1000.0).round() as u32),
                kind,
            }
        })
        .collect()
}
