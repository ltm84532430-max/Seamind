use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

const DATABASE_FILE: &str = "browser.sqlite3";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserBookmark {
    pub id: String,
    pub url: String,
    pub title: String,
    pub folder: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserHistoryItem {
    pub id: String,
    pub url: String,
    pub title: String,
    pub visited_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserClipRecord {
    pub id: String,
    pub url: String,
    pub title: String,
    pub mode: String,
    pub preview: String,
    pub markdown: String,
    pub created_at: i64,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("无法获取内置浏览器数据目录：{e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建浏览器数据目录：{e}"))?;
    Ok(dir.join(DATABASE_FILE))
}

fn init_browser_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS browser_bookmarks (
             id TEXT PRIMARY KEY,
             url TEXT NOT NULL UNIQUE,
             title TEXT NOT NULL,
             folder TEXT NOT NULL DEFAULT '常用研究',
             created_at INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS browser_history (
             id TEXT PRIMARY KEY,
             url TEXT NOT NULL,
             title TEXT NOT NULL,
             visited_at INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS idx_browser_history_visited
             ON browser_history(visited_at DESC);
         CREATE TABLE IF NOT EXISTS browser_clips (
             id TEXT PRIMARY KEY,
             url TEXT NOT NULL,
             title TEXT NOT NULL,
             mode TEXT NOT NULL,
             preview TEXT NOT NULL,
             markdown TEXT NOT NULL,
             created_at INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS idx_browser_clips_created
             ON browser_clips(created_at DESC);
         CREATE TABLE IF NOT EXISTS browser_meta (
             key TEXT PRIMARY KEY,
             value TEXT NOT NULL
         );",
    )
    .map_err(|e| format!("初始化浏览器表结构失败：{e}"))?;

    seed_default_bookmarks(conn)?;
    Ok(())
}

fn with_conn<T, F>(app: &AppHandle, op: F) -> Result<T, String>
where
    F: FnOnce(&Connection) -> Result<T, String>,
{
    let path = db_path(app)?;
    crate::sqlite_pool::with_pooled_connection(&path, init_browser_schema, op)
}

fn seed_default_bookmarks(conn: &Connection) -> Result<(), String> {
    let seeded: Option<String> = conn
        .query_row(
            "SELECT value FROM browser_meta WHERE key = 'seeded_v1'",
            [],
            |row| row.get(0),
        )
        .ok();
    if seeded.is_some() {
        return Ok(());
    }
    let ts = now_ms();
    let defaults = [
        ("https://www.google.com/", "Google 搜索", "常用研究"),
        ("https://github.com/", "GitHub", "代码开发"),
        ("https://arxiv.org/", "arXiv 论文库", "学术文献"),
        ("https://developer.mozilla.org/zh-CN/", "MDN Web 文档", "代码开发"),
        ("https://zh.wikipedia.org/", "维基百科", "常用研究"),
    ];
    for (idx, (url, title, folder)) in defaults.iter().enumerate() {
        let _ = conn.execute(
            "INSERT OR IGNORE INTO browser_bookmarks (id, url, title, folder, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![Uuid::new_v4().to_string(), url, title, folder, ts - (idx as i64) * 1000],
        );
    }
    let _ = conn.execute(
        "INSERT OR REPLACE INTO browser_meta (key, value) VALUES ('seeded_v1', '1')",
        [],
    );
    Ok(())
}

#[tauri::command(async)]
pub fn browser_list_bookmarks(app: AppHandle) -> Result<Vec<BrowserBookmark>, String> {
    with_conn(&app, |conn| {
        let mut stmt = conn
            .prepare("SELECT id, url, title, folder, created_at FROM browser_bookmarks ORDER BY created_at DESC")
            .map_err(|e| format!("查询书签失败：{e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(BrowserBookmark {
                    id: row.get(0)?,
                    url: row.get(1)?,
                    title: row.get(2)?,
                    folder: row.get(3)?,
                    created_at: row.get(4)?,
                })
            })
            .map_err(|e| format!("读取书签行失败：{e}"))?;
        let mut items = Vec::new();
        for item in rows {
            items.push(item.map_err(|e| format!("解析书签失败：{e}"))?);
        }
        Ok(items)
    })
}

#[tauri::command(async)]
pub fn browser_save_bookmark(
    app: AppHandle,
    url: String,
    title: String,
    folder: Option<String>,
) -> Result<BrowserBookmark, String> {
    let clean_url = url.trim().to_string();
    if clean_url.is_empty() {
        return Err("书签链接不能为空".to_string());
    }
    let clean_title = if title.trim().is_empty() {
        clean_url.clone()
    } else {
        title.trim().to_string()
    };
    let clean_folder = folder
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("常用研究")
        .to_string();
    with_conn(&app, |conn| {
        let ts = now_ms();
        let existing_id: Option<String> = conn
            .query_row(
                "SELECT id FROM browser_bookmarks WHERE url = ?1",
                params![clean_url],
                |row| row.get(0),
            )
            .ok();
        let id = existing_id.unwrap_or_else(|| Uuid::new_v4().to_string());
        conn.execute(
            "INSERT INTO browser_bookmarks (id, url, title, folder, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(url) DO UPDATE SET title = excluded.title, folder = excluded.folder",
            params![id, clean_url, clean_title, clean_folder, ts],
        )
        .map_err(|e| format!("保存书签失败：{e}"))?;
        Ok(BrowserBookmark {
            id,
            url: clean_url,
            title: clean_title,
            folder: clean_folder,
            created_at: ts,
        })
    })
}

#[tauri::command(async)]
pub fn browser_delete_bookmark(app: AppHandle, id: String) -> Result<(), String> {
    with_conn(&app, |conn| {
        conn.execute("DELETE FROM browser_bookmarks WHERE id = ?1", params![id])
            .map_err(|e| format!("删除书签失败：{e}"))?;
        Ok(())
    })
}

#[tauri::command(async)]
pub fn browser_list_history(
    app: AppHandle,
    query: Option<String>,
    limit: Option<u32>,
) -> Result<Vec<BrowserHistoryItem>, String> {
    let max_rows = limit.unwrap_or(120).clamp(1, 500) as i64;
    let q = query.unwrap_or_default().trim().to_lowercase();
    with_conn(&app, |conn| {
        let mut items = Vec::new();
        if q.is_empty() {
            let mut stmt = conn
                .prepare("SELECT id, url, title, visited_at FROM browser_history ORDER BY visited_at DESC LIMIT ?1")
                .map_err(|e| format!("查询历史记录失败：{e}"))?;
            let rows = stmt
                .query_map(params![max_rows], |row| {
                    Ok(BrowserHistoryItem {
                        id: row.get(0)?,
                        url: row.get(1)?,
                        title: row.get(2)?,
                        visited_at: row.get(3)?,
                    })
                })
                .map_err(|e| format!("读取历史记录失败：{e}"))?;
            for item in rows {
                items.push(item.map_err(|e| format!("解析历史记录失败：{e}"))?);
            }
        } else {
            let pattern = format!("%{q}%");
            let mut stmt = conn
                .prepare(
                    "SELECT id, url, title, visited_at FROM browser_history
                     WHERE lower(title) LIKE ?1 OR lower(url) LIKE ?1
                     ORDER BY visited_at DESC LIMIT ?2",
                )
                .map_err(|e| format!("搜索历史记录失败：{e}"))?;
            let rows = stmt
                .query_map(params![pattern, max_rows], |row| {
                    Ok(BrowserHistoryItem {
                        id: row.get(0)?,
                        url: row.get(1)?,
                        title: row.get(2)?,
                        visited_at: row.get(3)?,
                    })
                })
                .map_err(|e| format!("读取历史搜索结果失败：{e}"))?;
            for item in rows {
                items.push(item.map_err(|e| format!("解析历史搜索结果失败：{e}"))?);
            }
        }
        Ok(items)
    })
}

#[tauri::command(async)]
pub fn browser_record_history(
    app: AppHandle,
    url: String,
    title: String,
) -> Result<BrowserHistoryItem, String> {
    let clean_url = url.trim().to_string();
    if !(clean_url.starts_with("http://") || clean_url.starts_with("https://")) {
        return Err("仅记录 HTTP/HTTPS 网页历史".to_string());
    }
    let clean_title = if title.trim().is_empty() {
        clean_url.clone()
    } else {
        title.trim().to_string()
    };
    with_conn(&app, |conn| {
        let ts = now_ms();
        // Deduplicate consecutive visits to the exact same URL within 20 minutes
        let _ = conn.execute(
            "DELETE FROM browser_history WHERE url = ?1 AND visited_at > ?2",
            params![clean_url, ts - 20 * 60 * 1000],
        );
        let id = Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO browser_history (id, url, title, visited_at) VALUES (?1, ?2, ?3, ?4)",
            params![id, clean_url, clean_title, ts],
        )
        .map_err(|e| format!("写入历史记录失败：{e}"))?;
        // Keep table compact (cap at 1500 entries)
        let _ = conn.execute(
            "DELETE FROM browser_history WHERE id NOT IN (SELECT id FROM browser_history ORDER BY visited_at DESC LIMIT 1500)",
            [],
        );
        Ok(BrowserHistoryItem {
            id,
            url: clean_url,
            title: clean_title,
            visited_at: ts,
        })
    })
}

#[tauri::command(async)]
pub fn browser_clear_history(app: AppHandle) -> Result<(), String> {
    with_conn(&app, |conn| {
        conn.execute("DELETE FROM browser_history", [])
            .map_err(|e| format!("清空历史记录失败：{e}"))?;
        Ok(())
    })
}

#[tauri::command(async)]
pub fn browser_list_clips(
    app: AppHandle,
    limit: Option<u32>,
) -> Result<Vec<BrowserClipRecord>, String> {
    let max_rows = limit.unwrap_or(50).clamp(1, 200) as i64;
    with_conn(&app, |conn| {
        let mut stmt = conn
            .prepare("SELECT id, url, title, mode, preview, markdown, created_at FROM browser_clips ORDER BY created_at DESC LIMIT ?1")
            .map_err(|e| format!("查询剪藏记录失败：{e}"))?;
        let rows = stmt
            .query_map(params![max_rows], |row| {
                Ok(BrowserClipRecord {
                    id: row.get(0)?,
                    url: row.get(1)?,
                    title: row.get(2)?,
                    mode: row.get(3)?,
                    preview: row.get(4)?,
                    markdown: row.get(5)?,
                    created_at: row.get(6)?,
                })
            })
            .map_err(|e| format!("读取剪藏记录失败：{e}"))?;
        let mut items = Vec::new();
        for item in rows {
            items.push(item.map_err(|e| format!("解析剪藏记录失败：{e}"))?);
        }
        Ok(items)
    })
}

#[tauri::command(async)]
pub fn browser_save_clip_record(
    app: AppHandle,
    url: String,
    title: String,
    mode: String,
    preview: String,
    markdown: String,
) -> Result<BrowserClipRecord, String> {
    with_conn(&app, |conn| {
        let id = Uuid::new_v4().to_string();
        let ts = now_ms();
        conn.execute(
            "INSERT INTO browser_clips (id, url, title, mode, preview, markdown, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![id, url, title, mode, preview, markdown, ts],
        )
        .map_err(|e| format!("保存剪藏记录失败：{e}"))?;
        let _ = conn.execute(
            "DELETE FROM browser_clips WHERE id NOT IN (SELECT id FROM browser_clips ORDER BY created_at DESC LIMIT 200)",
            [],
        );
        Ok(BrowserClipRecord {
            id,
            url,
            title,
            mode,
            preview,
            markdown,
            created_at: ts,
        })
    })
}

#[tauri::command(async)]
pub fn browser_delete_clip_record(app: AppHandle, id: String) -> Result<(), String> {
    with_conn(&app, |conn| {
        conn.execute("DELETE FROM browser_clips WHERE id = ?1", params![id])
            .map_err(|e| format!("删除剪藏记录失败：{e}"))?;
        Ok(())
    })
}
