//! Live multi-target monitor orchestration, adaptive TTL probing, mode switching (Real/Sim),
//! snapshot assembly, background rDNS / opt-in Geo enrichment, and clean shutdown.

use super::alerts::AlertEngine;
use super::budget::ProbeBudget;
use super::changes::detect_route_changes;
use super::compare::compare_windows;
use super::geo::{
    classify_special, enrich_trace, fake_locate, fetch_public_ip_geo, lookup_with_cache,
    GeoLookupRecord, HopGeoIn,
};
use super::probe::{new_prober, Prober, RoundSpec, MAX_TTL};
use super::report::{export_csv, export_html, export_json};
use super::sim::SimNet;
use super::stats::{
    aggregate_hops, assemble_round, build_buckets, build_trace_findings_zh, build_verdict,
    destination_ttl, not_sent, round2, LOSS_NOTABLE_PCT,
};
use super::store::NetTraceStore;
use super::types::{
    CompareSnapshot, HistoryStripSnapshot, HopStatus, LatLon, NetTraceMode, NetTraceSettings,
    OverviewRow, OverviewSnapshot, ProbeKind, ReportExportResult, TargetConfigRow, TraceHopRow,
    TraceSnapshot,
};
use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const RESOLVE_EVERY: Duration = Duration::from_secs(300);
const FULL_ROUND_EVERY: Duration = Duration::from_secs(60);
const PROBE_TIMEOUT: Duration = Duration::from_millis(2000);
const PROBE_SEND_GAP: Duration = Duration::from_millis(25);
const SLEPT_MARGIN: Duration = Duration::from_secs(5);
const LOST_BEFORE_FULL_ROUND: u32 = 5;
const SILENT_PAST: u8 = 2;

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Default)]
pub struct NetTraceState {
    inner: Mutex<Option<NetTraceCore>>,
}

impl NetTraceState {
    pub fn with_core<T>(
        &self,
        base_dir: &Path,
        f: impl FnOnce(&mut NetTraceCore) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() {
            *guard = Some(NetTraceCore::open(base_dir)?);
        }
        let core = guard.as_mut().expect("NetTraceCore initialized");
        f(core)
    }

    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(core) = guard.as_mut() {
                core.stop_all_monitors();
            }
        }
    }
}

struct MonitorRunner {
    stop: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    interval_ms: Arc<AtomicU64>,
    thread: Option<JoinHandle<()>>,
}

impl MonitorRunner {
    fn stop_and_join(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(h) = self.thread.take() {
            let _ = h.join();
        }
    }
}

pub struct NetTraceCore {
    base_dir: PathBuf,
    settings_path: PathBuf,
    settings: NetTraceSettings,
    store: Arc<Mutex<NetTraceStore>>,
    sim: Arc<SimNet>,
    budget: Arc<ProbeBudget>,
    alerts: Arc<Mutex<AlertEngine>>,
    errors: Arc<Mutex<HashMap<i64, String>>>,
    rdns_cache: Arc<Mutex<HashMap<IpAddr, Option<String>>>>,
    geo_cache: Arc<Mutex<HashMap<IpAddr, GeoLookupRecord>>>,
    geo_pending: Arc<Mutex<HashSet<IpAddr>>>,
    monitors: HashMap<i64, MonitorRunner>,
    last_prune_ms: i64,
}

impl NetTraceCore {
    fn open(base_dir: &Path) -> Result<Self, String> {
        let dir = base_dir.join("nettrace");
        std::fs::create_dir_all(&dir).map_err(|e| format!("创建 nettrace 目录失败: {e}"))?;
        let settings_path = dir.join("nettrace.db");
        let meta_store = NetTraceStore::open(&settings_path)?;
        let settings = meta_store.load_settings();
        drop(meta_store);

        let active_db = db_path_for(&dir, settings.mode);
        let store = NetTraceStore::open(&active_db)?;
        let rdns_cache = store.load_rdns_cache();
        let geo_cache = store.load_geo_cache();
        let budget = ProbeBudget::new(settings.pps_limit);

        let mut core = Self {
            base_dir: dir,
            settings_path,
            settings,
            store: Arc::new(Mutex::new(store)),
            sim: SimNet::new(true),
            budget,
            alerts: Arc::new(Mutex::new(AlertEngine::default())),
            errors: Arc::new(Mutex::new(HashMap::new())),
            rdns_cache: Arc::new(Mutex::new(rdns_cache)),
            geo_cache: Arc::new(Mutex::new(geo_cache)),
            geo_pending: Arc::new(Mutex::new(HashSet::new())),
            monitors: HashMap::new(),
            last_prune_ms: now_ms(),
        };
        core.sync_monitors()?;
        Ok(core)
    }

    fn stop_all_monitors(&mut self) {
        for (_, mut m) in self.monitors.drain() {
            m.stop_and_join();
        }
    }

    fn switch_mode(&mut self, mode: NetTraceMode) -> Result<(), String> {
        if self.settings.mode == mode {
            return Ok(());
        }
        self.stop_all_monitors();
        self.settings.mode = mode;
        self.save_meta_settings()?;
        let next_db = db_path_for(&self.base_dir, mode);
        let store = NetTraceStore::open(&next_db)?;
        let rdns = store.load_rdns_cache();
        let geo = store.load_geo_cache();
        self.store = Arc::new(Mutex::new(store));
        *self.rdns_cache.lock().unwrap_or_else(|e| e.into_inner()) = rdns;
        *self.geo_cache.lock().unwrap_or_else(|e| e.into_inner()) = geo;
        self.geo_pending.lock().unwrap_or_else(|e| e.into_inner()).clear();
        self.alerts.lock().unwrap_or_else(|e| e.into_inner()).clear();
        self.errors.lock().unwrap_or_else(|e| e.into_inner()).clear();
        self.sync_monitors()?;
        Ok(())
    }

    fn save_meta_settings(&self) -> Result<(), String> {
        let meta = NetTraceStore::open(&self.settings_path)?;
        meta.save_settings(&self.settings)
    }

    fn sync_monitors(&mut self) -> Result<(), String> {
        let targets = self
            .store
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .list_targets()?;
        let live_ids: HashSet<i64> = targets.iter().map(|t| t.id).collect();
        let stale: Vec<i64> = self
            .monitors
            .keys()
            .copied()
            .filter(|id| !live_ids.contains(id))
            .collect();
        for id in stale {
            if let Some(mut m) = self.monitors.remove(&id) {
                m.stop_and_join();
            }
        }
        for (idx, t) in targets.into_iter().enumerate() {
            if !self.monitors.contains_key(&t.id) {
                let phase_ms = ((idx as u64) * 310) % t.interval_ms.max(500);
                let runner = self.spawn_runner(t.clone(), Duration::from_millis(phase_ms));
                self.monitors.insert(t.id, runner);
            }
        }
        Ok(())
    }

    fn spawn_runner(&self, target: TargetConfigRow, phase: Duration) -> MonitorRunner {
        let stop = Arc::new(AtomicBool::new(false));
        let paused = Arc::new(AtomicBool::new(target.paused));
        let interval_ms = Arc::new(AtomicU64::new(target.interval_ms.clamp(500, 60_000)));

        let stop_c = Arc::clone(&stop);
        let paused_c = Arc::clone(&paused);
        let interval_c = Arc::clone(&interval_ms);
        let store_c = Arc::clone(&self.store);
        let budget_c = Arc::clone(&self.budget);
        let alerts_c = Arc::clone(&self.alerts);
        let errors_c = Arc::clone(&self.errors);
        let sim_c = Arc::clone(&self.sim);
        let mode = self.settings.mode;
        let alert_loss_pct = self.settings.alert_loss_pct;
        let alerts_enabled = self.settings.alerts_enabled;

        let thread = std::thread::Builder::new()
            .name(format!("nettrace-{}", target.host))
            .spawn(move || {
                run_monitor_loop(
                    target,
                    mode,
                    phase,
                    stop_c,
                    paused_c,
                    interval_c,
                    store_c,
                    budget_c,
                    alerts_c,
                    errors_c,
                    sim_c,
                    alert_loss_pct,
                    alerts_enabled,
                );
            })
            .ok();

        MonitorRunner {
            stop,
            paused,
            interval_ms,
            thread,
        }
    }

    pub fn add_target(&mut self, host: &str, interval_ms: u64) -> Result<TargetConfigRow, String> {
        let row = self
            .store
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .add_target(host, interval_ms.clamp(500, 60_000), now_ms())?;
        if let Some(m) = self.monitors.get(&row.id) {
            m.paused.store(false, Ordering::Relaxed);
            m.interval_ms.store(row.interval_ms, Ordering::Relaxed);
        } else {
            let runner = self.spawn_runner(row.clone(), Duration::ZERO);
            self.monitors.insert(row.id, runner);
        }
        Ok(row)
    }

    pub fn remove_target(&mut self, target_id: i64) -> Result<(), String> {
        if let Some(mut m) = self.monitors.remove(&target_id) {
            m.stop_and_join();
        }
        self.store
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove_target(target_id)?;
        self.alerts
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove_target(target_id);
        self.errors
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&target_id);
        Ok(())
    }

    pub fn set_paused(&mut self, target_id: i64, paused: bool) -> Result<(), String> {
        self.store
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .set_target_paused(target_id, paused)?;
        if let Some(m) = self.monitors.get(&target_id) {
            m.paused.store(paused, Ordering::Relaxed);
        }
        Ok(())
    }

    pub fn set_interval(&mut self, target_id: i64, interval_ms: u64) -> Result<(), String> {
        let clamped = interval_ms.clamp(500, 60_000);
        self.store
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .set_target_interval(target_id, clamped)?;
        if let Some(m) = self.monitors.get(&target_id) {
            m.interval_ms.store(clamped, Ordering::Relaxed);
        }
        Ok(())
    }

    pub fn reorder_rows(&mut self, keys: &[String]) -> Result<(), String> {
        self.store
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .save_row_order(keys)
    }

    pub fn toggle_pin(&mut self, target_id: i64, ttl: u8) -> Result<bool, String> {
        self.store
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .toggle_pin(target_id, ttl)
    }

    pub fn update_settings(&mut self, next: NetTraceSettings) -> Result<NetTraceSettings, String> {
        let prev_mode = self.settings.mode;
        let next_mode = next.mode;
        self.settings = NetTraceSettings {
            mode: prev_mode,
            pps_limit: next.pps_limit.clamp(25, 200),
            warn_ms: next.warn_ms.clamp(10.0, 2000.0),
            bad_ms: next.bad_ms.clamp(20.0, 5000.0).max(next.warn_ms + 10.0),
            alert_loss_pct: next.alert_loss_pct.clamp(1.0, 100.0),
            alerts_enabled: next.alerts_enabled,
            retention_days: next.retention_days,
            public_geo_lookup: next.public_geo_lookup,
            manual_home: next.manual_home.filter(|p| p.is_valid()),
        };
        self.budget.set_pps(self.settings.pps_limit);
        if prev_mode != next_mode {
            self.switch_mode(next_mode)?;
        } else {
            self.save_meta_settings()?;
        }
        Ok(self.settings.clone())
    }

    pub fn set_home(&mut self, lat: Option<f64>, lon: Option<f64>) -> Result<NetTraceSettings, String> {
        self.settings.manual_home = match (lat, lon) {
            (Some(la), Some(lo)) => {
                let p = LatLon::new(la, lo);
                if !p.is_valid() {
                    return Err("无效的经纬度坐标".to_string());
                }
                Some(p)
            }
            _ => None,
        };
        self.save_meta_settings()?;
        Ok(self.settings.clone())
    }

    pub fn clear_history(&mut self) -> Result<(), String> {
        self.store
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear_history()?;
        self.alerts.lock().unwrap_or_else(|e| e.into_inner()).clear();
        Ok(())
    }

    pub fn ack_alerts(&mut self) {
        self.alerts.lock().unwrap_or_else(|e| e.into_inner()).ack_all();
    }

    /// Switch to Simulation Mode, populate 5 canonical diagnostic targets + 12 min of backfill
    /// history so users immediately see real-world loss attribution, silent hops, rate limiting,
    /// intercontinental routes, and Cloudflare Anycast speed-of-light detection.
    pub fn seed_sim_demo(&mut self) -> Result<OverviewSnapshot, String> {
        if self.settings.mode != NetTraceMode::Sim {
            self.switch_mode(NetTraceMode::Sim)?;
        }
        let demo_hosts = [
            ("1.1.1.1", 2500u64),
            ("loss.example", 2500u64),
            ("flaky.example", 2500u64),
            ("silent.example", 2500u64),
            ("far.example", 2500u64),
        ];
        let now = now_ms();
        let backfill_span = 12 * 60 * 1000i64;
        for (host, interval) in demo_hosts {
            let row = self.add_target(host, interval)?;
            let existing = self
                .store
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .query_rounds(row.id, now - backfill_span, now)?;
            if existing.len() < 20 {
                if let Ok(dst) = self.sim.resolve(host) {
                    let hist = self
                        .sim
                        .generate_history(dst, now, backfill_span, interval as i64);
                    self.store
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .insert_rounds_batch(row.id, &hist)?;
                    // Seed alert engine on backfilled rounds too
                    self.alerts
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .evaluate_target(
                            row.id,
                            host,
                            &hist,
                            now,
                            self.settings.alert_loss_pct,
                            self.settings.alerts_enabled,
                        );
                }
            }
        }
        self.get_overview(600, None, None, None, Some(120))
    }

    fn maybe_prune(&mut self, now: i64) {
        if self.settings.retention_days == 0 || now - self.last_prune_ms < 10 * 60 * 1000 {
            return;
        }
        self.last_prune_ms = now;
        let cutoff = now - i64::from(self.settings.retention_days) * 86_400_000;
        let _ = self
            .store
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .prune_older_than(cutoff);
    }

    fn resolve_hop_name(&self, ip: IpAddr) -> Option<String> {
        if self.settings.mode == NetTraceMode::Sim {
            return self.sim.reverse_name(ip);
        }
        self.rdns_cache
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&ip)
            .cloned()
            .flatten()
    }

    fn maybe_queue_public_geo(&self, ips: &[IpAddr]) {
        if self.settings.mode == NetTraceMode::Sim || !self.settings.public_geo_lookup {
            return;
        }
        let mut to_fetch = Vec::new();
        {
            let cache = self.geo_cache.lock().unwrap_or_else(|e| e.into_inner());
            let mut pending = self.geo_pending.lock().unwrap_or_else(|e| e.into_inner());
            for &ip in ips {
                if classify_special(ip).is_some()
                    || cache.contains_key(&ip)
                    || pending.contains(&ip)
                {
                    continue;
                }
                if to_fetch.len() >= 6 {
                    break;
                }
                pending.insert(ip);
                to_fetch.push(ip);
            }
        }
        if to_fetch.is_empty() {
            return;
        }
        let store_c = Arc::clone(&self.store);
        let cache_c = Arc::clone(&self.geo_cache);
        let pending_c = Arc::clone(&self.geo_pending);
        tauri::async_runtime::spawn(async move {
            for ip in to_fetch {
                if let Some(rec) = fetch_public_ip_geo(ip).await {
                    store_c
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .save_geo(ip, &rec, now_ms());
                    cache_c
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .insert(ip, rec);
                }
                pending_c
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(&ip);
            }
        });
    }

    pub fn get_overview(
        &mut self,
        window_secs: i64,
        end_ms: Option<i64>,
        range_from_ms: Option<i64>,
        range_to_ms: Option<i64>,
        buckets: Option<u32>,
    ) -> Result<OverviewSnapshot, String> {
        let now = now_ms();
        self.maybe_prune(now);
        let win_ms = (window_secs.clamp(60, 86_400)) * 1000;
        let to_ms = end_ms.unwrap_or(now).min(now);
        let from_ms = to_ms - win_ms;
        let n_buckets = buckets.unwrap_or(120).clamp(24, 360) as i64;
        let bucket_ms = (win_ms / n_buckets).max(1000);
        let stat_from = range_from_ms.unwrap_or(from_ms).clamp(from_ms, to_ms);
        let stat_to = range_to_ms
            .unwrap_or(to_ms)
            .clamp(stat_from + 1, to_ms.max(stat_from + 1));

        let (targets, pins, order_map, recent_hosts, db_bytes) = {
            let st = self.store.lock().unwrap_or_else(|e| e.into_inner());
            (
                st.list_targets()?,
                st.list_pins()?,
                st.get_row_order(),
                st.list_recent_hosts(),
                st.db_bytes(),
            )
        };
        let errors = self.errors.lock().unwrap_or_else(|e| e.into_inner()).clone();

        let mut rows: Vec<OverviewRow> = Vec::new();
        let mut shared_origins: HashMap<String, Vec<String>> = HashMap::new();
        let mut target_findings: Vec<String> = Vec::new();

        for t in &targets {
            let (rounds, toward) = {
                let st = self.store.lock().unwrap_or_else(|e| e.into_inner());
                let r = st.query_rounds(t.id, from_ms, to_ms)?;
                let tw = st.nearest_reached_path_len(t.id, to_ms);
                (r, tw)
            };
            let stat_rounds: Vec<_> = rounds
                .iter()
                .filter(|r| r.ts_ms >= stat_from && r.ts_ms <= stat_to)
                .cloned()
                .collect();
            let hops = aggregate_hops(&stat_rounds, toward);
            let verdict = build_verdict(&stat_rounds, &hops);
            let dest_ttl = destination_ttl(&rounds, toward);
            let dest_buckets = build_buckets(&rounds, from_ms, to_ms, bucket_ms, None, dest_ttl);

            let dest_hop = hops.iter().find(|h| h.dest);
            let status = dest_hop.map_or(
                if verdict.rounds == 0 {
                    HopStatus::Ok
                } else if verdict.dest_loss_pct.unwrap_or(0.0) >= 100.0 {
                    HopStatus::NoReply
                } else if verdict.dest_loss_pct.unwrap_or(0.0) >= LOSS_NOTABLE_PCT {
                    HopStatus::Lossy
                } else {
                    HopStatus::Ok
                },
                |h| h.status,
            );
            let dst_str = rounds.last().map(|r| r.dst.to_string());

            if let (Some(loss), Some(orig_ip)) = (verdict.dest_loss_pct, verdict.origin_addr.clone())
            {
                if loss >= LOSS_NOTABLE_PCT {
                    shared_origins
                        .entry(orig_ip)
                        .or_default()
                        .push(t.host.clone());
                }
            } else if let Some(loss) = verdict.dest_loss_pct {
                if loss >= LOSS_NOTABLE_PCT {
                    target_findings.push(format!("{} 目标丢包 {:.1}%", t.host, loss));
                }
            }

            rows.push(OverviewRow {
                row_key: format!("t{}", t.id),
                kind: "target".to_string(),
                target_id: t.id,
                host: t.host.clone(),
                dst: dst_str.clone(),
                ttl: dest_ttl,
                hop_addr: dst_str,
                hop_name: None,
                interval_ms: t.interval_ms,
                paused: t.paused,
                status,
                silent: false,
                loss_pct: verdict.dest_loss_pct,
                partial_loss_pct: None,
                sent: verdict.rounds,
                avg_ms: verdict.dest_avg_ms,
                min_ms: dest_hop.and_then(|h| h.min_ms),
                last_ms: dest_hop.and_then(|h| h.last_ms),
                jitter_ms: dest_hop.and_then(|h| h.jitter_ms),
                origin_ttl: verdict.origin_ttl,
                error: errors.get(&t.id).cloned(),
                buckets: dest_buckets,
            });

            // Build pinned intermediate hop rows attached to this target.
            for pin in pins.iter().filter(|p| p.target_id == t.id) {
                let hop_stat = hops.iter().find(|h| h.ttl == pin.ttl);
                let silent = hop_stat.is_some_and(|h| h.status == HopStatus::Silent);
                let mut hop_buckets =
                    build_buckets(&rounds, from_ms, to_ms, bucket_ms, Some(pin.ttl), dest_ttl);
                if silent {
                    for b in &mut hop_buckets {
                        b.lost_partial = 0;
                    }
                }
                let partial_pct = hop_stat
                    .filter(|h| h.status == HopStatus::RateLimited)
                    .map(|h| h.loss_pct);
                let real_loss_pct = hop_stat.map(|h| {
                    if matches!(h.status, HopStatus::Silent | HopStatus::RateLimited) {
                        0.0
                    } else {
                        h.loss_pct
                    }
                });
                let hop_ip = hop_stat.and_then(|h| h.addr);
                rows.push(OverviewRow {
                    row_key: format!("p{}-{}", t.id, pin.ttl),
                    kind: "pin".to_string(),
                    target_id: t.id,
                    host: t.host.clone(),
                    dst: rounds.last().map(|r| r.dst.to_string()),
                    ttl: Some(pin.ttl),
                    hop_addr: hop_ip.map(|ip| ip.to_string()),
                    hop_name: hop_ip.and_then(|ip| self.resolve_hop_name(ip)),
                    interval_ms: t.interval_ms,
                    paused: t.paused,
                    status: hop_stat.map_or(HopStatus::NoReply, |h| h.status),
                    silent,
                    loss_pct: real_loss_pct,
                    partial_loss_pct: partial_pct,
                    sent: hop_stat.map_or(0, |h| h.sent),
                    avg_ms: hop_stat.and_then(|h| h.avg_ms),
                    min_ms: hop_stat.and_then(|h| h.min_ms),
                    last_ms: hop_stat.and_then(|h| h.last_ms),
                    jitter_ms: hop_stat.and_then(|h| h.jitter_ms),
                    origin_ttl: None,
                    error: None,
                    buckets: hop_buckets,
                });
            }
        }

        // Apply custom user row order.
        rows.sort_by_key(|r| order_map.get(&r.row_key).copied().unwrap_or(i64::MAX));

        // Build cross-target findings (shared-origin correlation first!).
        let mut findings = Vec::new();
        for (origin_ip, affected) in shared_origins {
            if affected.len() >= 2 {
                findings.push(format!(
                    "共享故障节点关联：{} 等 {} 个目标均从路由器 {} 开始丢包，极可能为同一上行链路或运营商汇聚节点故障。",
                    affected.join("、"),
                    affected.len(),
                    origin_ip
                ));
            } else if let Some(h) = affected.first() {
                findings.push(format!("{h} 的丢包起于节点 {origin_ip} 并传导至目标端。"));
            }
        }
        findings.extend(target_findings);
        if findings.is_empty() && !targets.is_empty() {
            findings.push("所有已监控目标在当前时段内未检测到显著端到端丢包。".to_string());
        }

        let alerts = self
            .alerts
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .events
            .clone();

        Ok(OverviewSnapshot {
            mode: self.settings.mode,
            now_ms: now,
            from_ms,
            to_ms,
            bucket_ms,
            rows,
            findings,
            alerts,
            recent_hosts,
            pps_sent: round2(self.budget.sent_per_s()),
            pps_limit: self.budget.pps(),
            pps_skipped: self.budget.skipped_recently(),
            db_bytes,
            target_count: targets.len(),
            pin_count: pins.len(),
            settings: self.settings.clone(),
        })
    }

    #[allow(clippy::too_many_arguments)]
    pub fn get_trace(
        &mut self,
        target_id: i64,
        window_secs: i64,
        end_ms: Option<i64>,
        range_from_ms: Option<i64>,
        range_to_ms: Option<i64>,
        selected_ttl: Option<u8>,
        buckets: Option<u32>,
    ) -> Result<TraceSnapshot, String> {
        let now = now_ms();
        let win_ms = (window_secs.clamp(60, 86_400)) * 1000;
        let to_ms = end_ms.unwrap_or(now).min(now);
        let from_ms = to_ms - win_ms;
        let n_buckets = buckets.unwrap_or(120).clamp(24, 360) as i64;
        let bucket_ms = (win_ms / n_buckets).max(1000);
        let stat_from = range_from_ms.unwrap_or(from_ms).clamp(from_ms, to_ms);
        let stat_to = range_to_ms
            .unwrap_or(to_ms)
            .clamp(stat_from + 1, to_ms.max(stat_from + 1));

        let (target, rounds, toward, pinned_ttls) = {
            let st = self.store.lock().unwrap_or_else(|e| e.into_inner());
            let targets = st.list_targets()?;
            let target = targets
                .into_iter()
                .find(|t| t.id == target_id)
                .ok_or_else(|| format!("未找到目标 ID {target_id}"))?;
            let rounds = st.query_rounds(target_id, from_ms, to_ms)?;
            let toward = st.nearest_reached_path_len(target_id, to_ms);
            let pins: HashSet<u8> = st
                .list_pins()?
                .into_iter()
                .filter(|p| p.target_id == target_id)
                .map(|p| p.ttl)
                .collect();
            (target, rounds, toward, pins)
        };

        let stat_rounds: Vec<_> = rounds
            .iter()
            .filter(|r| r.ts_ms >= stat_from && r.ts_ms <= stat_to)
            .cloned()
            .collect();
        let hops = aggregate_hops(&stat_rounds, toward);
        let verdict = build_verdict(&stat_rounds, &hops);
        let changes = detect_route_changes(&stat_rounds);
        let findings = build_trace_findings_zh(&verdict, &changes);

        let dst_ip = rounds
            .last()
            .map(|r| r.dst)
            .unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
        let dest_ttl = destination_ttl(&rounds, toward);

        let hop_ips: Vec<IpAddr> = hops.iter().filter_map(|h| h.addr).collect();
        self.maybe_queue_public_geo(&hop_ips);

        let geo_in: Vec<HopGeoIn> = hops
            .iter()
            .map(|h| HopGeoIn {
                ttl: h.ttl,
                addr: h.addr,
                rtt_min_ms: h.min_ms,
                dest: h.dest,
            })
            .collect();

        let is_sim = self.settings.mode == NetTraceMode::Sim;
        let geo_cache_snap = self.geo_cache.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let (home, geo_list) = enrich_trace(
            dst_ip,
            &geo_in,
            self.settings.manual_home,
            is_sim,
            |t_ip, ttl, addr| {
                if is_sim {
                    fake_locate(t_ip, ttl, addr)
                } else {
                    lookup_with_cache(&geo_cache_snap, addr)
                }
            },
        );

        let hop_rows: Vec<TraceHopRow> = hops
            .iter()
            .zip(geo_list)
            .map(|(h, geo)| TraceHopRow {
                ttl: h.ttl,
                addr: h.addr.map(|ip| ip.to_string()),
                name: h.addr.and_then(|ip| self.resolve_hop_name(ip)),
                sent: h.sent,
                recv: h.recv,
                loss_pct: h.loss_pct,
                last_ms: h.last_ms,
                last_lost: h.last_lost,
                avg_ms: h.avg_ms,
                min_ms: h.min_ms,
                max_ms: h.max_ms,
                jitter_ms: h.jitter_ms,
                status: h.status,
                dest: h.dest,
                is_loss_origin: h.is_loss_origin,
                pinned: pinned_ttls.contains(&h.ttl),
                geo,
            })
            .collect();

        let active_ttl = selected_ttl
            .filter(|t| hop_rows.iter().any(|h| h.ttl == *t))
            .or(verdict.origin_ttl)
            .or_else(|| hop_rows.iter().find(|h| h.dest).map(|h| h.ttl))
            .or_else(|| hop_rows.last().map(|h| h.ttl));

        let dest_buckets = build_buckets(&rounds, from_ms, to_ms, bucket_ms, None, dest_ttl);
        let mut selected_hop_buckets = match active_ttl {
            Some(ttl) => build_buckets(&rounds, from_ms, to_ms, bucket_ms, Some(ttl), dest_ttl),
            None => Vec::new(),
        };
        if let Some(ttl) = active_ttl {
            if hop_rows
                .iter()
                .any(|h| h.ttl == ttl && h.status == HopStatus::Silent)
            {
                for b in &mut selected_hop_buckets {
                    b.lost_partial = 0;
                }
            }
        }

        let latest_valid = rounds.iter().rev().find(|r| !not_sent(r));
        let err = self
            .errors
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&target_id)
            .cloned();

        Ok(TraceSnapshot {
            mode: self.settings.mode,
            target_id,
            host: target.host,
            dst: rounds.last().map(|r| r.dst.to_string()),
            probe: ProbeKind::Icmp,
            interval_ms: target.interval_ms,
            paused: target.paused,
            error: err,
            now_ms: now,
            from_ms,
            to_ms,
            bucket_ms,
            selected_ttl: active_ttl,
            verdict,
            findings,
            hops: hop_rows,
            home,
            changes,
            dest_buckets,
            selected_hop_buckets,
            latest_round_reached: latest_valid.map(|r| r.reached),
            latest_round_path_len: latest_valid.map(|r| r.path_len),
            latest_round_ts_ms: latest_valid.map(|r| r.ts_ms),
        })
    }

    pub fn get_history_strip(
        &self,
        target_id: Option<i64>,
        days: u32,
        end_ms: Option<i64>,
    ) -> Result<HistoryStripSnapshot, String> {
        let now = now_ms();
        let d = match days {
            7 => 7i64,
            30 => 30i64,
            _ => 1i64,
        };
        let span_ms = d * 86_400_000;
        let to_ms = end_ms.unwrap_or(now).min(now);
        let from_ms = to_ms - span_ms;
        let slots = 200usize;
        let step_ms = (span_ms / slots as i64).max(1);
        let st = self.store.lock().unwrap_or_else(|e| e.into_inner());
        let cells = st.query_history_strip(target_id, from_ms, to_ms, slots)?;
        let earliest_ms = st.earliest_round_ms(target_id);
        Ok(HistoryStripSnapshot {
            span_ms,
            from_ms,
            to_ms,
            step_ms,
            cells,
            earliest_ms,
        })
    }

    pub fn compare_periods(
        &self,
        target_id: i64,
        from_a_ms: i64,
        to_a_ms: i64,
        from_b_ms: i64,
        to_b_ms: i64,
    ) -> Result<CompareSnapshot, String> {
        let (host, rounds_a, rounds_b) = {
            let st = self.store.lock().unwrap_or_else(|e| e.into_inner());
            let host = st
                .list_targets()?
                .into_iter()
                .find(|t| t.id == target_id)
                .map(|t| t.host)
                .ok_or_else(|| format!("未找到目标 ID {target_id}"))?;
            let a = st.query_rounds(target_id, from_a_ms, to_a_ms)?;
            let b = st.query_rounds(target_id, from_b_ms, to_b_ms)?;
            (host, a, b)
        };
        Ok(compare_windows(
            target_id,
            &host,
            from_a_ms,
            to_a_ms,
            &rounds_a,
            from_b_ms,
            to_b_ms,
            &rounds_b,
            |ip_s| ip_s.parse::<IpAddr>().ok().and_then(|ip| self.resolve_hop_name(ip)),
        ))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn export_report(
        &mut self,
        target_id: i64,
        window_secs: i64,
        end_ms: Option<i64>,
        range_from_ms: Option<i64>,
        range_to_ms: Option<i64>,
        format: &str,
        save_path: Option<&str>,
        map_png_data_url: Option<&str>,
    ) -> Result<ReportExportResult, String> {
        let trace = self.get_trace(
            target_id,
            window_secs,
            end_ms,
            range_from_ms,
            range_to_ms,
            None,
            Some(120),
        )?;
        let fmt = format.to_lowercase();
        let (ext, content) = match fmt.as_str() {
            "csv" => ("csv", export_csv(&trace)),
            "json" => ("json", export_json(&trace)),
            _ => ("html", export_html(&trace, map_png_data_url)),
        };

        let out_path = if let Some(p) = save_path.filter(|s| !s.trim().is_empty()) {
            let path = PathBuf::from(p);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            std::fs::write(&path, content.as_bytes()).map_err(|e| format!("写入报告文件失败: {e}"))?;
            Some(crate::development::path_text(&path))
        } else {
            let dir = self.base_dir.join("reports");
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let safe_host: String = trace
                .host
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' })
                .collect();
            let ts = chrono::Local::now().format("%Y%m%d-%H%M%S");
            let file = dir.join(format!("nettrace-{safe_host}-{ts}.{ext}"));
            std::fs::write(&file, content.as_bytes()).map_err(|e| format!("保存默认报告失败: {e}"))?;
            Some(crate::development::path_text(&file))
        };

        let byte_len = content.len();
        Ok(ReportExportResult {
            format: ext.to_string(),
            file_path: out_path,
            content,
            byte_len,
        })
    }
}

fn db_path_for(dir: &Path, mode: NetTraceMode) -> PathBuf {
    match mode {
        NetTraceMode::Real => dir.join("nettrace.db"),
        NetTraceMode::Sim => dir.join("nettrace-sim.db"),
    }
}

fn resolve_real_v4(host: &str) -> Result<Ipv4Addr, String> {
    let h = host.trim();
    if let Ok(ip) = h.parse::<Ipv4Addr>() {
        return Ok(ip);
    }
    let addrs = (h, 0)
        .to_socket_addrs()
        .map_err(|e| format!("域名解析失败: {e}"))?;
    addrs
        .filter_map(|sa| match sa.ip() {
            IpAddr::V4(v4) => Some(v4),
            IpAddr::V6(_) => None,
        })
        .next()
        .ok_or_else(|| "未找到该主机的 IPv4 解析记录".to_string())
}

#[allow(clippy::too_many_arguments)]
fn run_monitor_loop(
    target: TargetConfigRow,
    mode: NetTraceMode,
    phase: Duration,
    stop: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    interval_ms: Arc<AtomicU64>,
    store: Arc<Mutex<NetTraceStore>>,
    budget: Arc<ProbeBudget>,
    alerts: Arc<Mutex<AlertEngine>>,
    errors: Arc<Mutex<HashMap<i64, String>>>,
    sim: Arc<SimNet>,
    alert_loss_pct: f64,
    alerts_enabled: bool,
) {
    let mut prober: Box<dyn Prober> = match mode {
        NetTraceMode::Sim => sim.prober(),
        NetTraceMode::Real => match new_prober() {
            Ok(p) => p,
            Err(e) => {
                errors
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .insert(target.id, format!("无法初始化 ICMP 探测句柄: {e}"));
                return;
            }
        },
    };
    let share = budget.share();

    if !phase.is_zero() {
        sleep_interruptible(phase, &stop);
    }

    let mut dst: Option<Ipv4Addr> = None;
    let mut next_resolve = Instant::now();
    let mut path_len: Option<u8> = None;
    let mut deepest: Option<u8> = None;
    let mut lost_streak: u32 = 0;
    let mut full_round_at = Instant::now() + FULL_ROUND_EVERY;

    while !stop.load(Ordering::Relaxed) {
        if paused.load(Ordering::Relaxed) {
            sleep_interruptible(Duration::from_millis(250), &stop);
            continue;
        }
        let loop_start = Instant::now();
        let interval = Duration::from_millis(interval_ms.load(Ordering::Relaxed).clamp(500, 60_000));

        if dst.is_none() || loop_start >= next_resolve {
            let resolved = match mode {
                NetTraceMode::Sim => sim.resolve(&target.host).map_err(|e| e.to_string()),
                NetTraceMode::Real => resolve_real_v4(&target.host),
            };
            match resolved {
                Ok(ip) => {
                    if dst != Some(ip) {
                        path_len = None;
                        deepest = None;
                        lost_streak = 0;
                    }
                    dst = Some(ip);
                    next_resolve = Instant::now() + RESOLVE_EVERY;
                    errors
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .remove(&target.id);
                }
                Err(msg) => {
                    if dst.is_none() {
                        errors
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .insert(target.id, msg);
                        next_resolve = Instant::now() + Duration::from_secs(5);
                        sleep_interruptible(Duration::from_secs(1), &stop);
                        continue;
                    } else {
                        next_resolve = Instant::now() + Duration::from_secs(30);
                    }
                }
            }
        }

        let Some(target_ip) = dst else {
            sleep_interruptible(Duration::from_millis(500), &stop);
            continue;
        };

        let due_full = loop_start >= full_round_at;
        let max_ttl = match (path_len, deepest) {
            (Some(len), _) if lost_streak < LOST_BEFORE_FULL_ROUND || !due_full => len,
            (Some(_), _) => MAX_TTL,
            (None, Some(d)) if !due_full => d.saturating_add(SILENT_PAST).clamp(1, MAX_TTL),
            _ => MAX_TTL,
        };

        if share.take(u32::from(max_ttl)) {
            if max_ttl >= MAX_TTL {
                full_round_at = Instant::now() + FULL_ROUND_EVERY;
            }
            let ts_start = now_ms();
            let steady_start = Instant::now();
            let spec = RoundSpec {
                dst: target_ip,
                max_ttl,
                timeout: PROBE_TIMEOUT,
                payload: 32,
                send_gap: PROBE_SEND_GAP,
            };
            let res = prober.round(&spec);
            let steady_took = steady_start.elapsed();
            let wall_took_ms = (now_ms() - ts_start).max(0) as u64;
            let took = steady_took.max(Duration::from_millis(wall_took_ms));
            let max_expected =
                PROBE_SEND_GAP * u32::from(max_ttl) + PROBE_TIMEOUT + Duration::from_millis(500);

            // Sleep / clock-jump guard: discard stalled rounds instead of counting false loss.
            if took <= max_expected + SLEPT_MARGIN {
                match res {
                    Ok(samples) => {
                        let rec = assemble_round(IpAddr::V4(target_ip), ts_start, samples);
                        let stopped_short = !rec.reached
                            && max_ttl < MAX_TTL
                            && rec
                                .hops
                                .last()
                                .is_some_and(|h| h.kind == super::types::ReplyKind::TimeExceeded);
                        if stopped_short {
                            path_len = None;
                        } else {
                            let answered = rec
                                .hops
                                .iter()
                                .rev()
                                .find(|h| h.kind.answered())
                                .map_or(0, |h| h.ttl);
                            deepest = Some(if max_ttl >= MAX_TTL {
                                answered
                            } else {
                                deepest.unwrap_or(0).max(answered)
                            });
                            if rec.reached {
                                path_len = Some(rec.path_len);
                                lost_streak = 0;
                                full_round_at = Instant::now() + FULL_ROUND_EVERY;
                            } else if !not_sent(&rec) {
                                lost_streak += 1;
                            }
                            let mut st = store.lock().unwrap_or_else(|e| e.into_inner());
                            let _ = st.insert_round(target.id, &rec);
                            let recent = st
                                .query_rounds(target.id, ts_start - 15 * 60 * 1000, ts_start + 1)
                                .unwrap_or_default();
                            drop(st);
                            alerts
                                .lock()
                                .unwrap_or_else(|e| e.into_inner())
                                .evaluate_target(
                                    target.id,
                                    &target.host,
                                    &recent,
                                    ts_start,
                                    alert_loss_pct,
                                    alerts_enabled,
                                );
                            errors
                                .lock()
                                .unwrap_or_else(|e| e.into_inner())
                                .remove(&target.id);
                        }
                    }
                    Err(e) => {
                        errors
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .insert(target.id, format!("探测执行失败: {e}"));
                    }
                }
            }
        }

        let elapsed = loop_start.elapsed();
        if interval > elapsed {
            sleep_interruptible(interval - elapsed, &stop);
        }
    }
}

fn sleep_interruptible(dur: Duration, stop: &AtomicBool) {
    let step = Duration::from_millis(120);
    let end = Instant::now() + dur;
    while Instant::now() < end {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let left = end.saturating_duration_since(Instant::now());
        std::thread::sleep(left.min(step));
    }
}
