//! Persistent WAL SQLite connection pool keyed by canonical/normalized file path.
//!
//! Eliminates per-command `Connection::open()` + `PRAGMA journal_mode = WAL` +
//! repeated `CREATE TABLE IF NOT EXISTS` overhead across high-frequency Tauri
//! commands (`library`, `player`, `literature`, `whiteboard`, `browser`).

use rusqlite::Connection;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

struct PoolRegistry {
    entries: Mutex<HashMap<PathBuf, Arc<Mutex<Connection>>>>,
}

static POOL: OnceLock<PoolRegistry> = OnceLock::new();

fn registry() -> &'static PoolRegistry {
    POOL.get_or_init(|| PoolRegistry {
        entries: Mutex::new(HashMap::new()),
    })
}

fn normalize_pool_key(path: &Path) -> PathBuf {
    fs_canonical_or_raw(path)
}

fn fs_canonical_or_raw(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// Applies performance-tuned WAL + memory-mapped I/O PRAGMAs once when a
/// pooled connection is first established.
pub fn configure_fast_wal_pragmas(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA busy_timeout = 5000;
         PRAGMA temp_store = MEMORY;
         PRAGMA mmap_size = 268435456;
         PRAGMA cache_size = -32000;",
    )
    .map_err(|e| format!("SQLite PRAGMA 初始化失败：{e}"))
}

/// Runs `op` against a persistent pooled SQLite connection for `path`.
/// `init` runs once when the connection is first opened for that path.
pub fn with_pooled_connection<T, I, F>(path: &Path, init: I, op: F) -> Result<T, String>
where
    I: FnOnce(&Connection) -> Result<(), String>,
    F: FnOnce(&Connection) -> Result<T, String>,
{
    with_pooled_connection_mut(path, init, |conn| op(conn))
}

/// Runs `op` with mutable access (`&mut Connection`, e.g. for `conn.transaction()`)
/// against a persistent pooled SQLite connection for `path`.
pub fn with_pooled_connection_mut<T, I, F>(path: &Path, init: I, op: F) -> Result<T, String>
where
    I: FnOnce(&Connection) -> Result<(), String>,
    F: FnOnce(&mut Connection) -> Result<T, String>,
{
    let key = normalize_pool_key(path);

    let existing = {
        let map = registry()
            .entries
            .lock()
            .map_err(|_| "SQLite 连接池锁异常".to_string())?;
        map.get(&key).cloned()
    };

    let conn_arc = if let Some(arc) = existing {
        arc
    } else {
        let conn = Connection::open(path)
            .map_err(|e| format!("无法打开 SQLite 数据库 {}：{e}", path.display()))?;
        configure_fast_wal_pragmas(&conn)?;
        init(&conn)?;
        let fresh_key = normalize_pool_key(path);
        let arc = Arc::new(Mutex::new(conn));
        let mut map = registry()
            .entries
            .lock()
            .map_err(|_| "SQLite 连接池锁异常".to_string())?;
        // Another thread may have inserted concurrently; prefer the existing one so
        // only a single persistent connection lives per DB file.
        map.entry(fresh_key).or_insert_with(|| arc.clone()).clone()
    };

    let mut guard = conn_arc
        .lock()
        .map_err(|_| "SQLite 连接互斥锁已损坏".to_string())?;
    op(&mut guard)
}

/// Evicts a pooled connection (e.g., before deleting or replacing a DB file).
#[allow(dead_code)]
pub fn evict_pooled_connection(path: &Path) {
    let key = normalize_pool_key(path);
    if let Ok(mut map) = registry().entries.lock() {
        map.remove(&key);
        map.remove(path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn reuses_connection_and_runs_init_only_once() {
        let dir = std::env::temp_dir().join(format!(
            "seamind-sqlite-pool-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("pool.sqlite3");

        let init_calls = AtomicUsize::new(0);
        let init = |conn: &Connection| -> Result<(), String> {
            init_calls.fetch_add(1, Ordering::SeqCst);
            conn.execute_batch(
                "CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);",
            )
            .map_err(|e| e.to_string())
        };

        with_pooled_connection(&db, init, |conn| {
            conn.execute("INSERT INTO kv (k, v) VALUES ('a', '1')", [])
                .map_err(|e| e.to_string())?;
            Ok(())
        })
        .unwrap();

        let (val, journal_mode): (String, String) = with_pooled_connection(&db, init, |conn| {
            let v: String = conn
                .query_row("SELECT v FROM kv WHERE k = 'a'", [], |r| r.get(0))
                .map_err(|e| e.to_string())?;
            let jm: String = conn
                .pragma_query_value(None, "journal_mode", |r| r.get(0))
                .map_err(|e| e.to_string())?;
            Ok((v, jm))
        })
        .unwrap();

        assert_eq!(val, "1");
        assert_eq!(journal_mode.to_lowercase(), "wal");
        assert_eq!(init_calls.load(Ordering::SeqCst), 1);

        evict_pooled_connection(&db);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
