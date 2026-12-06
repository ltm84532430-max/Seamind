//! Hop-by-hop period comparison (e.g., Current window vs 24h ago or 7d ago).

use super::stats::{aggregate_hops, build_verdict, round2, LOSS_NOTABLE_PCT};
use super::types::{
    CompareHopRow, CompareSnapshot, CompareVerdict, HopStats, HopStatus, RoundRecord,
};
use std::collections::{BTreeSet, HashMap};

/// Real path loss at a hop: ignores router ICMP control-plane rate-limiting & silent hops.
fn path_loss(h: &HopStats) -> f64 {
    if h.dest || matches!(h.status, HopStatus::Lossy | HopStatus::NoReply) {
        h.loss_pct
    } else {
        0.0
    }
}

pub fn compare_windows<F>(
    target_id: i64,
    host: &str,
    from_a_ms: i64,
    to_a_ms: i64,
    rounds_a: &[RoundRecord],
    from_b_ms: i64,
    to_b_ms: i64,
    rounds_b: &[RoundRecord],
    resolve_name: F,
) -> CompareSnapshot
where
    F: Fn(&str) -> Option<String>,
{
    let hops_a = aggregate_hops(rounds_a, None);
    let hops_b = aggregate_hops(rounds_b, None);
    let v_a = build_verdict(rounds_a, &hops_a);
    let v_b = build_verdict(rounds_b, &hops_b);

    let map_a: HashMap<u8, &HopStats> = hops_a.iter().map(|h| (h.ttl, h)).collect();
    let map_b: HashMap<u8, &HopStats> = hops_b.iter().map(|h| (h.ttl, h)).collect();
    let all_ttls: BTreeSet<u8> = map_a.keys().chain(map_b.keys()).copied().collect();

    let mut rows = Vec::with_capacity(all_ttls.len());
    for ttl in all_ttls {
        let a = map_a.get(&ttl).copied();
        let b = map_b.get(&ttl).copied();

        let addr_a = a.and_then(|h| h.addr.map(|ip| ip.to_string()));
        let addr_b = b.and_then(|h| h.addr.map(|ip| ip.to_string()));
        let loss_a = a.map(path_loss);
        let loss_b = b.map(path_loss);
        let avg_a = a.and_then(|h| h.avg_ms);
        let avg_b = b.and_then(|h| h.avg_ms);

        let loss_delta = match (loss_a, loss_b) {
            (Some(la), Some(lb)) => Some(round2(lb - la)),
            _ => None,
        };
        let avg_delta = match (avg_a, avg_b) {
            (Some(aa), Some(ab)) => Some(round2(ab - aa)),
            _ => None,
        };

        let verdict = classify_diff(a, b, &addr_a, &addr_b, loss_a, loss_b, avg_a, avg_b);

        rows.push(CompareHopRow {
            ttl,
            before_name: addr_a.as_deref().and_then(&resolve_name),
            after_name: addr_b.as_deref().and_then(&resolve_name),
            before_addr: addr_a,
            after_addr: addr_b,
            before_loss_pct: loss_a,
            after_loss_pct: loss_b,
            before_avg_ms: avg_a,
            after_avg_ms: avg_b,
            loss_delta_pct: loss_delta,
            avg_delta_ms: avg_delta,
            verdict,
        });
    }

    CompareSnapshot {
        target_id,
        host: host.to_string(),
        from_a_ms,
        to_a_ms,
        from_b_ms,
        to_b_ms,
        rounds_a: v_a.rounds,
        rounds_b: v_b.rounds,
        dest_loss_a: v_a.dest_loss_pct,
        dest_loss_b: v_b.dest_loss_pct,
        dest_avg_a: v_a.dest_avg_ms,
        dest_avg_b: v_b.dest_avg_ms,
        rows,
    }
}

#[allow(clippy::too_many_arguments)]
fn classify_diff(
    a: Option<&HopStats>,
    b: Option<&HopStats>,
    addr_a: &Option<String>,
    addr_b: &Option<String>,
    loss_a: Option<f64>,
    loss_b: Option<f64>,
    avg_a: Option<f64>,
    avg_b: Option<f64>,
) -> CompareVerdict {
    let a_recv = a.map_or(0, |h| h.recv);
    let b_recv = b.map_or(0, |h| h.recv);

    if addr_a.is_none() && addr_b.is_some() && a_recv == 0 {
        return CompareVerdict::New;
    }
    if addr_a.is_some() && addr_b.is_none() && b_recv == 0 {
        return CompareVerdict::Gone;
    }
    if let (Some(ia), Some(ib)) = (addr_a, addr_b) {
        if ia != ib {
            return CompareVerdict::Rerouted;
        }
    }

    let worse_loss = matches!((loss_a, loss_b), (Some(la), Some(lb)) if lb - la >= LOSS_NOTABLE_PCT);
    let better_loss =
        matches!((loss_a, loss_b), (Some(la), Some(lb)) if la - lb >= LOSS_NOTABLE_PCT);

    let (worse_rtt, better_rtt) = match (avg_a, avg_b) {
        (Some(aa), Some(ab)) => {
            let margin = (0.20 * aa).max(10.0);
            (ab - aa >= margin, aa - ab >= margin)
        }
        _ => (false, false),
    };

    if worse_loss || (worse_rtt && !better_loss) {
        CompareVerdict::Worse
    } else if better_loss || better_rtt {
        CompareVerdict::Better
    } else {
        CompareVerdict::Same
    }
}
