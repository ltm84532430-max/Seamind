//! SQLite WAL persistence store for targets, rounds, hops, pinned rows, settings,
//! reverse DNS / Geo cache, retention pruning, and fast 24h/7d/30d history strips.

use super::geo::GeoLookupRecord;
use super::types::{
    HistoryStripCell, HopSample, NetTraceSettings, PinConfigRow, ProbeKind, ReplyKind, RoundRecord,
    TargetConfigRow,
};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashMap;
use std::net::IpAddr;
use std::path::{Path, PathBuf};

const RECENT_LIMIT: usize = 12;

pub struct NetTraceStore {
    path: PathBuf,
    conn: Connection,
}

impl NetTraceStore {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("创建网络追踪数据目录失败: {e}"))?;
        }
        let conn = Connection::open(path).map_err(|e| format!("打开网络追踪数据库失败: {e}"))?;
        conn.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(|e| e.to_string())?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA journal_size_limit = 67108864;

             CREATE TABLE IF NOT EXISTS targets (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 host TEXT NOT NULL UNIQUE,
                 interval_ms INTEGER NOT NULL DEFAULT 2500,
                 paused INTEGER NOT NULL DEFAULT 0,
                 created_ms INTEGER NOT NULL
             );

             CREATE TABLE IF NOT EXISTS rounds (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 target_id INTEGER NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
                 ts_ms INTEGER NOT NULL,
                 dst TEXT NOT NULL,
                 path_len INTEGER NOT NULL,
                 reached INTEGER NOT NULL,
                 probe TEXT NOT NULL DEFAULT 'icmp'
             );

             CREATE INDEX IF NOT EXISTS rounds_by_target_time
                 ON rounds(target_id, ts_ms);

             CREATE INDEX IF NOT EXISTS rounds_lost
                 ON rounds(target_id, ts_ms) WHERE reached = 0;

             CREATE TABLE IF NOT EXISTS hops (
                 round_id INTEGER NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
                 ttl INTEGER NOT NULL,
                 kind INTEGER NOT NULL,
                 addr TEXT,
                 rtt_us INTEGER,
                 PRIMARY KEY (round_id, ttl)
             ) WITHOUT ROWID;

             CREATE TABLE IF NOT EXISTS pinned_hops (
                 target_id INTEGER NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
                 ttl INTEGER NOT NULL,
                 PRIMARY KEY (target_id, ttl)
             );

             CREATE TABLE IF NOT EXISTS row_order (
                 row_key TEXT PRIMARY KEY,
                 pos INTEGER NOT NULL
             );

             CREATE TABLE IF NOT EXISTS recent_hosts (
                 host TEXT PRIMARY KEY COLLATE NOCASE,
                 used_ms INTEGER NOT NULL
             );

             CREATE TABLE IF NOT EXISTS settings (
                 key TEXT PRIMARY KEY,
                 value TEXT NOT NULL
             );

             CREATE TABLE IF NOT EXISTS rdns_cache (
                 ip TEXT PRIMARY KEY,
                 name TEXT,
                 updated_ms INTEGER NOT NULL
             );

             CREATE TABLE IF NOT EXISTS geo_cache (
                 ip TEXT PRIMARY KEY,
                 payload TEXT NOT NULL,
                 updated_ms INTEGER NOT NULL
             );",
        )
        .map_err(|e| format!("初始化网络追踪表结构失败: {e}"))?;

        Ok(Self {
            path: path.to_path_buf(),
            conn,
        })
    }

    pub fn db_bytes(&self) -> u64 {
        let mut total = std::fs::metadata(&self.path).map(|m| m.len()).unwrap_or(0);
        let wal = self.path.with_extension("db-wal");
        if let Ok(m) = std::fs::metadata(&wal) {
            total += m.len();
        }
        total
    }

    pub fn load_settings(&self) -> NetTraceSettings {
        let raw: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'nettrace_settings'",
                [],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten();
        raw.and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    pub fn save_settings(&self, settings: &NetTraceSettings) -> Result<(), String> {
        let json = serde_json::to_string(settings).map_err(|e| e.to_string())?;
        self.conn
            .execute(
                "INSERT INTO settings(key, value) VALUES('nettrace_settings', ?1)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![json],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_targets(&self) -> Result<Vec<TargetConfigRow>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, host, interval_ms, paused, created_ms FROM targets ORDER BY id ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(TargetConfigRow {
                    id: r.get(0)?,
                    host: r.get(1)?,
                    interval_ms: r.get::<_, i64>(2)?.max(500) as u64,
                    paused: r.get::<_, i64>(3)? != 0,
                    created_ms: r.get(4)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn add_target(&self, host: &str, interval_ms: u64, now_ms: i64) -> Result<TargetConfigRow, String> {
        let trimmed = host.trim();
        if trimmed.is_empty() {
            return Err("目标主机名或 IP 不能为空".to_string());
        }
        self.conn
            .execute(
                "INSERT INTO targets(host, interval_ms, paused, created_ms)
                 VALUES(?1, ?2, 0, ?3)
                 ON CONFLICT(host) DO UPDATE SET interval_ms = excluded.interval_ms, paused = 0",
                params![trimmed, interval_ms as i64, now_ms],
            )
            .map_err(|e| e.to_string())?;
        self.record_recent_host(trimmed, now_ms)?;
        self.conn
            .query_row(
                "SELECT id, host, interval_ms, paused, created_ms FROM targets WHERE host = ?1",
                params![trimmed],
                |r| {
                    Ok(TargetConfigRow {
                        id: r.get(0)?,
                        host: r.get(1)?,
                        interval_ms: r.get::<_, i64>(2)?.max(500) as u64,
                        paused: r.get::<_, i64>(3)? != 0,
                        created_ms: r.get(4)?,
                    })
                },
            )
            .map_err(|e| e.to_string())
    }

    pub fn remove_target(&self, target_id: i64) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM targets WHERE id = ?1", params![target_id])
            .map_err(|e| e.to_string())?;
        let key = format!("t{target_id}");
        let _ = self
            .conn
            .execute("DELETE FROM row_order WHERE row_key = ?1", params![key]);
        Ok(())
    }

    pub fn set_target_paused(&self, target_id: i64, paused: bool) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE targets SET paused = ?1 WHERE id = ?2",
                params![i64::from(paused), target_id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn set_target_interval(&self, target_id: i64, interval_ms: u64) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE targets SET interval_ms = ?1 WHERE id = ?2",
                params![interval_ms.clamp(500, 60_000) as i64, target_id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_pins(&self) -> Result<Vec<PinConfigRow>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT target_id, ttl FROM pinned_hops ORDER BY target_id ASC, ttl ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(PinConfigRow {
                    target_id: r.get(0)?,
                    ttl: r.get::<_, i64>(1)? as u8,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn toggle_pin(&self, target_id: i64, ttl: u8) -> Result<bool, String> {
        let exists: Option<i64> = self
            .conn
            .query_row(
                "SELECT 1 FROM pinned_hops WHERE target_id = ?1 AND ttl = ?2",
                params![target_id, i64::from(ttl)],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if exists.is_some() {
            self.conn
                .execute(
                    "DELETE FROM pinned_hops WHERE target_id = ?1 AND ttl = ?2",
                    params![target_id, i64::from(ttl)],
                )
                .map_err(|e| e.to_string())?;
            Ok(false)
        } else {
            self.conn
                .execute(
                    "INSERT INTO pinned_hops(target_id, ttl) VALUES(?1, ?2)",
                    params![target_id, i64::from(ttl)],
                )
                .map_err(|e| e.to_string())?;
            Ok(true)
        }
    }

    pub fn get_row_order(&self) -> HashMap<String, i64> {
        let mut out = HashMap::new();
        if let Ok(mut stmt) = self.conn.prepare("SELECT row_key, pos FROM row_order") {
            if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))) {
                for row in rows.flatten() {
                    out.insert(row.0, row.1);
                }
            }
        }
        out
    }

    pub fn save_row_order(&mut self, keys: &[String]) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM row_order", [])
            .map_err(|e| e.to_string())?;
        for (i, k) in keys.iter().enumerate() {
            tx.execute(
                "INSERT INTO row_order(row_key, pos) VALUES(?1, ?2)",
                params![k, i as i64],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn record_recent_host(&self, host: &str, now_ms: i64) -> Result<(), String> {
        self.conn
            .execute(
                "INSERT INTO recent_hosts(host, used_ms) VALUES(?1, ?2)
                 ON CONFLICT(host) DO UPDATE SET used_ms = excluded.used_ms",
                params![host, now_ms],
            )
            .map_err(|e| e.to_string())?;
        self.conn
            .execute(
                "DELETE FROM recent_hosts WHERE host NOT IN (
                    SELECT host FROM recent_hosts ORDER BY used_ms DESC LIMIT ?1
                 )",
                params![RECENT_LIMIT as i64],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_recent_hosts(&self) -> Vec<String> {
        let mut stmt = match self
            .conn
            .prepare("SELECT host FROM recent_hosts ORDER BY used_ms DESC LIMIT ?1")
        {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        stmt.query_map(params![RECENT_LIMIT as i64], |r| r.get::<_, String>(0))
            .ok()
            .map(|iter| iter.flatten().collect())
            .unwrap_or_default()
    }

    pub fn insert_round(&mut self, target_id: i64, r: &RoundRecord) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        insert_round_tx(&tx, target_id, r)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn insert_rounds_batch(&mut self, target_id: i64, rounds: &[RoundRecord]) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        for r in rounds {
            insert_round_tx(&tx, target_id, r)?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn query_rounds(
        &self,
        target_id: i64,
        from_ms: i64,
        to_ms: i64,
    ) -> Result<Vec<RoundRecord>, String> {
        let mut r_stmt = self
            .conn
            .prepare(
                "SELECT id, ts_ms, dst, path_len, reached, probe
                 FROM rounds
                 WHERE target_id = ?1 AND ts_ms >= ?2 AND ts_ms < ?3
                 ORDER BY ts_ms ASC",
            )
            .map_err(|e| e.to_string())?;

        let mut records: Vec<(i64, RoundRecord)> = r_stmt
            .query_map(params![target_id, from_ms, to_ms], |r| {
                let id: i64 = r.get(0)?;
                let ts_ms: i64 = r.get(1)?;
                let dst_s: String = r.get(2)?;
                let path_len: i64 = r.get(3)?;
                let reached: i64 = r.get(4)?;
                let probe_s: String = r.get(5)?;
                let dst: IpAddr = dst_s
                    .parse()
                    .unwrap_or(IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED));
                Ok((
                    id,
                    RoundRecord {
                        ts_ms,
                        probe: ProbeKind::parse(&probe_s),
                        dst,
                        path_len: path_len.clamp(0, 255) as u8,
                        reached: reached != 0,
                        hops: Vec::new(),
                    },
                ))
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;

        if records.is_empty() {
            return Ok(Vec::new());
        }

        let min_id = records.first().map(|x| x.0).unwrap_or(0);
        let max_id = records.last().map(|x| x.0).unwrap_or(0);
        let id_to_idx: HashMap<i64, usize> = records
            .iter()
            .enumerate()
            .map(|(i, (id, _))| (*id, i))
            .collect();

        let mut h_stmt = self
            .conn
            .prepare(
                "SELECT round_id, ttl, kind, addr, rtt_us
                 FROM hops
                 WHERE round_id >= ?1 AND round_id <= ?2
                 ORDER BY round_id ASC, ttl ASC",
            )
            .map_err(|e| e.to_string())?;

        let hop_rows = h_stmt
            .query_map(params![min_id, max_id], |r| {
                let round_id: i64 = r.get(0)?;
                let ttl: i64 = r.get(1)?;
                let kind_c: i64 = r.get(2)?;
                let addr_s: Option<String> = r.get(3)?;
                let rtt_us: Option<i64> = r.get(4)?;
                Ok((
                    round_id,
                    HopSample {
                        ttl: ttl.clamp(0, 255) as u8,
                        kind: ReplyKind::from_code(kind_c.clamp(0, 255) as u8),
                        addr: addr_s.and_then(|s| s.parse().ok()),
                        rtt_us: rtt_us.map(|u| u.max(0) as u32),
                    },
                ))
            })
            .map_err(|e| e.to_string())?;

        for item in hop_rows.flatten() {
            if let Some(&idx) = id_to_idx.get(&item.0) {
                records[idx].1.hops.push(item.1);
            }
        }

        Ok(records.into_iter().map(|(_, rec)| rec).collect())
    }

    /// Nearest known destination TTL within +/-24h for truncated-loss attribution.
    pub fn nearest_reached_path_len(&self, target_id: i64, center_ms: i64) -> Option<u8> {
        let day = 86_400_000i64;
        self.conn
            .query_row(
                "SELECT path_len FROM rounds
                 WHERE target_id = ?1 AND reached = 1 AND ts_ms >= ?2 AND ts_ms <= ?3
                 ORDER BY ABS(ts_ms - ?4) ASC LIMIT 1",
                params![target_id, center_ms - day, center_ms + day, center_ms],
                |r| r.get::<_, i64>(0),
            )
            .optional()
            .ok()
            .flatten()
            .map(|v| v.clamp(1, 255) as u8)
    }

    pub fn earliest_round_ms(&self, target_id: Option<i64>) -> Option<i64> {
        let sql = if target_id.is_some() {
            "SELECT MIN(ts_ms) FROM rounds WHERE target_id = ?1"
        } else {
            "SELECT MIN(ts_ms) FROM rounds"
        };
        let res = match target_id {
            Some(tid) => self.conn.query_row(sql, params![tid], |r| r.get::<_, Option<i64>>(0)),
            None => self.conn.query_row(sql, [], |r| r.get::<_, Option<i64>>(0)),
        };
        res.ok().flatten()
    }

    /// Fast SQL downsampled history strip (200 slots across 24h / 7d / 30d).
    pub fn query_history_strip(
        &self,
        target_id: Option<i64>,
        from_ms: i64,
        to_ms: i64,
        slots: usize,
    ) -> Result<Vec<HistoryStripCell>, String> {
        let n = slots.clamp(20, 400);
        let span = (to_ms - from_ms).max(n as i64);
        let step_ms = (span / n as i64).max(1);
        let mut cells: Vec<HistoryStripCell> = (0..n)
            .map(|i| HistoryStripCell {
                ts_ms: from_ms + (i as i64) * step_ms,
                rounds: 0,
                lost_rounds: 0,
                loss_pct: 0.0,
                avg_ms: None,
            })
            .collect();

        let sql = if target_id.is_some() {
            "SELECT ((r.ts_ms - ?1) / ?2) AS slot_idx,
                    COUNT(*) AS total,
                    SUM(CASE WHEN r.reached = 0 THEN 1 ELSE 0 END) AS lost,
                    AVG(CASE WHEN r.reached = 1 THEN h.rtt_us / 1000.0 END) AS avg_ms
             FROM rounds r
             LEFT JOIN hops h ON h.round_id = r.id AND h.ttl = r.path_len AND h.kind = 0
             WHERE r.target_id = ?4 AND r.ts_ms >= ?1 AND r.ts_ms < ?3
             GROUP BY slot_idx"
        } else {
            "SELECT ((r.ts_ms - ?1) / ?2) AS slot_idx,
                    COUNT(*) AS total,
                    SUM(CASE WHEN r.reached = 0 THEN 1 ELSE 0 END) AS lost,
                    AVG(CASE WHEN r.reached = 1 THEN h.rtt_us / 1000.0 END) AS avg_ms
             FROM rounds r
             LEFT JOIN hops h ON h.round_id = r.id AND h.ttl = r.path_len AND h.kind = 0
             WHERE r.ts_ms >= ?1 AND r.ts_ms < ?3
             GROUP BY slot_idx"
        };

        let mut stmt = self.conn.prepare(sql).map_err(|e| e.to_string())?;
        let mut handle_row = |idx: i64, total: i64, lost: i64, avg_ms: Option<f64>| {
            if idx >= 0 && (idx as usize) < cells.len() {
                let c = &mut cells[idx as usize];
                c.rounds = total.max(0) as u32;
                c.lost_rounds = lost.max(0) as u32;
                c.loss_pct = if c.rounds > 0 {
                    ((100.0 * f64::from(c.lost_rounds) / f64::from(c.rounds)) * 100.0).round() / 100.0
                } else {
                    0.0
                };
                c.avg_ms = avg_ms.map(|v| (v * 100.0).round() / 100.0);
            }
        };

        if let Some(tid) = target_id {
            let rows = stmt
                .query_map(params![from_ms, step_ms, to_ms, tid], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, Option<f64>>(3)?,
                    ))
                })
                .map_err(|e| e.to_string())?;
            for item in rows.flatten() {
                handle_row(item.0, item.1, item.2, item.3);
            }
        } else {
            let rows = stmt
                .query_map(params![from_ms, step_ms, to_ms], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, Option<f64>>(3)?,
                    ))
                })
                .map_err(|e| e.to_string())?;
            for item in rows.flatten() {
                handle_row(item.0, item.1, item.2, item.3);
            }
        }
        Ok(cells)
    }

    pub fn prune_older_than(&mut self, cutoff_ms: i64) -> Result<usize, String> {
        let deleted = self
            .conn
            .execute("DELETE FROM rounds WHERE ts_ms < ?1", params![cutoff_ms])
            .map_err(|e| e.to_string())?;
        Ok(deleted)
    }

    pub fn clear_history(&mut self) -> Result<(), String> {
        self.conn
            .execute_batch(
                "DELETE FROM hops;
                 DELETE FROM rounds;
                 VACUUM;
                 PRAGMA wal_checkpoint(TRUNCATE);",
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn load_rdns_cache(&self) -> HashMap<IpAddr, Option<String>> {
        let mut out = HashMap::new();
        if let Ok(mut stmt) = self.conn.prepare("SELECT ip, name FROM rdns_cache") {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
            }) {
                for (ip_s, name) in rows.flatten() {
                    if let Ok(ip) = ip_s.parse() {
                        out.insert(ip, name);
                    }
                }
            }
        }
        out
    }

    #[allow(dead_code)]
    pub fn save_rdns(&self, ip: IpAddr, name: Option<&str>, now_ms: i64) {
        let _ = self.conn.execute(
            "INSERT INTO rdns_cache(ip, name, updated_ms) VALUES(?1, ?2, ?3)
             ON CONFLICT(ip) DO UPDATE SET name = excluded.name, updated_ms = excluded.updated_ms",
            params![ip.to_string(), name, now_ms],
        );
    }

    pub fn load_geo_cache(&self) -> HashMap<IpAddr, GeoLookupRecord> {
        let mut out = HashMap::new();
        if let Ok(mut stmt) = self.conn.prepare("SELECT ip, payload FROM geo_cache") {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            }) {
                for (ip_s, payload) in rows.flatten() {
                    if let (Ok(ip), Ok(val)) = (ip_s.parse::<IpAddr>(), serde_json::from_str::<serde_json::Value>(&payload)) {
                        out.insert(
                            ip,
                            GeoLookupRecord {
                                city: val.get("city").and_then(|v| v.as_str()).map(String::from),
                                region: val.get("region").and_then(|v| v.as_str()).map(String::from),
                                cc: val.get("cc").and_then(|v| v.as_str()).map(String::from),
                                country: val.get("country").and_then(|v| v.as_str()).map(String::from),
                                lat: val.get("lat").and_then(|v| v.as_f64()),
                                lon: val.get("lon").and_then(|v| v.as_f64()),
                                asn: val.get("asn").and_then(|v| v.as_u64()).map(|n| n as u32),
                                as_org: val.get("asOrg").and_then(|v| v.as_str()).map(String::from),
                            },
                        );
                    }
                }
            }
        }
        out
    }

    pub fn save_geo(&self, ip: IpAddr, rec: &GeoLookupRecord, now_ms: i64) {
        let payload = serde_json::json!({
            "city": rec.city,
            "region": rec.region,
            "cc": rec.cc,
            "country": rec.country,
            "lat": rec.lat,
            "lon": rec.lon,
            "asn": rec.asn,
            "asOrg": rec.as_org,
        })
        .to_string();
        let _ = self.conn.execute(
            "INSERT INTO geo_cache(ip, payload, updated_ms) VALUES(?1, ?2, ?3)
             ON CONFLICT(ip) DO UPDATE SET payload = excluded.payload, updated_ms = excluded.updated_ms",
            params![ip.to_string(), payload, now_ms],
        );
    }
}

fn insert_round_tx(
    tx: &rusqlite::Transaction<'_>,
    target_id: i64,
    r: &RoundRecord,
) -> Result<(), String> {
    tx.execute(
        "INSERT INTO rounds(target_id, ts_ms, dst, path_len, reached, probe)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            target_id,
            r.ts_ms,
            r.dst.to_string(),
            i64::from(r.path_len),
            i64::from(r.reached),
            r.probe.as_str()
        ],
    )
    .map_err(|e| e.to_string())?;
    let round_id = tx.last_insert_rowid();
    let mut h_stmt = tx
        .prepare_cached(
            "INSERT OR REPLACE INTO hops(round_id, ttl, kind, addr, rtt_us)
             VALUES(?1, ?2, ?3, ?4, ?5)",
        )
        .map_err(|e| e.to_string())?;
    for h in &r.hops {
        h_stmt
            .execute(params![
                round_id,
                i64::from(h.ttl),
                i64::from(h.kind.code()),
                h.addr.map(|ip| ip.to_string()),
                h.rtt_us.map(i64::from),
            ])
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
