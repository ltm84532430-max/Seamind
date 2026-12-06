//! Core per-hop aggregation, intelligent hop status classification, loss-origin root-cause
//! attribution, timeline bucketing, and plain-language Chinese diagnostic findings.

use super::types::{
    Bucket, HopSample, HopStats, HopStatus, ProbeKind, ReplyKind, RoundRecord, RouteChange,
    RouteChangeKind, Verdict,
};
use std::collections::HashMap;
use std::net::IpAddr;

pub const LOSS_NOTABLE_PCT: f64 = 2.0;

/// A round where every single probe errored locally (computer offline / interface down):
/// treated as an unmeasured gap, never counted as network packet loss.
pub fn not_sent(r: &RoundRecord) -> bool {
    !r.hops.is_empty() && r.hops.iter().all(|h| h.kind == ReplyKind::Error)
}

/// Assemble raw samples from a prober into a normalized `RoundRecord`.
pub fn assemble_round(dst: IpAddr, ts_ms: i64, mut samples: Vec<HopSample>) -> RoundRecord {
    samples.sort_by_key(|h| h.ttl);
    // Find first Echo (destination reached) or Unreachable.
    if let Some(pos) = samples.iter().position(|h| h.kind == ReplyKind::Echo) {
        let path_len = samples[pos].ttl;
        samples.truncate(pos + 1);
        return RoundRecord {
            ts_ms,
            probe: ProbeKind::Icmp,
            dst,
            path_len,
            reached: true,
            hops: samples,
        };
    }
    if let Some(pos) = samples.iter().position(|h| h.kind == ReplyKind::Unreachable) {
        let path_len = samples[pos].ttl;
        samples.truncate(pos + 1);
        return RoundRecord {
            ts_ms,
            probe: ProbeKind::Icmp,
            dst,
            path_len,
            reached: false,
            hops: samples,
        };
    }
    // Unreached: truncate one hop past the deepest responder (keeping all Error rounds intact).
    let all_err = !samples.is_empty() && samples.iter().all(|h| h.kind == ReplyKind::Error);
    if all_err {
        let path_len = samples.last().map_or(0, |h| h.ttl);
        return RoundRecord {
            ts_ms,
            probe: ProbeKind::Icmp,
            dst,
            path_len,
            reached: false,
            hops: samples,
        };
    }
    let last_ans = samples.iter().rposition(|h| h.kind.answered());
    let keep = match last_ans {
        Some(idx) => (idx + 2).min(samples.len()),
        None => samples.len().min(1),
    };
    samples.truncate(keep);
    let path_len = samples.last().map_or(0, |h| h.ttl);
    RoundRecord {
        ts_ms,
        probe: ProbeKind::Icmp,
        dst,
        path_len,
        reached: false,
        hops: samples,
    }
}

/// Mode of `path_len` across reached rounds (ties favor shorter TTL); falls back to `toward`,
/// else mode across all measured rounds.
pub fn destination_ttl(rounds: &[RoundRecord], toward: Option<u8>) -> Option<u8> {
    let mut counts: HashMap<u8, u32> = HashMap::new();
    for r in rounds {
        if not_sent(r) || !r.reached || r.path_len == 0 {
            continue;
        }
        *counts.entry(r.path_len).or_insert(0) += 1;
    }
    if let Some((&ttl, _)) = counts
        .iter()
        .max_by(|(t1, c1), (t2, c2)| c1.cmp(c2).then_with(|| t2.cmp(t1)))
    {
        return Some(ttl);
    }
    if let Some(d) = toward.filter(|&d| d > 0) {
        return Some(d);
    }
    for r in rounds {
        if not_sent(r) || r.path_len == 0 {
            continue;
        }
        *counts.entry(r.path_len).or_insert(0) += 1;
    }
    counts
        .into_iter()
        .max_by(|(t1, c1), (t2, c2)| c1.cmp(c2).then_with(|| t2.cmp(t1)))
        .map(|(ttl, _)| ttl)
}

#[derive(Default)]
struct HopAcc {
    sent: u32,
    recv: u32,
    echo: u32,
    unreachable: u32,
    missed_reached: u32,
    addrs: HashMap<IpAddr, u32>,
    last_addr: Option<IpAddr>,
    last_ms: Option<f64>,
    last_lost: bool,
    n_rtt: u32,
    sum_rtt: f64,
    min_rtt: f64,
    max_rtt: f64,
    prev_rtt: Option<f64>,
    jitter_sum: f64,
    jitter_n: u32,
}

impl HopAcc {
    fn add_sample(&mut self, h: &HopSample) {
        self.sent += 1;
        if !h.kind.answered() {
            self.last_lost = true;
            return;
        }
        self.last_lost = false;
        self.recv += 1;
        if h.kind == ReplyKind::Echo {
            self.echo += 1;
        }
        let is_unreach = h.kind == ReplyKind::Unreachable;
        if is_unreach {
            self.unreachable += 1;
        }
        if let Some(ip) = h.addr {
            *self.addrs.entry(ip).or_insert(0) += 1;
            self.last_addr = Some(ip);
        }
        // Unreachable replies carry ARP/timeout delay, not path latency.
        if !is_unreach {
            if let Some(ms) = h.rtt_ms() {
                if self.n_rtt == 0 {
                    self.min_rtt = ms;
                    self.max_rtt = ms;
                } else {
                    self.min_rtt = self.min_rtt.min(ms);
                    self.max_rtt = self.max_rtt.max(ms);
                }
                if let Some(prev) = self.prev_rtt {
                    self.jitter_sum += (ms - prev).abs();
                    self.jitter_n += 1;
                }
                self.prev_rtt = Some(ms);
                self.n_rtt += 1;
                self.sum_rtt += ms;
                self.last_ms = Some(ms);
            }
        }
    }

    fn primary_addr(&self) -> Option<IpAddr> {
        self.addrs
            .iter()
            .max_by(|(a1, c1), (a2, c2)| c1.cmp(c2).then_with(|| a2.cmp(a1)))
            .map(|(&ip, _)| ip)
            .or(self.last_addr)
    }
}

/// Aggregate per-hop metrics and run Whilo-Trace's exact classification + loss-origin attribution.
pub fn aggregate_hops(rounds: &[RoundRecord], toward: Option<u8>) -> Vec<HopStats> {
    let valid: Vec<&RoundRecord> = rounds.iter().filter(|r| !not_sent(r)).collect();
    if valid.is_empty() {
        return Vec::new();
    }
    let dest_ttl = destination_ttl(rounds, toward);
    let max_ttl = valid
        .iter()
        .flat_map(|r| r.hops.iter().map(|h| h.ttl))
        .chain(dest_ttl)
        .max()
        .unwrap_or(0);
    if max_ttl == 0 {
        return Vec::new();
    }

    let mut accs: Vec<HopAcc> = (0..usize::from(max_ttl))
        .map(|_| HopAcc::default())
        .collect();

    for r in &valid {
        let mut seen_ttls = [false; 65];
        for h in &r.hops {
            if h.ttl == 0 || usize::from(h.ttl) > accs.len() {
                continue;
            }
            seen_ttls[usize::from(h.ttl)] = true;
            accs[usize::from(h.ttl - 1)].add_sample(h);
        }
        // Account for truncated lost rounds (`lost_past_end`): when a round failed to reach the
        // destination and stopped at `r.path_len`, every hop from `r.path_len + 1..=dest_ttl`
        // suffered path loss.
        if !r.reached {
            if let Some(d) = dest_ttl {
                for ttl in (r.path_len.saturating_add(1))..=d {
                    if usize::from(ttl) <= accs.len() && !seen_ttls[usize::from(ttl)] {
                        let a = &mut accs[usize::from(ttl - 1)];
                        a.sent += 1;
                        a.last_lost = true;
                    }
                }
            }
        } else if let Some(d) = dest_ttl {
            // If the route momentarily shifted past `dest_ttl` and still reached the destination,
            // missing `dest_ttl` is not destination loss.
            if usize::from(d) <= accs.len() && !seen_ttls[usize::from(d)] && r.path_len > d {
                accs[usize::from(d - 1)].missed_reached += 1;
            }
        }
    }

    let mut rows: Vec<HopStats> = Vec::new();
    for (idx, acc) in accs.into_iter().enumerate() {
        let ttl = (idx + 1) as u8;
        if acc.sent == 0 {
            continue;
        }
        let is_dest = dest_ttl == Some(ttl) && (acc.echo > 0 || acc.recv == 0);
        let mut sent = acc.sent;
        let mut recv = acc.recv;
        if is_dest {
            recv = recv.saturating_sub(acc.unreachable);
            sent = sent.saturating_sub(acc.missed_reached);
        }
        let loss_pct = if sent > 0 {
            100.0 * f64::from(sent.saturating_sub(recv)) / f64::from(sent)
        } else {
            0.0
        };
        rows.push(HopStats {
            ttl,
            addr: acc.primary_addr(),
            sent,
            recv,
            unreachable: acc.unreachable,
            loss_pct: round2(loss_pct),
            last_ms: acc.last_ms.map(round2),
            last_lost: acc.last_lost,
            avg_ms: (acc.n_rtt > 0).then(|| round2(acc.sum_rtt / f64::from(acc.n_rtt))),
            min_ms: (acc.n_rtt > 0).then(|| round2(acc.min_rtt)),
            max_ms: (acc.n_rtt > 0).then(|| round2(acc.max_rtt)),
            jitter_ms: (acc.jitter_n > 0)
                .then(|| round2(acc.jitter_sum / f64::from(acc.jitter_n))),
            status: HopStatus::Ok,
            dest: is_dest,
            is_loss_origin: false,
        });
    }

    classify_hops(&mut rows);
    rows
}

fn notable(count: u32, sent: u32) -> bool {
    sent > 0 && f64::from(count) * 100.0 >= LOSS_NOTABLE_PCT * f64::from(sent)
}

/// Whilo-Trace's exact hop classification & backward `loss_origin` walk.
pub fn classify_hops(rows: &mut [HopStats]) {
    if rows.is_empty() {
        return;
    }
    let dest_idx = rows.iter().position(|r| r.dest);

    let snapshot: Vec<(u32, u32, u32, f64, bool)> = rows
        .iter()
        .map(|r| (r.sent, r.recv, r.unreachable, r.loss_pct, r.dest))
        .collect();

    for i in 0..rows.len() {
        let (sent, recv, unreach, loss_pct, is_dest) = snapshot[i];
        let later = &snapshot[i + 1..];
        let later_alive = later.iter().any(|x| x.1 > 0);
        let carried = match dest_idx {
            Some(d) if i < d => &snapshot[i + 1..=d],
            Some(_) => &[],
            None => later,
        };
        let later_min_loss = carried
            .iter()
            .filter(|x| x.1 > 0)
            .map(|x| x.3)
            .reduce(f64::min);

        let status = if !is_dest && notable(unreach, sent) {
            HopStatus::Unreachable
        } else if recv == 0 {
            if later_alive {
                HopStatus::Silent
            } else {
                HopStatus::NoReply
            }
        } else if loss_pct < LOSS_NOTABLE_PCT {
            HopStatus::Ok
        } else if let Some(down) = later_min_loss {
            let drop_margin = (loss_pct * 0.5).max(LOSS_NOTABLE_PCT);
            if down + drop_margin <= loss_pct + 1e-6 {
                HopStatus::RateLimited
            } else {
                HopStatus::Lossy
            }
        } else {
            HopStatus::Lossy
        };
        rows[i].status = status;
        rows[i].is_loss_origin = false;
    }

    // Walk backwards from destination to identify the earliest hop where real path loss started.
    if let Some(d) = dest_idx {
        if rows[d].status == HopStatus::Lossy || rows[d].status == HopStatus::NoReply {
            let mut origin = d;
            let mut saw_limited = false;
            for j in (0..d).rev() {
                match rows[j].status {
                    HopStatus::Lossy | HopStatus::Unreachable | HopStatus::NoReply => {
                        origin = j;
                        saw_limited = false;
                    }
                    HopStatus::Silent => continue,
                    HopStatus::RateLimited => {
                        saw_limited = true;
                        continue;
                    }
                    HopStatus::Ok => break,
                }
            }
            if !(origin == d && saw_limited) {
                rows[origin].is_loss_origin = true;
            }
        }
    }
}

/// Produce summary verdict from rounds + classified hop rows.
pub fn build_verdict(rounds: &[RoundRecord], hops: &[HopStats]) -> Verdict {
    let mut measured = 0u32;
    let mut not_sent_rounds = 0u32;
    let mut reached_count = 0u32;
    let mut dest_rtt_sum = 0.0;
    let mut dest_rtt_n = 0u32;

    for r in rounds {
        if not_sent(r) {
            not_sent_rounds += 1;
            continue;
        }
        measured += 1;
        if r.reached {
            reached_count += 1;
            if let Some(ms) = r.destination().and_then(|h| h.rtt_ms()) {
                dest_rtt_sum += ms;
                dest_rtt_n += 1;
            }
        }
    }

    let dest_loss_pct = (measured > 0)
        .then(|| round2(100.0 * f64::from(measured - reached_count) / f64::from(measured)));
    let dest_avg_ms = (dest_rtt_n > 0).then(|| round2(dest_rtt_sum / f64::from(dest_rtt_n)));
    let dest_ttl = hops.iter().find(|h| h.dest).map(|h| h.ttl);
    let origin = hops.iter().find(|h| h.is_loss_origin);

    Verdict {
        rounds: measured,
        not_sent_rounds,
        dest_ttl,
        dest_loss_pct,
        dest_avg_ms,
        origin_ttl: origin.map(|h| h.ttl),
        origin_addr: origin.and_then(|h| h.addr.map(|ip| ip.to_string())),
        silent_hops: hops
            .iter()
            .filter(|h| h.status == HopStatus::Silent)
            .map(|h| h.ttl)
            .collect(),
        rate_limited_hops: hops
            .iter()
            .filter(|h| h.status == HopStatus::RateLimited)
            .map(|h| h.ttl)
            .collect(),
        unreachable_hops: hops
            .iter()
            .filter(|h| h.status == HopStatus::Unreachable)
            .map(|h| h.ttl)
            .collect(),
    }
}

/// Build fixed-grid timeline buckets for either the destination (`hop_ttl = None`) or a specific hop.
pub fn build_buckets(
    rounds: &[RoundRecord],
    from_ms: i64,
    to_ms: i64,
    bucket_ms: i64,
    hop_ttl: Option<u8>,
    dest_ttl: Option<u8>,
) -> Vec<Bucket> {
    let b = bucket_ms.max(1);
    let n = ((to_ms - from_ms).max(b) / b).clamp(1, 2000) as usize;
    let mut cells: Vec<BucketAcc> = (0..n).map(|_| BucketAcc::default()).collect();

    for r in rounds {
        if not_sent(r) || r.ts_ms < from_ms || r.ts_ms >= to_ms {
            continue;
        }
        let idx = ((r.ts_ms - from_ms) / b) as usize;
        if idx >= n {
            continue;
        }
        let cell = &mut cells[idx];
        match hop_ttl {
            None => {
                cell.sent += 1;
                if r.reached {
                    cell.recv += 1;
                    if let Some(ms) = r.destination().and_then(|h| h.rtt_ms()) {
                        cell.add_rtt(ms);
                    }
                } else {
                    cell.lost_path += 1;
                }
            }
            Some(ttl) => {
                let dest_lost = !r.reached;
                if let Some(h) = r.hop(ttl) {
                    cell.sent += 1;
                    if h.kind.answered() && !(dest_ttl == Some(ttl) && h.kind == ReplyKind::Unreachable) {
                        cell.recv += 1;
                        if h.kind != ReplyKind::Unreachable {
                            if let Some(ms) = h.rtt_ms() {
                                cell.add_rtt(ms);
                            }
                        }
                    } else if dest_lost {
                        cell.lost_path += 1;
                    } else {
                        cell.lost_partial += 1;
                    }
                } else if dest_lost && dest_ttl.is_some_and(|d| ttl <= d && r.path_len < ttl) {
                    cell.sent += 1;
                    cell.lost_path += 1;
                }
            }
        }
    }

    let mut prev_bucket_last: Option<f64> = None;
    cells
        .into_iter()
        .enumerate()
        .map(|(i, c)| {
            let mut jsum = c.jsum;
            let mut jn = c.jn;
            if let (Some(prev), Some(first)) = (prev_bucket_last, c.first_rtt) {
                jsum += (first - prev).abs();
                jn += 1;
            }
            if c.last_rtt.is_some() {
                prev_bucket_last = c.last_rtt;
            }
            Bucket {
                ts_ms: from_ms + (i as i64) * b,
                sent: c.sent,
                recv: c.recv,
                lost_path: c.lost_path,
                lost_partial: c.lost_partial,
                avg_ms: (c.n_rtt > 0).then(|| round2(c.sum_rtt / f64::from(c.n_rtt))),
                min_ms: (c.n_rtt > 0).then(|| round2(c.min_rtt)),
                max_ms: (c.n_rtt > 0).then(|| round2(c.max_rtt)),
                jitter_ms: (jn > 0).then(|| round2(jsum / f64::from(jn))),
            }
        })
        .collect()
}

#[derive(Default)]
struct BucketAcc {
    sent: u32,
    recv: u32,
    lost_path: u32,
    lost_partial: u32,
    n_rtt: u32,
    sum_rtt: f64,
    min_rtt: f64,
    max_rtt: f64,
    first_rtt: Option<f64>,
    last_rtt: Option<f64>,
    jsum: f64,
    jn: u32,
}

impl BucketAcc {
    fn add_rtt(&mut self, ms: f64) {
        if self.n_rtt == 0 {
            self.min_rtt = ms;
            self.max_rtt = ms;
            self.first_rtt = Some(ms);
        } else {
            self.min_rtt = self.min_rtt.min(ms);
            self.max_rtt = self.max_rtt.max(ms);
            if let Some(last) = self.last_rtt {
                self.jsum += (ms - last).abs();
                self.jn += 1;
            }
        }
        self.n_rtt += 1;
        self.sum_rtt += ms;
        self.last_rtt = Some(ms);
    }
}

/// Generate clear Chinese diagnostic findings for a trace, ranked by diagnostic significance.
pub fn build_trace_findings_zh(v: &Verdict, changes: &[RouteChange]) -> Vec<String> {
    let mut lines = Vec::new();
    match v.dest_loss_pct {
        None => lines.push("当前时间窗口内暂无采样数据。".to_string()),
        Some(loss) if loss >= 100.0 => lines.push(format!(
            "目标主机在最近 {} 轮探测中完全无响应（100% 丢包）。",
            v.rounds
        )),
        Some(loss) if loss < LOSS_NOTABLE_PCT => {
            let avg = v
                .dest_avg_ms
                .map(|m| format!("{m:.1} ms"))
                .unwrap_or_else(|| "—".to_string());
            lines.push(format!(
                "端到端链路健康：{} 轮探测丢包率 {:.1}%，平均延迟 {}。",
                v.rounds, loss, avg
            ));
        }
        Some(loss) => {
            lines.push(format!(
                "目标端检测到显著丢包：{:.1}%（共 {} 轮探测）。",
                loss, v.rounds
            ));
            if let Some(ttl) = v.origin_ttl.filter(|&t| v.dest_ttl != Some(t)) {
                let addr = v
                    .origin_addr
                    .as_deref()
                    .map(|a| format!(" ({a})"))
                    .unwrap_or_default();
                lines.push(format!(
                    "丢包根因定位：从第 {ttl} 跳{addr} 开始出现丢包，并持续传导至目标主机。"
                ));
            } else if v.origin_ttl.is_some() {
                lines.push("丢包仅出现在目标主机末跳，中间路由转发正常。".to_string());
            }
        }
    }

    if v.not_sent_rounds > 0 {
        lines.push(format!(
            "有 {} 轮因本机断网或接口不可用未发出探测（已标记为采集空档，未计入丢包）。",
            v.not_sent_rounds
        ));
    }

    if !v.unreachable_hops.is_empty() {
        lines.push(format!(
            "第 {} 跳路由器返回 ICMP 目标不可达（Destination Unreachable）。",
            join_ttls(&v.unreachable_hops)
        ));
    }
    if !v.silent_hops.is_empty() {
        lines.push(format!(
            "第 {} 跳静默不响应 ICMP 探测，但后续跳数应答正常（属正常防火墙策略，非真实丢包）。",
            join_ttls(&v.silent_hops)
        ));
    }
    if !v.rate_limited_hops.is_empty() {
        lines.push(format!(
            "第 {} 跳对 ICMP 探测进行了控制面限速（仅部分回复，后续链路无传导丢包）。",
            join_ttls(&v.rate_limited_hops)
        ));
    }
    if !changes.is_empty() {
        let routers = changes
            .iter()
            .filter(|c| c.kind == RouteChangeKind::Router)
            .count();
        let lengths = changes
            .iter()
            .filter(|c| c.kind == RouteChangeKind::Length)
            .count();
        let addrs = changes
            .iter()
            .filter(|c| c.kind == RouteChangeKind::Address)
            .count();
        lines.push(format!(
            "窗口内检测到 {} 次路由变更（路由器切换 {} / 跳数变化 {} / 目标 IP 变更 {}）。",
            changes.len(),
            routers,
            lengths,
            addrs
        ));
    }
    lines
}

fn join_ttls(ttls: &[u8]) -> String {
    ttls.iter()
        .map(u8::to_string)
        .collect::<Vec<_>>()
        .join("、")
}

pub fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}
