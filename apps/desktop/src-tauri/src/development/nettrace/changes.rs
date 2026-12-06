//! ECMP-immune route change detection across consecutive probe rounds.

use super::stats::not_sent;
use super::types::{RouteChange, RouteChangeKind, RoundRecord};
use std::collections::HashSet;
use std::net::IpAddr;

/// Answers kept on each side of a candidate change: large enough that ECMP load-balancing
/// between 2-4 parallel routers never registers as a route change.
const SPAN: usize = 8;
/// Merge rapid changes of the same kind within 60 seconds.
const SAME_CHANGE_MS: i64 = 60_000;

pub fn detect_route_changes(rounds: &[RoundRecord]) -> Vec<RouteChange> {
    let valid: Vec<&RoundRecord> = rounds.iter().filter(|r| !not_sent(r)).collect();
    if valid.len() < 2 {
        return Vec::new();
    }

    let mut out: Vec<RouteChange> = Vec::new();

    // 1. Target resolved IP address changes.
    for w in valid.windows(2) {
        if w[0].dst != w[1].dst {
            push_dedup(
                &mut out,
                RouteChange {
                    ts_ms: w[1].ts_ms,
                    kind: RouteChangeKind::Address,
                    ttl: None,
                    before: Some(w[0].dst.to_string()),
                    after: Some(w[1].dst.to_string()),
                    before_len: None,
                    after_len: None,
                },
            );
        }
    }

    // 2. Path length changes (reached rounds only, SPAN disjoint sets on each side).
    let reached: Vec<(i64, u8)> = valid
        .iter()
        .filter(|r| r.reached && r.path_len > 0)
        .map(|r| (r.ts_ms, r.path_len))
        .collect();
    for i in 1..reached.len() {
        if reached[i - 1].1 == reached[i].1 {
            continue;
        }
        let left_start = i.saturating_sub(SPAN);
        let right_end = (i + SPAN).min(reached.len());
        let left: HashSet<u8> = reached[left_start..i].iter().map(|&(_, l)| l).collect();
        let right: HashSet<u8> = reached[i..right_end].iter().map(|&(_, l)| l).collect();
        if left.is_disjoint(&right) {
            push_dedup(
                &mut out,
                RouteChange {
                    ts_ms: reached[i].0,
                    kind: RouteChangeKind::Length,
                    ttl: None,
                    before: None,
                    after: None,
                    before_len: Some(reached[i - 1].1),
                    after_len: Some(reached[i].1),
                },
            );
        }
    }

    // 3. Per-TTL router responder changes (disjoint SPAN windows ignore ECMP).
    let max_ttl = valid.iter().map(|r| r.path_len).max().unwrap_or(0);
    for ttl in 1..=max_ttl {
        let answers: Vec<(i64, IpAddr)> = valid
            .iter()
            .filter_map(|r| {
                let h = r.hop(ttl)?;
                let addr = h.addr.filter(|_| h.kind.answered())?;
                Some((r.ts_ms, addr))
            })
            .collect();
        for i in 1..answers.len() {
            if answers[i - 1].1 == answers[i].1 {
                continue;
            }
            let left_start = i.saturating_sub(SPAN);
            let right_end = (i + SPAN).min(answers.len());
            let left: HashSet<IpAddr> = answers[left_start..i].iter().map(|&(_, a)| a).collect();
            let right: HashSet<IpAddr> = answers[i..right_end].iter().map(|&(_, a)| a).collect();
            if left.is_disjoint(&right) {
                push_dedup(
                    &mut out,
                    RouteChange {
                        ts_ms: answers[i].0,
                        kind: RouteChangeKind::Router,
                        ttl: Some(ttl),
                        before: Some(answers[i - 1].1.to_string()),
                        after: Some(answers[i].1.to_string()),
                        before_len: None,
                        after_len: None,
                    },
                );
            }
        }
    }

    out.sort_by_key(|c| c.ts_ms);
    out
}

fn push_dedup(out: &mut Vec<RouteChange>, cand: RouteChange) {
    if let Some(prev) = out
        .iter()
        .rev()
        .find(|p| p.kind == cand.kind && p.ttl == cand.ttl)
    {
        if (cand.ts_ms - prev.ts_ms).abs() < SAME_CHANGE_MS {
            return;
        }
    }
    out.push(cand);
}
