use super::alerts::{assess, step_state, ActiveAlertKind, Condition};
use super::budget::ProbeBudget;
use super::changes::detect_route_changes;
use super::compare::compare_windows;
use super::geo::{
    classify_special, distance_km, enrich_trace, fake_locate, fiber_min_ms, physics_verdict,
    vacuum_min_ms, HopGeoIn,
};
use super::report::csv_field;
use super::sim::{scenario_of_name, Scenario, SimNet};
use super::stats::{aggregate_hops, assemble_round, build_buckets, build_verdict, not_sent};
use super::store::NetTraceStore;
use super::types::{
    CompareVerdict, GeoLevel, HopSample, HopStatus, LatLon, PhysicsVerdict, ProbeKind, ReplyKind,
    RoundRecord, RouteChangeKind, SpecialIpKind,
};
use std::net::{IpAddr, Ipv4Addr};

fn ip(a: u8, b: u8, c: u8, d: u8) -> IpAddr {
    IpAddr::V4(Ipv4Addr::new(a, b, c, d))
}

fn hop_ok(ttl: u8, addr: IpAddr, rtt_ms: f64, echo: bool) -> HopSample {
    HopSample {
        ttl,
        addr: Some(addr),
        rtt_us: Some((rtt_ms * 1000.0) as u32),
        kind: if echo {
            ReplyKind::Echo
        } else {
            ReplyKind::TimeExceeded
        },
    }
}

#[test]
fn classifies_silent_rate_limited_and_exact_loss_origin() {
    let dst = ip(1, 1, 1, 1);
    let mut rounds = Vec::new();
    for i in 0..40 {
        let drop_from_hop4 = i % 4 == 0; // 25% real loss starting at hop 4
        let limit_hop2 = i % 2 == 0; // 50% ICMP rate limiting at hop 2 only
        let samples = vec![
            hop_ok(1, ip(192, 168, 1, 1), 1.0, false),
            if limit_hop2 {
                HopSample::lost(2, ReplyKind::Timeout)
            } else {
                hop_ok(2, ip(100, 64, 0, 1), 4.0, false)
            },
            HopSample::lost(3, ReplyKind::Timeout), // silent firewall router
            if drop_from_hop4 {
                HopSample::lost(4, ReplyKind::Timeout)
            } else {
                hop_ok(4, ip(203, 0, 113, 4), 12.0, false)
            },
            if drop_from_hop4 {
                HopSample::lost(5, ReplyKind::Timeout)
            } else {
                hop_ok(5, dst, 18.0, true)
            },
        ];
        rounds.push(assemble_round(dst, 1_000_000 + i * 2500, samples));
    }

    let hops = aggregate_hops(&rounds, None);
    assert_eq!(hops.len(), 5);
    assert_eq!(hops[0].status, HopStatus::Ok);
    assert_eq!(hops[1].status, HopStatus::RateLimited);
    assert_eq!(hops[2].status, HopStatus::Silent);
    assert_eq!(hops[3].status, HopStatus::Lossy);
    assert!(hops[3].is_loss_origin, "hop 4 must be pinned as loss_origin");
    assert_eq!(hops[4].status, HopStatus::Lossy);
    assert!(hops[4].dest);
    assert!(!hops[4].is_loss_origin);

    let v = build_verdict(&rounds, &hops);
    assert_eq!(v.origin_ttl, Some(4));
    assert_eq!(v.silent_hops, vec![3]);
    assert_eq!(v.rate_limited_hops, vec![2]);
}

#[test]
fn ignores_local_offline_not_sent_rounds() {
    let dst = ip(8, 8, 8, 8);
    let r_offline = RoundRecord {
        ts_ms: 1000,
        probe: ProbeKind::Icmp,
        dst,
        path_len: 2,
        reached: false,
        hops: vec![
            HopSample::lost(1, ReplyKind::Error),
            HopSample::lost(2, ReplyKind::Error),
        ],
    };
    assert!(not_sent(&r_offline));
    let r_ok = assemble_round(
        dst,
        3500,
        vec![
            hop_ok(1, ip(192, 168, 1, 1), 1.0, false),
            hop_ok(2, dst, 15.0, true),
        ],
    );
    let rounds = vec![r_offline, r_ok];
    let hops = aggregate_hops(&rounds, None);
    let v = build_verdict(&rounds, &hops);
    assert_eq!(v.rounds, 1);
    assert_eq!(v.not_sent_rounds, 1);
    assert_eq!(v.dest_loss_pct, Some(0.0));
}

#[test]
fn ecmp_ignored_while_real_router_change_detected() {
    let dst = ip(1, 1, 1, 1);
    let mut ecmp_rounds = Vec::new();
    for i in 0..24 {
        let router = if i % 2 == 0 {
            ip(198, 51, 100, 1)
        } else {
            ip(198, 51, 100, 2)
        };
        ecmp_rounds.push(assemble_round(
            dst,
            1000 + i * 1000,
            vec![hop_ok(1, router, 5.0, false), hop_ok(2, dst, 12.0, true)],
        ));
    }
    assert!(
        detect_route_changes(&ecmp_rounds).is_empty(),
        "ECMP load balancing must not trigger false route changes"
    );

    let mut shift_rounds = Vec::new();
    for i in 0..24 {
        let router = if i < 12 {
            ip(198, 51, 100, 10)
        } else {
            ip(198, 51, 100, 20)
        };
        shift_rounds.push(assemble_round(
            dst,
            1000 + i * 2500,
            vec![hop_ok(1, router, 5.0, false), hop_ok(2, dst, 12.0, true)],
        ));
    }
    let changes = detect_route_changes(&shift_rounds);
    assert_eq!(changes.len(), 1);
    assert_eq!(changes[0].kind, RouteChangeKind::Router);
    assert_eq!(changes[0].ttl, Some(1));
}

#[test]
fn physics_verdict_and_special_ip_and_anycast_detection() {
    assert_eq!(
        classify_special(ip(192, 168, 1, 1)),
        Some(SpecialIpKind::Private)
    );
    assert_eq!(
        classify_special(ip(100, 64, 0, 1)),
        Some(SpecialIpKind::Cgnat)
    );
    assert_eq!(classify_special(ip(1, 1, 1, 1)), None);

    // Shanghai -> San Francisco (~9,890 km) cannot be reached in 20ms even in vacuum (~66ms).
    let sh = LatLon::new(31.23, 121.47);
    let sf = LatLon::new(37.77, -122.42);
    let d = distance_km(sh, sf);
    assert!(d > 9500.0 && d < 10300.0);
    assert!(vacuum_min_ms(d) > 60.0);
    assert!(fiber_min_ms(d) > 90.0);
    assert_eq!(physics_verdict(d, 15.0), PhysicsVerdict::Impossible);
    assert_eq!(physics_verdict(d, 75.0), PhysicsVerdict::Doubtful);
    assert_eq!(physics_verdict(d, 130.0), PhysicsVerdict::Ok);

    // Simulated 1.1.1.1 with low RTT must trigger Impossible/Anycast in enrich_trace.
    let target = ip(1, 1, 1, 1);
    let hops = vec![
        HopGeoIn { ttl: 1, addr: Some(ip(192, 168, 1, 1)), rtt_min_ms: Some(0.5), dest: false },
        HopGeoIn { ttl: 3, addr: Some(ip(203, 0, 113, 13)), rtt_min_ms: Some(4.0), dest: false },
        HopGeoIn { ttl: 8, addr: Some(target), rtt_min_ms: Some(14.0), dest: true },
    ];
    let (home, enriched) = enrich_trace(target, &hops, None, true, fake_locate);
    assert!(home.is_some());
    assert_eq!(enriched[0].as_ref().unwrap().level, GeoLevel::Own);
    assert_eq!(
        enriched[2].as_ref().unwrap().verdict,
        Some(PhysicsVerdict::Impossible)
    );
}

#[test]
fn alert_hysteresis_and_outage_rules() {
    let dst = ip(1, 1, 1, 1);
    // Outage: 4 consecutive lost rounds spanning 75s -> Down.
    let down_rounds: Vec<RoundRecord> = (0..4)
        .map(|i| {
            assemble_round(
                dst,
                100_000 + i * 25_000,
                vec![
                    hop_ok(1, ip(192, 168, 1, 1), 1.0, false),
                    HopSample::lost(2, ReplyKind::Timeout),
                ],
            )
        })
        .collect();
    let cond = assess(&down_rounds, 175_000, 10.0, true, 0);
    assert!(matches!(cond, Condition::Down { .. }));
    let (st, ev) = step_state(None, &cond, "1.1.1.1", 10.0);
    assert_eq!(st, Some(ActiveAlertKind::Down));
    assert!(ev.is_some());

    // Loss hysteresis: at 7% (<10% threshold, >= 5% half-threshold), active Loss alert stays active!
    let (st_hold, ev_hold) = step_state(
        Some(ActiveAlertKind::Loss),
        &Condition::Fine { loss_pct: 7.0 },
        "1.1.1.1",
        10.0,
    );
    assert_eq!(st_hold, Some(ActiveAlertKind::Loss));
    assert!(ev_hold.is_none());

    // Drops to 3% (< 5% half-threshold) -> clears!
    let (st_clear, ev_clear) = step_state(
        Some(ActiveAlertKind::Loss),
        &Condition::Fine { loss_pct: 3.0 },
        "1.1.1.1",
        10.0,
    );
    assert_eq!(st_clear, None);
    assert!(ev_clear.is_some());
}

#[test]
fn compare_windows_verdicts_and_csv_formula_defanging() {
    let dst = ip(1, 1, 1, 1);
    let a = vec![assemble_round(
        dst,
        1000,
        vec![
            hop_ok(1, ip(10, 0, 0, 1), 5.0, false),
            hop_ok(2, dst, 20.0, true),
        ],
    )];
    let b = vec![assemble_round(
        dst,
        86_401_000,
        vec![
            hop_ok(1, ip(10, 0, 0, 2), 5.0, false),
            hop_ok(2, dst, 65.0, true),
        ],
    )];
    let cmp = compare_windows(1, "1.1.1.1", 0, 5000, &a, 86_400_000, 86_405_000, &b, |_| None);
    assert_eq!(cmp.rows[0].verdict, CompareVerdict::Rerouted);
    assert_eq!(cmp.rows[1].verdict, CompareVerdict::Worse);

    // Spreadsheet formula injection defense.
    assert_eq!(csv_field("=SUM(A1:A2)"), "'=SUM(A1:A2)");
    assert_eq!(csv_field("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0");
    assert_eq!(csv_field("a,b"), "\"a,b\"");
}

#[test]
fn budget_sim_and_sqlite_store_roundtrip() {
    let b = ProbeBudget::new(50);
    let s = b.share();
    assert!(s.take(30), "debt-allowing take must never starve 30-TTL round");
    assert!(b.sent_per_s() > 0.0);

    assert_eq!(scenario_of_name("loss.example"), Scenario::Loss);
    assert_eq!(scenario_of_name("far-eu.example"), Scenario::Far);
    let sim = SimNet::with_seed(false, 42);
    let dst = sim.resolve("loss.example").unwrap();
    let hist = sim.generate_history(dst, 1_000_000, 60_000, 2500);
    assert!(!hist.is_empty());

    let buckets = build_buckets(&hist, 940_000, 1_000_000, 5000, None, None);
    assert_eq!(buckets.len(), 12);

    let tmp = std::env::temp_dir().join(format!(
        "seamind_nettrace_test_{}.db",
        std::process::id()
    ));
    let _ = std::fs::remove_file(&tmp);
    let mut store = NetTraceStore::open(&tmp).unwrap();
    let row = store.add_target("loss.example", 2500, 1_000_000).unwrap();
    store.insert_rounds_batch(row.id, &hist).unwrap();
    let loaded = store.query_rounds(row.id, 900_000, 1_000_001).unwrap();
    assert_eq!(loaded.len(), hist.len());

    let strip = store
        .query_history_strip(Some(row.id), 900_000, 1_000_001, 40)
        .unwrap();
    assert_eq!(strip.len(), 40);
    assert!(strip.iter().any(|c| c.rounds > 0));
    drop(store);
    let _ = std::fs::remove_file(&tmp);
}
