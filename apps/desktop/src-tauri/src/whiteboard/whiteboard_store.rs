use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

#[path = "whiteboard_persistence.rs"]
mod persistence;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhiteboardSummary {
    pub id: String,
    pub title: String,
    pub category: String,
    pub file_path: String,
    pub node_count: i64,
    pub edge_count: i64,
    pub stroke_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhiteboardRecord {
    pub summary: WhiteboardSummary,
    pub content_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhiteboardLinkInput {
    pub node_id: String,
    pub node_title: String,
    pub field_key: String,
    pub target_kind: String,
    pub target_ref: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhiteboardBacklink {
    pub id: String,
    pub board_id: String,
    pub board_title: String,
    pub node_id: String,
    pub node_title: String,
    pub field_key: String,
    pub target_kind: String,
    pub target_ref: String,
    pub snippet: String,
    pub updated_at: i64,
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
        .map_err(|e| format!("无法获取白板数据目录：{e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建数据目录：{e}"))?;
    Ok(dir.join("whiteboard.sqlite3"))
}

fn boards_storage_dir(app: &AppHandle) -> Result<PathBuf, String> {
    // Prefer storing board JSON files inside the user's active library under `_whiteboards/`
    // so they stay portable and local-first alongside Markdown notes; fall back to local data dir.
    let base = if let Ok(config_dir) = app.path().app_config_dir() {
        let library_json = config_dir.join("library.json");
        std::fs::read_to_string(&library_json)
            .ok()
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
            .and_then(|val| {
                val.get("rootPath")
                    .or_else(|| val.get("root_path"))
                    .and_then(|v| v.as_str())
                    .map(PathBuf::from)
            })
            .filter(|p| p.exists())
            .map(|root| root.join("_whiteboards"))
    } else {
        None
    };

    let dir = match base {
        Some(path) => path,
        None => app
            .path()
            .app_local_data_dir()
            .map_err(|e| format!("无法获取白板目录：{e}"))?
            .join("whiteboards"),
    };
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建白板存储目录：{e}"))?;
    Ok(dir)
}

fn init_whiteboard_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         CREATE TABLE IF NOT EXISTS whiteboards (
             id TEXT PRIMARY KEY,
             title TEXT NOT NULL,
             category TEXT NOT NULL DEFAULT '默认白板',
             file_path TEXT NOT NULL,
             node_count INTEGER NOT NULL DEFAULT 0,
             edge_count INTEGER NOT NULL DEFAULT 0,
             stroke_count INTEGER NOT NULL DEFAULT 0,
             created_at INTEGER NOT NULL,
             updated_at INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS whiteboard_links (
             id TEXT PRIMARY KEY,
             board_id TEXT NOT NULL,
             board_title TEXT NOT NULL,
             node_id TEXT NOT NULL,
             node_title TEXT NOT NULL,
             field_key TEXT NOT NULL DEFAULT '',
             target_kind TEXT NOT NULL,
             target_ref TEXT NOT NULL,
             target_ref_norm TEXT NOT NULL,
             snippet TEXT NOT NULL DEFAULT '',
             updated_at INTEGER NOT NULL,
             FOREIGN KEY(board_id) REFERENCES whiteboards(id) ON DELETE CASCADE
         );
         CREATE INDEX IF NOT EXISTS idx_wb_links_board ON whiteboard_links(board_id);
         CREATE INDEX IF NOT EXISTS idx_wb_links_target ON whiteboard_links(target_kind, target_ref_norm);",
    )
    .map_err(|e| format!("初始化白板数据库失败：{e}"))
}

fn with_db<T, F>(app: &AppHandle, op: F) -> Result<T, String>
where
    F: FnOnce(&Connection) -> Result<T, String>,
{
    let path = db_path(app)?;
    crate::sqlite_pool::with_pooled_connection(&path, init_whiteboard_schema, op)
}

fn with_db_mut<T, F>(app: &AppHandle, op: F) -> Result<T, String>
where
    F: FnOnce(&mut Connection) -> Result<T, String>,
{
    let path = db_path(app)?;
    crate::sqlite_pool::with_pooled_connection_mut(&path, init_whiteboard_schema, op)
}

fn normalize_ref(raw: &str) -> String {
    raw.trim()
        .replace('\\', "/")
        .trim_start_matches("./")
        .to_lowercase()
}

fn default_board_json(id: &str, title: &str, category: &str, ts: i64) -> String {
    serde_json::json!({
        "version": 1,
        "id": id,
        "title": title,
        "category": category,
        "viewport": { "x": 0, "y": 0, "zoom": 1 },
        "nodes": [],
        "edges": [],
        "strokes": [],
        "updatedAt": ts
    })
    .to_string()
}

fn read_summary_by_id(conn: &Connection, id: &str) -> Result<WhiteboardSummary, String> {
    conn.query_row(
        "SELECT id, title, category, file_path, node_count, edge_count, stroke_count, created_at, updated_at
         FROM whiteboards WHERE id = ?1",
        params![id],
        |row| {
            Ok(WhiteboardSummary {
                id: row.get(0)?,
                title: row.get(1)?,
                category: row.get(2)?,
                file_path: row.get(3)?,
                node_count: row.get(4)?,
                edge_count: row.get(5)?,
                stroke_count: row.get(6)?,
                created_at: row.get(7)?,
                updated_at: row.get(8)?,
            })
        },
    )
    .map_err(|e| format!("未找到指定白板：{e}"))
}

#[tauri::command(async)]
pub fn whiteboard_list(app: AppHandle) -> Result<Vec<WhiteboardSummary>, String> {
    with_db(&app, |conn| {
        let mut stmt = conn
            .prepare(
                "SELECT id, title, category, file_path, node_count, edge_count, stroke_count, created_at, updated_at
                 FROM whiteboards ORDER BY updated_at DESC",
            )
            .map_err(|e| format!("查询白板列表失败：{e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(WhiteboardSummary {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    category: row.get(2)?,
                    file_path: row.get(3)?,
                    node_count: row.get(4)?,
                    edge_count: row.get(5)?,
                    stroke_count: row.get(6)?,
                    created_at: row.get(7)?,
                    updated_at: row.get(8)?,
                })
            })
            .map_err(|e| format!("读取白板列表失败：{e}"))?;
        let mut out = Vec::new();
        for item in rows {
            if let Ok(summary) = item {
                out.push(summary);
            }
        }
        Ok(out)
    })
}

#[tauri::command(async)]
pub fn whiteboard_create(
    app: AppHandle,
    title: String,
    category: Option<String>,
) -> Result<WhiteboardRecord, String> {
    let clean_title = if title.trim().is_empty() {
        "未命名白板".to_string()
    } else {
        title.trim().to_string()
    };
    let clean_cat = category
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "默认白板".to_string());

    let id = format!("wb-{}", Uuid::new_v4().simple());
    let ts = now_ms();
    let dir = boards_storage_dir(&app)?;
    let file_path = dir.join(format!("{id}.smboard.json"));
    let file_path_str = file_path.to_string_lossy().to_string();
    let content_json = default_board_json(&id, &clean_title, &clean_cat, ts);

    persistence::atomic_write(&file_path, content_json.as_bytes())
        .map_err(|e| format!("写入白板文件失败：{e}"))?;

    with_db(&app, |conn| {
        conn.execute(
            "INSERT INTO whiteboards (id, title, category, file_path, node_count, edge_count, stroke_count, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, 0, 0, 0, ?5, ?5)",
            params![id, clean_title, clean_cat, file_path_str, ts],
        )
        .map_err(|e| format!("保存白板记录失败：{e}"))?;

        let summary = read_summary_by_id(conn, &id)?;
        Ok(WhiteboardRecord {
            summary,
            content_json,
        })
    })
}

#[tauri::command(async)]
pub fn whiteboard_load(app: AppHandle, id: String) -> Result<WhiteboardRecord, String> {
    let summary = with_db(&app, |conn| read_summary_by_id(conn, &id))?;
    let content_json = std::fs::read_to_string(&summary.file_path)
        .map_err(|e| format!("读取白板文件失败，原记录已保留：{e}"))?;
    persistence::validate_scene(&content_json, &id)?;
    Ok(WhiteboardRecord {
        summary,
        content_json,
    })
}

#[tauri::command(async)]
pub fn whiteboard_save(
    app: AppHandle,
    id: String,
    title: String,
    category: String,
    content_json: String,
    links: Vec<WhiteboardLinkInput>,
    expected_updated_at: Option<i64>,
) -> Result<WhiteboardSummary, String> {
    let (node_count, edge_count, stroke_count) = persistence::validate_scene(&content_json, &id)?;
    with_db_mut(&app, |conn| {
        let existing = read_summary_by_id(conn, &id)?;
        let clean_title = if title.trim().is_empty() {
            existing.title.clone()
        } else {
            title.trim().to_string()
        };
        let clean_cat = if category.trim().is_empty() {
            existing.category.clone()
        } else {
            category.trim().to_string()
        };
        let ts = now_ms().max(existing.updated_at.saturating_add(1));

        let target_path = PathBuf::from(&existing.file_path);
        if let Some(parent) = target_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let tx = conn
            .transaction()
            .map_err(|e| format!("开启白板保存事务失败：{e}"))?;
        // Check the revision in the same write transaction, before replacing the file.
        let changed = tx.execute(
            "UPDATE whiteboards
             SET title = ?2, category = ?3, node_count = ?4, edge_count = ?5, stroke_count = ?6, updated_at = ?7
             WHERE id = ?1 AND (?8 IS NULL OR updated_at = ?8)",
            params![id, clean_title, clean_cat, node_count, edge_count, stroke_count, ts, expected_updated_at],
        )
        .map_err(|e| format!("更新白板元数据失败：{e}"))?;
        if changed == 0 {
            return Err("白板已被其他窗口修改，请重新打开并检查版本，或恢复为副本。".into());
        }

        tx.execute(
            "DELETE FROM whiteboard_links WHERE board_id = ?1",
            params![id],
        )
        .map_err(|e| format!("刷新白板反链索引失败：{e}"))?;

        {
            let mut insert_stmt = tx
                .prepare(
                    "INSERT INTO whiteboard_links
                     (id, board_id, board_title, node_id, node_title, field_key, target_kind, target_ref, target_ref_norm, snippet, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                )
                .map_err(|e| format!("准备写入白板反链失败：{e}"))?;
            for link in links {
                let norm = normalize_ref(&link.target_ref);
                if norm.is_empty() {
                    continue;
                }
                let link_id = Uuid::new_v4().simple().to_string();
                insert_stmt
                    .execute(params![
                        link_id,
                        id,
                        clean_title,
                        link.node_id,
                        link.node_title,
                        link.field_key,
                        link.target_kind,
                        link.target_ref,
                        norm,
                        link.snippet,
                        ts,
                    ])
                    .map_err(|e| format!("写入白板反链失败：{e}"))?;
            }
        }

        // Prepare the index first; a file-write failure rolls the transaction back.
        let previous = std::fs::read(&target_path).ok();
        persistence::atomic_write(&target_path, content_json.as_bytes())?;
        if let Err(error) = tx.commit() {
            let recovery = previous
                .as_ref()
                .map(|bytes| persistence::atomic_write(&target_path, bytes));
            return Err(format!(
                "提交白板保存事务失败：{error}；文件恢复结果：{recovery:?}"
            ));
        }

        read_summary_by_id(conn, &id)
    })
}

#[tauri::command(async)]
pub fn whiteboard_rename(
    app: AppHandle,
    id: String,
    title: String,
    category: Option<String>,
) -> Result<WhiteboardSummary, String> {
    with_db(&app, |conn| {
        let existing = read_summary_by_id(conn, &id)?;
        let clean_title = if title.trim().is_empty() {
            existing.title.clone()
        } else {
            title.trim().to_string()
        };
        let clean_cat = category
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or(existing.category);
        let ts = now_ms();

        conn.execute(
            "UPDATE whiteboards SET title = ?2, category = ?3, updated_at = ?4 WHERE id = ?1",
            params![id, clean_title, clean_cat, ts],
        )
        .map_err(|e| format!("重命名白板失败：{e}"))?;
        conn.execute(
            "UPDATE whiteboard_links SET board_title = ?2 WHERE board_id = ?1",
            params![id, clean_title],
        )
        .map_err(|e| format!("同步反链标题失败：{e}"))?;

        read_summary_by_id(conn, &id)
    })
}

#[tauri::command(async)]
pub fn whiteboard_delete(app: AppHandle, id: String) -> Result<(), String> {
    with_db(&app, |conn| {
        if let Ok(existing) = read_summary_by_id(conn, &id) {
            let _ = std::fs::remove_file(&existing.file_path);
        }
        conn.execute(
            "DELETE FROM whiteboard_links WHERE board_id = ?1",
            params![id],
        )
        .map_err(|e| format!("清理白板反链失败：{e}"))?;
        conn.execute("DELETE FROM whiteboards WHERE id = ?1", params![id])
            .map_err(|e| format!("删除白板记录失败：{e}"))?;
        Ok(())
    })
}

#[tauri::command(async)]
pub fn whiteboard_query_backlinks(
    app: AppHandle,
    target_kind: Option<String>,
    target_refs: Vec<String>,
) -> Result<Vec<WhiteboardBacklink>, String> {
    let norms: Vec<String> = target_refs
        .into_iter()
        .map(|s| normalize_ref(&s))
        .filter(|s| !s.is_empty())
        .collect();
    if norms.is_empty() {
        return Ok(Vec::new());
    }

    with_db(&app, |conn| {
        let placeholders: Vec<String> = (0..norms.len()).map(|i| format!("?{}", i + 1)).collect();
        let in_clause = placeholders.join(", ");

        let sql = if target_kind.is_some() {
            format!(
                "SELECT id, board_id, board_title, node_id, node_title, field_key, target_kind, target_ref, snippet, updated_at
                 FROM whiteboard_links
                 WHERE target_ref_norm IN ({in_clause}) AND target_kind = ?{}
                 ORDER BY updated_at DESC LIMIT 80",
                norms.len() + 1
            )
        } else {
            format!(
                "SELECT id, board_id, board_title, node_id, node_title, field_key, target_kind, target_ref, snippet, updated_at
                 FROM whiteboard_links
                 WHERE target_ref_norm IN ({in_clause})
                 ORDER BY updated_at DESC LIMIT 80"
            )
        };

        let mut stmt = conn
            .prepare(&sql)
            .map_err(|e| format!("查询白板反向链接失败：{e}"))?;

        let mut param_values: Vec<rusqlite::types::Value> = norms
            .into_iter()
            .map(rusqlite::types::Value::Text)
            .collect();
        if let Some(kind) = target_kind {
            param_values.push(rusqlite::types::Value::Text(kind));
        }

        let rows = stmt
            .query_map(rusqlite::params_from_iter(param_values), |row| {
                Ok(WhiteboardBacklink {
                    id: row.get(0)?,
                    board_id: row.get(1)?,
                    board_title: row.get(2)?,
                    node_id: row.get(3)?,
                    node_title: row.get(4)?,
                    field_key: row.get(5)?,
                    target_kind: row.get(6)?,
                    target_ref: row.get(7)?,
                    snippet: row.get(8)?,
                    updated_at: row.get(9)?,
                })
            })
            .map_err(|e| format!("读取白板反向链接失败：{e}"))?;

        let mut out = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for item in rows {
            if let Ok(bl) = item {
                let dedupe_key = format!("{}:{}:{}", bl.board_id, bl.node_id, bl.field_key);
                if seen.insert(dedupe_key) {
                    out.push(bl);
                }
            }
        }
        Ok(out)
    })
}
