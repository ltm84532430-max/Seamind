//! Anti-flap alert state machine for target outages and sustained packet loss.

use super::stats::{aggregate_hops, build_verdict, not_sent};
use super::types::{AlertEventDto, RoundRecord};
use std::collections::HashMap;

pub const DOWN_AFTER_MS: i64 = 60_000;
pub const DOWN_ROUNDS: usize = 3;
pub const LOSS_SPAN_MS: i64 = 120_000;
pub const LOSS_ROUNDS: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ActiveAlertKind {
    Down,
    Loss,
}

#[derive(Debug, Clone)]
pub enum Condition {
    Unknown,
    Down {
        for_ms: i64,
        last_hop: Option<(u8, String)>,
    },
    Loss {
        pct: f64,
        origin: Option<(u8, Option<String>)>,
    },
    Fine {
        loss_pct: f64,
    },
}

#[derive(Debug, Default)]
pub struct TargetAlertTracker {
    pub active: Option<ActiveAlertKind>,
    pub answered_before: bool,
    pub loss_from_ms: i64,
}

#[derive(Debug, Default)]
pub struct AlertEngine {
    trackers: HashMap<i64, TargetAlertTracker>,
    pub events: Vec<AlertEventDto>,
}

impl AlertEngine {
    pub fn evaluate_target(
        &mut self,
        target_id: i64,
        host: &str,
        rounds: &[RoundRecord],
        now_ms: i64,
        threshold_pct: f64,
        enabled: bool,
    ) {
        if !enabled {
            return;
        }
        let tracker = self.trackers.entry(target_id).or_default();
        if rounds.iter().any(|r| !not_sent(r) && r.reached) {
            tracker.answered_before = true;
        }
        let cond = assess(
            rounds,
            now_ms,
            threshold_pct,
            tracker.answered_before,
            tracker.loss_from_ms,
        );
        let (next_state, event_msg) = step_state(tracker.active, &cond, host, threshold_pct);
        if tracker.active == Some(ActiveAlertKind::Down) && next_state.is_none() {
            // Prevent the just-finished outage from immediately re-firing a loss alert.
            tracker.loss_from_ms = now_ms;
        }
        tracker.active = next_state;

        if let Some((kind, active, message)) = event_msg {
            // Update or push alert event (keep latest 30).
            for ev in &mut self.events {
                if ev.target_id == target_id && ev.kind == kind && ev.active {
                    ev.active = false;
                }
            }
            self.events.push(AlertEventDto {
                id: format!("{target_id}-{kind}-{now_ms}"),
                target_id,
                host: host.to_string(),
                kind: kind.to_string(),
                active,
                message,
                ts_ms: now_ms,
            });
            if self.events.len() > 30 {
                let excess = self.events.len() - 30;
                self.events.drain(..excess);
            }
        }
    }

    pub fn ack_all(&mut self) {
        for ev in &mut self.events {
            ev.active = false;
        }
    }

    pub fn remove_target(&mut self, target_id: i64) {
        self.trackers.remove(&target_id);
        self.events.retain(|e| e.target_id != target_id);
    }

    pub fn clear(&mut self) {
        self.trackers.clear();
        self.events.clear();
    }
}

pub fn assess(
    rounds: &[RoundRecord],
    now_ms: i64,
    threshold_pct: f64,
    answered_before: bool,
    loss_from_ms: i64,
) -> Condition {
    if !answered_before {
        return Condition::Unknown;
    }
    let valid: Vec<&RoundRecord> = rounds.iter().filter(|r| !not_sent(r)).collect();
    if valid.is_empty() {
        return Condition::Unknown;
    }

    // Check trailing consecutive lost rounds first.
    let mut streak = 0usize;
    let mut first_lost_ms = now_ms;
    for r in valid.iter().rev() {
        if r.reached {
            break;
        }
        streak += 1;
        first_lost_ms = r.ts_ms;
    }
    if streak >= DOWN_ROUNDS {
        let for_ms = now_ms - first_lost_ms;
        if for_ms < DOWN_AFTER_MS {
            return Condition::Unknown;
        }
        let last_hop = valid.last().and_then(|r| {
            r.hops
                .iter()
                .rev()
                .find(|h| h.kind.answered())
                .and_then(|h| Some((h.ttl, h.addr?.to_string())))
        });
        return Condition::Down { for_ms, last_hop };
    }

    // Check loss over the last 2 minutes (if >= 20 rounds) or last 20 rounds.
    let eligible: Vec<RoundRecord> = valid
        .into_iter()
        .filter(|r| r.ts_ms >= loss_from_ms)
        .cloned()
        .collect();
    if eligible.len() < LOSS_ROUNDS {
        return Condition::Unknown;
    }
    let recent_2m: Vec<RoundRecord> = eligible
        .iter()
        .filter(|r| r.ts_ms >= now_ms - LOSS_SPAN_MS)
        .cloned()
        .collect();
    let sample = if recent_2m.len() >= LOSS_ROUNDS {
        recent_2m
    } else {
        eligible[eligible.len() - LOSS_ROUNDS..].to_vec()
    };

    let lost = sample.iter().filter(|r| !r.reached).count();
    let pct = 100.0 * (lost as f64) / (sample.len() as f64);
    if pct >= threshold_pct {
        let hops = aggregate_hops(&sample, None);
        let v = build_verdict(&sample, &hops);
        let origin = v
            .origin_ttl
            .filter(|&t| v.dest_ttl != Some(t))
            .map(|t| (t, v.origin_addr));
        Condition::Loss { pct, origin }
    } else {
        Condition::Fine { loss_pct: pct }
    }
}

pub fn step_state(
    active: Option<ActiveAlertKind>,
    cond: &Condition,
    host: &str,
    threshold_pct: f64,
) -> (Option<ActiveAlertKind>, Option<(&'static str, bool, String)>) {
    match (active, cond) {
        (_, Condition::Unknown) => (active, None),
        (Some(ActiveAlertKind::Down), Condition::Down { .. }) => (Some(ActiveAlertKind::Down), None),
        (_, Condition::Down { for_ms, last_hop }) => {
            let secs = (for_ms / 1000).max(1);
            let tail = last_hop
                .as_ref()
                .map(|(ttl, ip)| format!("，最后响应第 {ttl} 跳 ({ip})"))
                .unwrap_or_default();
            (
                Some(ActiveAlertKind::Down),
                Some((
                    "down",
                    true,
                    format!("{host} 已持续中断 {secs} 秒{tail}"),
                )),
            )
        }
        (Some(ActiveAlertKind::Down), Condition::Fine { .. } | Condition::Loss { .. }) => (
            None,
            Some(("down", false, format!("{host} 已恢复响应"))),
        ),
        (None, Condition::Loss { pct, origin }) => {
            let where_s = origin
                .as_ref()
                .map(|(ttl, ip)| {
                    let ip_s = ip.as_deref().map(|a| format!(" ({a})")).unwrap_or_default();
                    format!("，起于第 {ttl} 跳{ip_s}")
                })
                .unwrap_or_default();
            (
                Some(ActiveAlertKind::Loss),
                Some((
                    "loss",
                    true,
                    format!("{host} 持续丢包 {pct:.1}%（阈值 {threshold_pct:.0}%）{where_s}"),
                )),
            )
        }
        (Some(ActiveAlertKind::Loss), Condition::Loss { .. }) => {
            (Some(ActiveAlertKind::Loss), None)
        }
        (Some(ActiveAlertKind::Loss), Condition::Fine { loss_pct }) => {
            // Anti-flap hysteresis: clear only when loss drops below half the alert threshold.
            if *loss_pct < threshold_pct / 2.0 {
                (
                    None,
                    Some((
                        "loss",
                        false,
                        format!("{host} 丢包已回落至 {loss_pct:.1}%，链路恢复"),
                    )),
                )
            } else {
                (Some(ActiveAlertKind::Loss), None)
            }
        }
        (None, Condition::Fine { .. }) => (None, None),
    }
}
