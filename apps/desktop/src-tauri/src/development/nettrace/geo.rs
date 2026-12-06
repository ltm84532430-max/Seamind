//! Special IP classification, speed-of-light fibre/vacuum physics verification,
//! deterministic 44-city simulated Geo/ASN model, and trace enrichment.

use super::sim::model_rtts;
use super::types::{
    GeoLevel, HomeLocation, HopGeo, LatLon, PhysicsVerdict, SpecialIpKind,
};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

pub const EARTH_RADIUS_KM: f64 = 6371.0;
pub const LIGHT_KM_PER_S: f64 = 299_792.458;
pub const FIBER_INDEX: f64 = 1.5;
pub const TOLERANCE_MS: f64 = 1.0;

#[derive(Debug, Clone)]
pub struct GeoLookupRecord {
    pub city: Option<String>,
    pub region: Option<String>,
    pub cc: Option<String>,
    pub country: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub asn: Option<u32>,
    pub as_org: Option<String>,
}

impl GeoLookupRecord {
    pub fn point(&self) -> Option<LatLon> {
        let p = LatLon::new(self.lat?, self.lon?);
        p.is_valid().then_some(p)
    }

    pub fn level(&self) -> GeoLevel {
        if self.city.is_some() && self.point().is_some() {
            GeoLevel::City
        } else if self.cc.is_some() {
            GeoLevel::Country
        } else {
            GeoLevel::None
        }
    }
}

/// Classify special-purpose IPv4 / IPv6 addresses (RFC 1918, RFC 6598 CGNAT, RFC 5737, etc.).
pub fn classify_special(ip: IpAddr) -> Option<SpecialIpKind> {
    match ip {
        IpAddr::V4(v4) => classify_v4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return classify_v4(v4);
            }
            classify_v6(v6)
        }
    }
}

fn classify_v4(ip: Ipv4Addr) -> Option<SpecialIpKind> {
    let [a, b, c, _] = ip.octets();
    if a == 10 || (a == 172 && (16..=31).contains(&b)) || (a == 192 && b == 168) {
        Some(SpecialIpKind::Private)
    } else if a == 100 && (64..=127).contains(&b) {
        Some(SpecialIpKind::Cgnat)
    } else if a == 127 {
        Some(SpecialIpKind::Loopback)
    } else if a == 169 && b == 254 {
        Some(SpecialIpKind::LinkLocal)
    } else if (a == 192 && b == 0 && c == 2)
        || (a == 198 && b == 51 && c == 100)
        || (a == 203 && b == 0 && c == 113)
    {
        Some(SpecialIpKind::Documentation)
    } else if a == 198 && (b == 18 || b == 19) {
        Some(SpecialIpKind::Benchmarking)
    } else if (224..=239).contains(&a) {
        Some(SpecialIpKind::Multicast)
    } else if a == 0 || a >= 240 || (a == 192 && b == 0 && c == 0) || (a == 192 && b == 88 && c == 99)
    {
        Some(SpecialIpKind::Reserved)
    } else {
        None
    }
}

fn classify_v6(ip: Ipv6Addr) -> Option<SpecialIpKind> {
    let s = ip.segments();
    if ip.is_loopback() {
        Some(SpecialIpKind::Loopback)
    } else if (s[0] & 0xfe00) == 0xfc00 {
        Some(SpecialIpKind::Private)
    } else if (s[0] & 0xffc0) == 0xfe80 {
        Some(SpecialIpKind::LinkLocal)
    } else if (s[0] & 0xff00) == 0xff00 {
        Some(SpecialIpKind::Multicast)
    } else if (s[0] == 0x2001 && s[1] == 0x0db8) || (s[0] == 0x3fff && (s[1] & 0xf000) == 0) {
        Some(SpecialIpKind::Documentation)
    } else if s[0] == 0x2001 && s[1] == 0x0002 && s[2] == 0 {
        Some(SpecialIpKind::Benchmarking)
    } else if (s[0] & 0xe000) != 0x2000 {
        Some(SpecialIpKind::Reserved)
    } else {
        None
    }
}

/// Great-circle Haversine distance in km.
pub fn distance_km(a: LatLon, b: LatLon) -> f64 {
    let (lat1, lon1) = (a.lat.to_radians(), a.lon.to_radians());
    let (lat2, lon2) = (b.lat.to_radians(), b.lon.to_radians());
    let dlat = lat2 - lat1;
    let dlon = lon2 - lon1;
    let h = (dlat / 2.0).sin().powi(2) + lat1.cos() * lat2.cos() * (dlon / 2.0).sin().powi(2);
    2.0 * EARTH_RADIUS_KM * h.sqrt().clamp(0.0, 1.0).asin()
}

/// Shortest possible round-trip time in vacuum (ms).
pub fn vacuum_min_ms(dist_km: f64) -> f64 {
    2000.0 * dist_km.max(0.0) / LIGHT_KM_PER_S
}

/// Shortest realistic round-trip time in glass optical fibre (n ≈ 1.5, ms).
pub fn fiber_min_ms(dist_km: f64) -> f64 {
    vacuum_min_ms(dist_km) * FIBER_INDEX
}

/// Maximum one-way km light in fibre can travel given round-trip time `rtt_ms`.
pub fn fiber_reach_km(rtt_ms: f64) -> f64 {
    rtt_ms.max(0.0) * LIGHT_KM_PER_S / (2000.0 * FIBER_INDEX)
}

/// Speed-of-light physical plausibility verdict.
pub fn physics_verdict(dist_km: f64, rtt_ms: f64) -> PhysicsVerdict {
    if rtt_ms + TOLERANCE_MS < vacuum_min_ms(dist_km) {
        PhysicsVerdict::Impossible
    } else if rtt_ms + TOLERANCE_MS < fiber_min_ms(dist_km) {
        PhysicsVerdict::Doubtful
    } else {
        PhysicsVerdict::Ok
    }
}

/// Spherical linear interpolation along the great circle between `a` and `b`.
pub fn slerp(a: LatLon, b: LatLon, t: f64) -> LatLon {
    let to_vec = |p: LatLon| {
        let (la, lo) = (p.lat.to_radians(), p.lon.to_radians());
        [la.cos() * lo.cos(), la.cos() * lo.sin(), la.sin()]
    };
    let u = to_vec(a);
    let v = to_vec(b);
    let dot = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]).clamp(-1.0, 1.0);
    let omega = dot.acos();
    if omega < 1e-6 {
        return a;
    }
    let s = omega.sin();
    let wa = ((1.0 - t) * omega).sin() / s;
    let wb = (t * omega).sin() / s;
    let x = wa * u[0] + wb * v[0];
    let y = wa * u[1] + wb * v[1];
    let z = wa * u[2] + wb * v[2];
    LatLon::new(z.clamp(-1.0, 1.0).asin().to_degrees(), y.atan2(x).to_degrees())
}

pub struct HopGeoIn {
    pub ttl: u8,
    pub addr: Option<IpAddr>,
    pub rtt_min_ms: Option<f64>,
    pub dest: bool,
}

/// Enrich every hop of a trace with geographic location, ASN, Home anchor, and speed-of-light check.
pub fn enrich_trace<F>(
    target: IpAddr,
    hops: &[HopGeoIn],
    manual_home: Option<LatLon>,
    simulated: bool,
    lookup: F,
) -> (Option<HomeLocation>, Vec<Option<HopGeo>>)
where
    F: Fn(IpAddr, u8, IpAddr) -> Option<GeoLookupRecord>,
{
    let mut found: Vec<Option<(HopGeo, Option<LatLon>)>> = hops
        .iter()
        .map(|h| {
            h.addr.map(|addr| {
                let sp = classify_special(addr);
                if let Some(s) = sp {
                    if s.is_own() {
                        return (
                            HopGeo {
                                level: GeoLevel::Own,
                                special: Some(s),
                                ..HopGeo::default()
                            },
                            None,
                        );
                    }
                    if !simulated {
                        return (
                            HopGeo {
                                level: GeoLevel::None,
                                special: Some(s),
                                ..HopGeo::default()
                            },
                            None,
                        );
                    }
                }
                let Some(rec) = lookup(target, h.ttl, addr) else {
                    return (HopGeo::default(), None);
                };
                let level = rec.level();
                let pt = rec.point();
                (
                    HopGeo {
                        level,
                        special: None,
                        city: rec.city,
                        region: rec.region,
                        cc: rec.cc,
                        country: rec.country,
                        lat: pt.map(|p| round_n(p.lat, 2)),
                        lon: pt.map(|p| round_n(p.lon, 2)),
                        asn: rec.asn,
                        as_org: rec.as_org,
                        ..HopGeo::default()
                    },
                    pt,
                )
            })
        })
        .collect();

    let manual = manual_home.filter(|p| p.is_valid());
    let auto_idx = if manual.is_some() {
        None
    } else {
        hops.iter()
            .zip(&found)
            .enumerate()
            .filter(|(_, (h, f))| {
                !h.dest
                    && h.addr != Some(target)
                    && f.as_ref()
                        .is_some_and(|(g, pt)| g.level == GeoLevel::City && pt.is_some())
            })
            .min_by_key(|(i, (h, _))| (h.ttl, *i))
            .map(|(i, _)| i)
    };

    let home_pt = manual.or_else(|| auto_idx.and_then(|i| found[i].as_ref()?.1));
    let Some(at) = home_pt else {
        return (None, found.into_iter().map(|f| f.map(|(g, _)| g)).collect());
    };

    let named = auto_idx.and_then(|i| found[i].as_ref()).map(|(g, _)| g);
    let home = HomeLocation {
        lat: round_n(at.lat, 2),
        lon: round_n(at.lon, 2),
        city: named.and_then(|g| g.city.clone()),
        cc: named.and_then(|g| g.cc.clone()),
        country: named.and_then(|g| g.country.clone()),
        manual: manual.is_some(),
        ttl: auto_idx.map(|i| hops[i].ttl),
    };

    for (i, (hop, entry)) in hops.iter().zip(found.iter_mut()).enumerate() {
        let Some((g, Some(pt))) = entry else { continue };
        if g.level != GeoLevel::City {
            continue;
        }
        let rtt = hop.rtt_min_ms.filter(|r| r.is_finite() && *r >= 0.0);
        if auto_idx == Some(i) {
            apply_physics(g, 0.0, rtt);
            g.verdict = Some(PhysicsVerdict::Ok);
        } else if rtt.is_some() {
            apply_physics(g, distance_km(at, *pt), rtt);
        }
    }

    (
        Some(home),
        found.into_iter().map(|f| f.map(|(g, _)| g)).collect(),
    )
}

fn apply_physics(g: &mut HopGeo, dist: f64, rtt_ms: Option<f64>) {
    let fiber = fiber_min_ms(dist);
    g.dist_km = Some(round_n(dist, 1));
    g.fiber_ms = Some(round_n(fiber, 2));
    g.vacuum_ms = Some(round_n(vacuum_min_ms(dist), 2));
    if let Some(rtt) = rtt_ms {
        let v = physics_verdict(dist, rtt);
        g.rtt_ms = Some(round_n(rtt, 2));
        g.extra_ms = (v == PhysicsVerdict::Ok).then(|| round_n((rtt - fiber).max(0.0), 2));
        g.verdict = Some(v);
    }
}

fn round_n(v: f64, digits: i32) -> f64 {
    let m = 10f64.powi(digits);
    (v * m).round() / m
}

// ---------------------------------------------------------------------------
// Deterministic 44-city FakeGeo for Simulation Mode (faithful to Whilo-Trace)
// ---------------------------------------------------------------------------

struct City {
    name: &'static str,
    region: &'static str,
    cc: &'static str,
    country: &'static str,
    lat: f64,
    lon: f64,
}

const HOME_CITY: City = City {
    name: "Shanghai",
    region: "Shanghai",
    cc: "CN",
    country: "China",
    lat: 31.2304,
    lon: 121.4737,
};

const SAN_FRANCISCO: City = City {
    name: "San Francisco",
    region: "California",
    cc: "US",
    country: "United States",
    lat: 37.7749,
    lon: -122.4194,
};

const MOUNTAIN_VIEW: City = City {
    name: "Mountain View",
    region: "California",
    cc: "US",
    country: "United States",
    lat: 37.3861,
    lon: -122.0839,
};

static SIM_CITIES: &[City] = &[
    HOME_CITY,
    City { name: "Hangzhou", region: "Zhejiang", cc: "CN", country: "China", lat: 30.2741, lon: 120.1551 },
    City { name: "Nanjing", region: "Jiangsu", cc: "CN", country: "China", lat: 32.0603, lon: 118.7969 },
    City { name: "Beijing", region: "Beijing", cc: "CN", country: "China", lat: 39.9042, lon: 116.4074 },
    City { name: "Guangzhou", region: "Guangdong", cc: "CN", country: "China", lat: 23.1291, lon: 113.2644 },
    City { name: "Shenzhen", region: "Guangdong", cc: "CN", country: "China", lat: 22.5431, lon: 114.0579 },
    City { name: "Hong Kong", region: "Hong Kong", cc: "HK", country: "Hong Kong", lat: 22.3193, lon: 114.1694 },
    City { name: "Taipei", region: "Taiwan", cc: "TW", country: "Taiwan", lat: 25.0330, lon: 121.5654 },
    City { name: "Seoul", region: "Seoul", cc: "KR", country: "South Korea", lat: 37.5665, lon: 126.9780 },
    City { name: "Osaka", region: "Osaka", cc: "JP", country: "Japan", lat: 34.6937, lon: 135.5023 },
    City { name: "Tokyo", region: "Tokyo", cc: "JP", country: "Japan", lat: 35.6762, lon: 139.6503 },
    City { name: "Singapore", region: "Singapore", cc: "SG", country: "Singapore", lat: 1.3521, lon: 103.8198 },
    City { name: "Bangkok", region: "Bangkok", cc: "TH", country: "Thailand", lat: 13.7563, lon: 100.5018 },
    City { name: "Kuala Lumpur", region: "Kuala Lumpur", cc: "MY", country: "Malaysia", lat: 3.1390, lon: 101.6869 },
    City { name: "Mumbai", region: "Maharashtra", cc: "IN", country: "India", lat: 19.0760, lon: 72.8777 },
    City { name: "Delhi", region: "Delhi", cc: "IN", country: "India", lat: 28.6139, lon: 77.2090 },
    City { name: "Dubai", region: "Dubai", cc: "AE", country: "United Arab Emirates", lat: 25.2048, lon: 55.2708 },
    City { name: "Almaty", region: "Almaty", cc: "KZ", country: "Kazakhstan", lat: 43.2220, lon: 76.8512 },
    City { name: "Moscow", region: "Moscow", cc: "RU", country: "Russia", lat: 55.7558, lon: 37.6173 },
    City { name: "Istanbul", region: "Istanbul", cc: "TR", country: "Türkiye", lat: 41.0082, lon: 28.9784 },
    City { name: "Helsinki", region: "Uusimaa", cc: "FI", country: "Finland", lat: 60.1699, lon: 24.9384 },
    City { name: "Stockholm", region: "Stockholm", cc: "SE", country: "Sweden", lat: 59.3293, lon: 18.0686 },
    City { name: "Warsaw", region: "Mazovia", cc: "PL", country: "Poland", lat: 52.2297, lon: 21.0122 },
    City { name: "Vienna", region: "Vienna", cc: "AT", country: "Austria", lat: 48.2082, lon: 16.3738 },
    City { name: "Berlin", region: "Berlin", cc: "DE", country: "Germany", lat: 52.5200, lon: 13.4050 },
    City { name: "Frankfurt am Main", region: "Hesse", cc: "DE", country: "Germany", lat: 50.1109, lon: 8.6821 },
    City { name: "Amsterdam", region: "North Holland", cc: "NL", country: "Netherlands", lat: 52.3676, lon: 4.9041 },
    City { name: "Paris", region: "Île-de-France", cc: "FR", country: "France", lat: 48.8566, lon: 2.3522 },
    City { name: "London", region: "England", cc: "GB", country: "United Kingdom", lat: 51.5072, lon: -0.1276 },
    City { name: "Madrid", region: "Madrid", cc: "ES", country: "Spain", lat: 40.4168, lon: -3.7038 },
    City { name: "Sydney", region: "New South Wales", cc: "AU", country: "Australia", lat: -33.8688, lon: 151.2093 },
    City { name: "Seattle", region: "Washington", cc: "US", country: "United States", lat: 47.6062, lon: -122.3321 },
    SAN_FRANCISCO,
    MOUNTAIN_VIEW,
    City { name: "Los Angeles", region: "California", cc: "US", country: "United States", lat: 34.0522, lon: -118.2437 },
    City { name: "Dallas", region: "Texas", cc: "US", country: "United States", lat: 32.7767, lon: -96.7970 },
    City { name: "Chicago", region: "Illinois", cc: "US", country: "United States", lat: 41.8781, lon: -87.6298 },
    City { name: "New York", region: "New York", cc: "US", country: "United States", lat: 40.7128, lon: -74.0060 },
    City { name: "Ashburn", region: "Virginia", cc: "US", country: "United States", lat: 39.0438, lon: -77.4874 },
    City { name: "São Paulo", region: "São Paulo", cc: "BR", country: "Brazil", lat: -23.5505, lon: -46.6333 },
];

static TRANSIT_ORGS: [&str; 6] = [
    "ChinaTelecom Backbone",
    "NTT Global IP Network",
    "PCCW Global Transit",
    "Arelion (AS1299)",
    "Hurricane Electric",
    "Cogent Communications",
];

fn hash_pair(target: IpAddr, ttl: u8) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    if let IpAddr::V4(v4) = target {
        for b in v4.octets() {
            h = (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3);
        }
    }
    h = (h ^ u64::from(ttl)).wrapping_mul(0x0000_0100_0000_01b3);
    h ^ (h >> 33)
}

/// Deterministic simulated Geo/ASN lookup; intentionally maps `1.1.1.1`/`8.8.8.8` to US HQ
/// so the speed-of-light physics engine demonstrates Anycast detection ("Impossible").
pub fn fake_locate(target: IpAddr, ttl: u8, addr: IpAddr) -> Option<GeoLookupRecord> {
    if let IpAddr::V4(v4) = addr {
        match v4.octets() {
            [8, 8, 8, 8] | [8, 8, 4, 4] => {
                return Some(city_rec(&MOUNTAIN_VIEW, 15169, "Google LLC"));
            }
            [1, 1, 1, 1] | [1, 0, 0, 1] => {
                return Some(city_rec(&SAN_FRANCISCO, 13335, "Cloudflare, Inc."));
            }
            _ => {}
        }
    }
    let rtts = model_rtts(target);
    if rtts.is_empty() || ttl == 0 || usize::from(ttl) > rtts.len() {
        return None;
    }
    if ttl <= 4 {
        return Some(city_rec(&HOME_CITY, 64500, "Local Fiber ISP"));
    }

    let home_ll = LatLon::new(HOME_CITY.lat, HOME_CITY.lon);
    let dest_rtt = *rtts.last().unwrap_or(&30.0);
    let max_dest_km = 0.85 * fiber_reach_km(dest_rtt);
    let mut reachable: Vec<&City> = SIM_CITIES
        .iter()
        .filter(|c| distance_km(home_ll, LatLon::new(c.lat, c.lon)) <= max_dest_km)
        .collect();
    if reachable.is_empty() {
        reachable.push(&HOME_CITY);
    }
    reachable.sort_by(|a, b| {
        let da = distance_km(home_ll, LatLon::new(a.lat, a.lon));
        let db = distance_km(home_ll, LatLon::new(b.lat, b.lon));
        da.total_cmp(&db)
    });
    let far_half = &reachable[reachable.len() / 2..];
    let dest_city = far_half[(hash_pair(target, 0) as usize) % far_half.len()];

    if usize::from(ttl) == rtts.len() {
        return Some(city_rec(dest_city, 64511, "Demo Target Network"));
    }

    let h = hash_pair(target, ttl);
    let roll = h % 63;
    if roll < 6 {
        return None;
    }
    let hop_rtt = rtts[usize::from(ttl - 1)];
    let share = (hop_rtt / dest_rtt.max(0.1)).clamp(0.05, 0.95);
    let target_pt = slerp(home_ll, LatLon::new(dest_city.lat, dest_city.lon), share);
    let max_hop_km = 0.85 * fiber_reach_km(hop_rtt);
    let chosen = SIM_CITIES
        .iter()
        .filter(|c| distance_km(home_ll, LatLon::new(c.lat, c.lon)) <= max_hop_km)
        .min_by(|a, b| {
            let da = distance_km(target_pt, LatLon::new(a.lat, a.lon));
            let db = distance_km(target_pt, LatLon::new(b.lat, b.lon));
            da.total_cmp(&db)
        })
        .unwrap_or(&HOME_CITY);

    let asn = 64501 + (h % 6) as u32;
    let org = TRANSIT_ORGS[(h as usize) % TRANSIT_ORGS.len()];
    if roll < 14 {
        // Country-only record to exercise country ring rendering.
        Some(GeoLookupRecord {
            city: None,
            region: None,
            cc: Some(chosen.cc.to_string()),
            country: Some(chosen.country.to_string()),
            lat: Some(chosen.lat),
            lon: Some(chosen.lon),
            asn: Some(asn),
            as_org: Some(org.to_string()),
        })
    } else {
        Some(city_rec(chosen, asn, org))
    }
}

fn city_rec(c: &City, asn: u32, org: &str) -> GeoLookupRecord {
    GeoLookupRecord {
        city: Some(c.name.to_string()),
        region: Some(c.region.to_string()),
        cc: Some(c.cc.to_string()),
        country: Some(c.country.to_string()),
        lat: Some(c.lat),
        lon: Some(c.lon),
        asn: Some(asn),
        as_org: Some(org.to_string()),
    }
}

/// Built-in well-known public DNS / CDN fallback table (zero network needed even in Real mode)
/// supplemented by SQLite-cached opt-in public lookup records.
pub fn builtin_public_geo(ip: IpAddr) -> Option<GeoLookupRecord> {
    let IpAddr::V4(v4) = ip else { return None };
    match v4.octets() {
        [1, 1, 1, 1] | [1, 0, 0, 1] => Some(city_rec(&SAN_FRANCISCO, 13335, "Cloudflare, Inc.")),
        [8, 8, 8, 8] | [8, 8, 4, 4] => Some(city_rec(&MOUNTAIN_VIEW, 15169, "Google LLC")),
        [9, 9, 9, 9] => Some(city_rec(
            &City { name: "Berkeley", region: "California", cc: "US", country: "United States", lat: 37.8715, lon: -122.2730 },
            19281,
            "Quad9",
        )),
        [223, 5, 5, 5] | [223, 6, 6, 6] => Some(city_rec(
            &City { name: "Hangzhou", region: "Zhejiang", cc: "CN", country: "China", lat: 30.2741, lon: 120.1551 },
            37963,
            "Alibaba Cloud DNS",
        )),
        [119, 29, 29, 29] => Some(city_rec(
            &City { name: "Shenzhen", region: "Guangdong", cc: "CN", country: "China", lat: 22.5431, lon: 114.0579 },
            45090,
            "Tencent DNSPod",
        )),
        [114, 114, 114, 114] | [114, 114, 115, 115] => Some(city_rec(
            &City { name: "Nanjing", region: "Jiangsu", cc: "CN", country: "China", lat: 32.0603, lon: 118.7969 },
            4134,
            "114DNS / ChinaNet",
        )),
        _ => None,
    }
}

/// Optional online lookup for a strictly-public IP via ip-api.com (only invoked when the user
/// explicitly opts in via Settings -> publicGeoLookup). Private/CGNAT/special IPs are NEVER sent.
pub async fn fetch_public_ip_geo(ip: IpAddr) -> Option<GeoLookupRecord> {
    if classify_special(ip).is_some() {
        return None;
    }
    let url = format!(
        "http://ip-api.com/json/{ip}?fields=status,country,countryCode,regionName,city,lat,lon,as"
    );
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(3))
        .build()
        .ok()?;
    let val: serde_json::Value = client.get(&url).send().await.ok()?.json().await.ok()?;
    if val.get("status").and_then(|s| s.as_str()) != Some("success") {
        return None;
    }
    let as_raw = val.get("as").and_then(|s| s.as_str()).unwrap_or("");
    let (asn, as_org) = parse_as_field(as_raw);
    Some(GeoLookupRecord {
        city: val.get("city").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
        region: val.get("regionName").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
        cc: val.get("countryCode").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
        country: val.get("country").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
        lat: val.get("lat").and_then(|v| v.as_f64()),
        lon: val.get("lon").and_then(|v| v.as_f64()),
        asn,
        as_org,
    })
}

fn parse_as_field(raw: &str) -> (Option<u32>, Option<String>) {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("AS") {
        let mut parts = rest.splitn(2, ' ');
        let asn = parts.next().and_then(|s| s.parse::<u32>().ok());
        let org = parts
            .next()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);
        return (asn, org);
    }
    (None, (!trimmed.is_empty()).then(|| trimmed.to_string()))
}

pub fn lookup_with_cache(
    cache: &HashMap<IpAddr, GeoLookupRecord>,
    ip: IpAddr,
) -> Option<GeoLookupRecord> {
    if let Some(rec) = cache.get(&ip) {
        return Some(rec.clone());
    }
    builtin_public_geo(ip)
}
