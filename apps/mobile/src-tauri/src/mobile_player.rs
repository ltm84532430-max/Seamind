use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::fs;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaKind {
    Youtube,
    Dash,
}

impl MediaKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Youtube => "youtube",
            Self::Dash => "dash",
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaItem {
    media_id: String,
    kind: MediaKind,
    source: String,
    title: String,
    author: Option<String>,
    duration_seconds: Option<f64>,
    thumbnail_url: Option<String>,
    last_played_at: i64,
    progress_seconds: Option<f64>,
    finished: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    playlist_id: String,
    name: String,
    item_count: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueSnapshot {
    items: Vec<MediaItem>,
    active_media_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchState {
    progress_seconds: f64,
    duration_seconds: Option<f64>,
    finished: bool,
    resume_seconds: f64,
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duration| duration.as_secs() as i64)
}

fn open(app: &AppHandle) -> Result<Connection, String> {
    let directory = app.path().app_data_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    let mut db = Connection::open(directory.join("mobile-player.sqlite3"))
        .map_err(|error| error.to_string())?;
    db.busy_timeout(Duration::from_secs(5)).map_err(|error| error.to_string())?;
    let transaction = db.transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    let version: i64 = transaction
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|error| error.to_string())?;
    if version > 2 {
        return Err("播放器数据库版本高于当前应用。".into());
    }
    if version == 0 {
        transaction
            .execute_batch(
                "CREATE TABLE media (
                    media_id TEXT PRIMARY KEY NOT NULL,
                    kind TEXT NOT NULL,
                    source TEXT NOT NULL,
                    title TEXT NOT NULL,
                    last_played_at INTEGER NOT NULL
                );
                CREATE TABLE watch_state (
                    media_id TEXT PRIMARY KEY NOT NULL REFERENCES media(media_id) ON DELETE CASCADE,
                    progress_seconds REAL NOT NULL,
                    duration_seconds REAL,
                    updated_at INTEGER NOT NULL
                );
                ",
            )
            .map_err(|error| error.to_string())?;
    }
    if version < 2 {
        transaction.execute_batch(
            "ALTER TABLE media ADD COLUMN author TEXT;
             ALTER TABLE media ADD COLUMN duration_seconds REAL;
             ALTER TABLE media ADD COLUMN thumbnail_url TEXT;
             CREATE TABLE playlists (
                 playlist_id TEXT PRIMARY KEY NOT NULL,
                 name TEXT NOT NULL,
                 created_at INTEGER NOT NULL
             );
             CREATE TABLE playlist_items (
                 playlist_id TEXT NOT NULL REFERENCES playlists(playlist_id) ON DELETE CASCADE,
                 media_id TEXT NOT NULL REFERENCES media(media_id) ON DELETE CASCADE,
                 added_at INTEGER NOT NULL,
                 PRIMARY KEY(playlist_id, media_id)
             );
             CREATE TABLE queue_items (
                 position INTEGER PRIMARY KEY AUTOINCREMENT,
                 media_id TEXT NOT NULL UNIQUE REFERENCES media(media_id) ON DELETE CASCADE
             );
             CREATE TABLE queue_state (
                 id INTEGER PRIMARY KEY CHECK(id = 1),
                 active_media_id TEXT REFERENCES media(media_id) ON DELETE SET NULL
             );
             INSERT INTO queue_state(id, active_media_id) VALUES (1, NULL);"
        ).map_err(|error| error.to_string())?;
    }
    if version < 2 {
        transaction.pragma_update(None, "user_version", 2)
            .map_err(|error| error.to_string())?;
    }
    transaction.commit().map_err(|error| error.to_string())?;
    db.pragma_update(None, "foreign_keys", "ON")
        .map_err(|error| error.to_string())?;
    Ok(db)
}

fn valid_source(kind: MediaKind, source: &str) -> bool {
    match kind {
        MediaKind::Youtube => {
            source.len() == 11
                && source
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
        }
        MediaKind::Dash => url::Url::parse(source)
            .is_ok_and(|url| url.scheme() == "https" && url.host_str().is_some()),
    }
}

fn finished(progress: f64, duration: Option<f64>) -> bool {
    duration.is_some_and(|total| progress >= total - 60.0 && progress >= total * 0.75)
}

fn state(db: &Connection, media_id: &str) -> Result<Option<WatchState>, String> {
    db.query_row(
        "SELECT progress_seconds, duration_seconds FROM watch_state WHERE media_id = ?1",
        [media_id],
        |row| {
            let progress: f64 = row.get(0)?;
            let duration: Option<f64> = row.get(1)?;
            let done = finished(progress, duration);
            Ok(WatchState {
                progress_seconds: progress,
                duration_seconds: duration,
                finished: done,
                resume_seconds: if done { 0.0 } else { progress },
            })
        },
    )
    .optional()
    .map_err(|error| error.to_string())
}

const ITEM_COLUMNS: &str = "m.media_id, m.kind, m.source, m.title, m.author,
    m.duration_seconds, m.thumbnail_url, m.last_played_at,
    w.progress_seconds, COALESCE(w.duration_seconds, m.duration_seconds)";

fn item_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<MediaItem> {
    let kind: String = row.get(1)?;
    let progress: Option<f64> = row.get(8)?;
    let duration: Option<f64> = row.get(9)?;
    Ok(MediaItem {
        media_id: row.get(0)?,
        kind: if kind == "youtube" { MediaKind::Youtube } else { MediaKind::Dash },
        source: row.get(2)?,
        title: row.get(3)?,
        author: row.get(4)?,
        duration_seconds: duration,
        thumbnail_url: row.get(6)?,
        last_played_at: row.get(7)?,
        progress_seconds: progress,
        finished: progress.is_some_and(|value| finished(value, duration)),
    })
}

fn media_items(db: &Connection, sql: &str, id: Option<&str>) -> Result<Vec<MediaItem>, String> {
    let mut statement = db.prepare(sql).map_err(|error| error.to_string())?;
    let rows = if let Some(id) = id {
        statement.query_map([id], item_from_row)
    } else {
        statement.query_map([], item_from_row)
    }.map_err(|error| error.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn mobile_player_open(
    app: AppHandle,
    kind: MediaKind,
    source: String,
    title: String,
) -> Result<String, String> {
    if !valid_source(kind, &source) {
        return Err("播放地址无效。".into());
    }
    let title = title.trim();
    if title.is_empty() || title.len() > 300 {
        return Err("标题无效。".into());
    }
    let media_id = format!("{}:{source}", kind.as_str());
    let db = open(&app)?;
    db.execute(
        "INSERT INTO media(media_id, kind, source, title, last_played_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(media_id) DO UPDATE SET
           title = excluded.title, last_played_at = excluded.last_played_at",
        params![media_id, kind.as_str(), source, title, now()],
    )
    .map_err(|error| error.to_string())?;
    Ok(media_id)
}

#[tauri::command(async)]
pub fn mobile_player_watch_state(
    app: AppHandle,
    media_id: String,
) -> Result<Option<WatchState>, String> {
    state(&open(&app)?, &media_id)
}

#[tauri::command(async)]
pub fn mobile_player_save_progress(
    app: AppHandle,
    media_id: String,
    progress_seconds: f64,
    duration_seconds: Option<f64>,
) -> Result<Option<WatchState>, String> {
    if !progress_seconds.is_finite() || progress_seconds < 0.0 {
        return Err("播放位置无效。".into());
    }
    let duration = duration_seconds.filter(|value| value.is_finite() && *value > 0.0);
    let progress = duration.map_or(progress_seconds, |total| progress_seconds.min(total));
    let db = open(&app)?;
    if progress > 5.0 || duration.is_some_and(|total| progress > total / 4.0) {
        db.execute(
            "INSERT INTO watch_state(media_id, progress_seconds, duration_seconds, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(media_id) DO UPDATE SET
               progress_seconds = excluded.progress_seconds,
               duration_seconds = COALESCE(excluded.duration_seconds, watch_state.duration_seconds),
               updated_at = excluded.updated_at",
            params![media_id, progress, duration, now()],
        )
        .map_err(|error| error.to_string())?;
    }
    state(&db, &media_id)
}

#[tauri::command(async)]
pub fn mobile_player_history(app: AppHandle) -> Result<Vec<MediaItem>, String> {
    let db = open(&app)?;
    media_items(&db, &format!("SELECT {ITEM_COLUMNS} FROM media m
        LEFT JOIN watch_state w ON w.media_id = m.media_id
        ORDER BY m.last_played_at DESC LIMIT 100"), None)
}

#[tauri::command(async)]
pub fn mobile_player_update_metadata(
    app: AppHandle,
    media_id: String,
    title: Option<String>,
    author: Option<String>,
    duration_seconds: Option<f64>,
    thumbnail_url: Option<String>,
) -> Result<(), String> {
    let title = title.map(|text| text.trim().to_string()).filter(|text| !text.is_empty() && text.len() <= 300);
    let author = author.map(|text| text.trim().to_string()).filter(|text| !text.is_empty() && text.len() <= 200);
    let duration = duration_seconds.filter(|value| value.is_finite() && *value > 0.0);
    let thumbnail = thumbnail_url.filter(|text| url::Url::parse(text.as_str()).is_ok_and(|url| url.scheme() == "https"));
    let db = open(&app)?;
    db.execute(
        "UPDATE media SET title = COALESCE(?2, title), author = COALESCE(?3, author),
         duration_seconds = COALESCE(?4, duration_seconds), thumbnail_url = COALESCE(?5, thumbnail_url)
         WHERE media_id = ?1",
        params![media_id, title, author, duration, thumbnail],
    ).map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn mobile_player_playlists(app: AppHandle) -> Result<Vec<Playlist>, String> {
    let db = open(&app)?;
    let mut statement = db.prepare("SELECT p.playlist_id, p.name, COUNT(i.media_id)
        FROM playlists p LEFT JOIN playlist_items i ON i.playlist_id = p.playlist_id
        GROUP BY p.playlist_id ORDER BY p.created_at DESC")
        .map_err(|error| error.to_string())?;
    let rows = statement.query_map([], |row| Ok(Playlist {
        playlist_id: row.get(0)?, name: row.get(1)?, item_count: row.get(2)?,
    })).map_err(|error| error.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn mobile_player_playlist_create(app: AppHandle, name: String) -> Result<Playlist, String> {
    let name = name.trim();
    if name.is_empty() || name.len() > 100 { return Err("列表名称无效。".into()); }
    let db = open(&app)?;
    let id: String = db.query_row("SELECT lower(hex(randomblob(16)))", [], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    db.execute("INSERT INTO playlists(playlist_id, name, created_at) VALUES(?1, ?2, ?3)",
        params![id, name, now()]).map_err(|error| error.to_string())?;
    Ok(Playlist { playlist_id: id, name: name.into(), item_count: 0 })
}

#[tauri::command(async)]
pub fn mobile_player_playlist_delete(app: AppHandle, playlist_id: String) -> Result<(), String> {
    open(&app)?.execute("DELETE FROM playlists WHERE playlist_id = ?1", [playlist_id])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn mobile_player_playlist_add(app: AppHandle, playlist_id: String, media_id: String) -> Result<(), String> {
    open(&app)?.execute("INSERT OR IGNORE INTO playlist_items(playlist_id, media_id, added_at)
        VALUES(?1, ?2, ?3)", params![playlist_id, media_id, now()])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn mobile_player_playlist_remove(app: AppHandle, playlist_id: String, media_id: String) -> Result<(), String> {
    open(&app)?.execute("DELETE FROM playlist_items WHERE playlist_id = ?1 AND media_id = ?2",
        params![playlist_id, media_id]).map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn mobile_player_playlist_items(app: AppHandle, playlist_id: String) -> Result<Vec<MediaItem>, String> {
    let db = open(&app)?;
    media_items(&db, &format!("SELECT {ITEM_COLUMNS} FROM playlist_items i
        JOIN media m ON m.media_id = i.media_id
        LEFT JOIN watch_state w ON w.media_id = m.media_id
        WHERE i.playlist_id = ?1 ORDER BY i.added_at, i.rowid"), Some(&playlist_id))
}

#[tauri::command(async)]
pub fn mobile_player_queue_add(app: AppHandle, media_id: String) -> Result<(), String> {
    open(&app)?.execute("INSERT OR IGNORE INTO queue_items(media_id) VALUES(?1)", [media_id])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn mobile_player_queue_remove(app: AppHandle, media_id: String) -> Result<(), String> {
    let db = open(&app)?;
    db.execute("DELETE FROM queue_items WHERE media_id = ?1", [&media_id])
        .map_err(|error| error.to_string())?;
    db.execute("UPDATE queue_state SET active_media_id = NULL WHERE active_media_id = ?1", [&media_id])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn mobile_player_queue_set_active(app: AppHandle, media_id: Option<String>) -> Result<(), String> {
    let db = open(&app)?;
    if let Some(ref id) = media_id {
        let exists: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM queue_items WHERE media_id = ?1)", [id], |row| row.get(0))
            .map_err(|error| error.to_string())?;
        if !exists { return Err("媒体不在播放队列中。".into()); }
    }
    db.execute("UPDATE queue_state SET active_media_id = ?1 WHERE id = 1", [media_id])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn mobile_player_queue_snapshot(app: AppHandle) -> Result<QueueSnapshot, String> {
    let db = open(&app)?;
    let items = media_items(&db, &format!("SELECT {ITEM_COLUMNS} FROM queue_items q
        JOIN media m ON m.media_id = q.media_id
        LEFT JOIN watch_state w ON w.media_id = m.media_id ORDER BY q.position"), None)?;
    let active_media_id = db.query_row("SELECT active_media_id FROM queue_state WHERE id = 1", [], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    Ok(QueueSnapshot { items, active_media_id })
}
