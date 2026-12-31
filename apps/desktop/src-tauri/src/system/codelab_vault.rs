use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

const VAULT_DIR_NAME: &str = "codelab-vault";
const COLLECTION_FILE_NAME: &str = "collection.json";
const BACKUPS_DIR_NAME: &str = "backups";
const VAULT_SCHEMA_VERSION: u32 = 1;
const MAX_BACKUPS: usize = 16;
const BACKUP_MIN_INTERVAL_MS: i64 = 5 * 60 * 1000;
const STARTER_ID_PREFIX: &str = "codelab-default-";

static VAULT_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn vault_lock() -> &'static Mutex<()> {
    VAULT_LOCK.get_or_init(|| Mutex::new(()))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeLabVaultDraftEntry {
    pub key: String,
    pub updated_at: i64,
    pub draft: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeLabVaultSnapshot {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default)]
    pub files: Vec<serde_json::Value>,
    #[serde(default)]
    pub folders: Option<Vec<String>>,
    #[serde(default)]
    pub logic_graphs: serde_json::Map<String, serde_json::Value>,
    #[serde(default)]
    pub drafts: Vec<CodeLabVaultDraftEntry>,
}

fn default_schema_version() -> u32 {
    VAULT_SCHEMA_VERSION
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeLabVaultSaveResult {
    pub ok: bool,
    pub blocked_wipe: bool,
    pub file_count: usize,
    pub backup_created: bool,
    pub vault_path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeLabVaultStatus {
    pub vault_dir: String,
    pub collection_path: String,
    pub exists: bool,
    pub file_count: usize,
    pub folder_count: usize,
    pub backup_count: usize,
    pub updated_at: Option<i64>,
    pub size_bytes: u64,
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn resolve_vault_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_data_dir()
        .or_else(|_| app.path().app_local_data_dir())
        .map_err(|error| format!("无法定位 CodeLab 本地持久化目录：{error}"))?;
    Ok(root.join(VAULT_DIR_NAME))
}

fn has_user_notebooks(files: &[serde_json::Value]) -> bool {
    files.iter().any(|item| {
        item.get("id")
            .and_then(|v| v.as_str())
            .map(|id| !id.trim().is_empty() && !id.starts_with(STARTER_ID_PREFIX))
            .unwrap_or(false)
    })
}

fn is_starter_only_or_empty(files: &[serde_json::Value]) -> bool {
    files.is_empty() || !has_user_notebooks(files)
}

fn parse_snapshot_file(path: &Path) -> Option<CodeLabVaultSnapshot> {
    let bytes = fs::read(path).ok()?;
    if bytes.is_empty() {
        return None;
    }
    let snapshot: CodeLabVaultSnapshot = serde_json::from_slice(&bytes).ok()?;
    if snapshot.schema_version == 0 {
        return None;
    }
    Some(snapshot)
}

fn list_backup_files_desc(backups_dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(backups_dir) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = entries
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| {
            path.is_file()
                && path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.starts_with("collection-") && n.ends_with(".json"))
                    .unwrap_or(false)
        })
        .collect();
    // Filenames embed zero-padded millisecond timestamps, so reverse lexicographical sort puts newest first.
    files.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
    files
}

fn write_bytes_atomically(target: &Path, payload: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "无法确定目标存储目录。".to_string())?;
    fs::create_dir_all(parent).map_err(|error| format!("无法创建存储目录：{error}"))?;

    let temp_name = format!(
        "{}.{}.tmp",
        target
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("collection.json"),
        Uuid::new_v4().simple()
    );
    let temp_path = parent.join(temp_name);

    {
        let mut file = fs::File::create(&temp_path)
            .map_err(|error| format!("无法创建临时快照文件：{error}"))?;
        file.write_all(payload)
            .map_err(|error| format!("无法写入临时快照文件：{error}"))?;
        file.sync_all()
            .map_err(|error| format!("无法刷盘临时快照文件：{error}"))?;
    }

    if let Err(first_err) = fs::rename(&temp_path, target) {
        // Retry once after a brief pause on Windows in case a file indexer momentarily touched target.
        std::thread::sleep(std::time::Duration::from_millis(25));
        if let Err(second_err) = fs::rename(&temp_path, target) {
            let _ = fs::remove_file(&temp_path);
            return Err(format!(
                "无法原子替换 CodeLab 快照（{first_err} / {second_err}）"
            ));
        }
    }
    Ok(())
}

fn maybe_rotate_backup(
    backups_dir: &Path,
    existing_path: &Path,
    existing_snapshot: &CodeLabVaultSnapshot,
    incoming_file_count: usize,
    force_backup: bool,
) -> Result<bool, String> {
    // Never pollute backups with empty/starter-only noise when real user backups may exist.
    if !has_user_notebooks(&existing_snapshot.files) && !force_backup {
        return Ok(false);
    }

    let existing_backups = list_backup_files_desc(backups_dir);
    let now = now_millis();

    let should_backup = force_backup
        || existing_backups.is_empty()
        || existing_snapshot.files.len() != incoming_file_count
        || existing_backups
            .first()
            .and_then(|p| parse_snapshot_file(p))
            .map(|latest| (now - latest.updated_at).abs() >= BACKUP_MIN_INTERVAL_MS)
            .unwrap_or(true);

    if !should_backup {
        return Ok(false);
    }

    fs::create_dir_all(backups_dir)
        .map_err(|error| format!("无法创建 CodeLab 备份目录：{error}"))?;

    let backup_ts = if existing_snapshot.updated_at > 0 {
        existing_snapshot.updated_at
    } else {
        now
    };
    let backup_name = format!(
        "collection-{:015}-{}f-{}.json",
        backup_ts.max(0),
        existing_snapshot.files.len(),
        &Uuid::new_v4().simple().to_string()[..6]
    );
    let backup_path = backups_dir.join(backup_name);
    let raw_bytes = fs::read(existing_path)
        .map_err(|error| format!("无法读取现有快照以创建备份：{error}"))?;
    write_bytes_atomically(&backup_path, &raw_bytes)?;

    // Prune older backups beyond MAX_BACKUPS (only removing oldest entries).
    let updated_backups = list_backup_files_desc(backups_dir);
    if updated_backups.len() > MAX_BACKUPS {
        for stale in updated_backups.into_iter().skip(MAX_BACKUPS) {
            let _ = fs::remove_file(stale);
        }
    }

    Ok(true)
}

pub fn load_vault_from_dir(vault_dir: &Path) -> Result<Option<CodeLabVaultSnapshot>, String> {
    let collection_path = vault_dir.join(COLLECTION_FILE_NAME);
    if let Some(snapshot) = parse_snapshot_file(&collection_path) {
        return Ok(Some(snapshot));
    }

    // Automatic self-healing: if collection.json is missing or truncated, recover from newest valid backup.
    let backups_dir = vault_dir.join(BACKUPS_DIR_NAME);
    for backup_path in list_backup_files_desc(&backups_dir) {
        if let Some(recovered) = parse_snapshot_file(&backup_path) {
            // Restore collection.json from the valid backup in-place (best effort).
            if let Ok(bytes) = fs::read(&backup_path) {
                let _ = write_bytes_atomically(&collection_path, &bytes);
            }
            return Ok(Some(recovered));
        }
    }

    Ok(None)
}

pub fn save_vault_to_dir(
    vault_dir: &Path,
    mut snapshot: CodeLabVaultSnapshot,
    allow_shrink: bool,
) -> Result<CodeLabVaultSaveResult, String> {
    let collection_path = vault_dir.join(COLLECTION_FILE_NAME);
    let backups_dir = vault_dir.join(BACKUPS_DIR_NAME);

    if snapshot.schema_version == 0 {
        snapshot.schema_version = VAULT_SCHEMA_VERSION;
    }
    if snapshot.updated_at <= 0 {
        snapshot.updated_at = now_millis();
    }

    let existing_snapshot = parse_snapshot_file(&collection_path);

    // Anti-accidental-wipe guard: refuse to overwrite a vault holding real user notebooks
    // with an empty or default-starter-only payload unless caller explicitly confirms a shrink.
    if let Some(existing) = existing_snapshot.as_ref() {
        if has_user_notebooks(&existing.files)
            && is_starter_only_or_empty(&snapshot.files)
            && !allow_shrink
        {
            return Ok(CodeLabVaultSaveResult {
                ok: false,
                blocked_wipe: true,
                file_count: existing.files.len(),
                backup_created: false,
                vault_path: collection_path.to_string_lossy().into_owned(),
                message: Some(
                    "已拦截空/默认模板覆盖本地实验本库，以防止意外数据丢失。".to_string(),
                ),
            });
        }
    }

    let mut backup_created = false;
    if let Some(existing) = existing_snapshot.as_ref() {
        let shrinking = snapshot.files.len() < existing.files.len();
        backup_created = maybe_rotate_backup(
            &backups_dir,
            &collection_path,
            existing,
            snapshot.files.len(),
            shrinking,
        )?;
    }

    let payload = serde_json::to_vec(&snapshot)
        .map_err(|error| format!("无法序列化 CodeLab 快照：{error}"))?;
    write_bytes_atomically(&collection_path, &payload)?;

    // Ensure at least one initial backup exists once real user notebooks are stored.
    if !backup_created
        && has_user_notebooks(&snapshot.files)
        && list_backup_files_desc(&backups_dir).is_empty()
    {
        let _ = maybe_rotate_backup(
            &backups_dir,
            &collection_path,
            &snapshot,
            snapshot.files.len(),
            true,
        );
        backup_created = true;
    }

    Ok(CodeLabVaultSaveResult {
        ok: true,
        blocked_wipe: false,
        file_count: snapshot.files.len(),
        backup_created,
        vault_path: collection_path.to_string_lossy().into_owned(),
        message: None,
    })
}

pub fn vault_status_in_dir(vault_dir: &Path) -> CodeLabVaultStatus {
    let collection_path = vault_dir.join(COLLECTION_FILE_NAME);
    let backups_dir = vault_dir.join(BACKUPS_DIR_NAME);
    let backup_count = list_backup_files_desc(&backups_dir).len();
    let size_bytes = fs::metadata(&collection_path).map(|m| m.len()).unwrap_or(0);

    match parse_snapshot_file(&collection_path) {
        Some(snapshot) => CodeLabVaultStatus {
            vault_dir: vault_dir.to_string_lossy().into_owned(),
            collection_path: collection_path.to_string_lossy().into_owned(),
            exists: true,
            file_count: snapshot.files.len(),
            folder_count: snapshot.folders.as_ref().map(|f| f.len()).unwrap_or(0),
            backup_count,
            updated_at: Some(snapshot.updated_at),
            size_bytes,
        },
        None => CodeLabVaultStatus {
            vault_dir: vault_dir.to_string_lossy().into_owned(),
            collection_path: collection_path.to_string_lossy().into_owned(),
            exists: false,
            file_count: 0,
            folder_count: 0,
            backup_count,
            updated_at: None,
            size_bytes,
        },
    }
}

#[tauri::command(async)]
pub fn codelab_vault_load(app: AppHandle) -> Result<Option<CodeLabVaultSnapshot>, String> {
    let _guard = vault_lock()
        .lock()
        .map_err(|_| "CodeLab 本地存储锁异常。".to_string())?;
    let vault_dir = resolve_vault_dir(&app)?;
    load_vault_from_dir(&vault_dir)
}

#[tauri::command(async)]
pub fn codelab_vault_save(
    app: AppHandle,
    snapshot: CodeLabVaultSnapshot,
    allow_shrink: Option<bool>,
) -> Result<CodeLabVaultSaveResult, String> {
    let _guard = vault_lock()
        .lock()
        .map_err(|_| "CodeLab 本地存储锁异常。".to_string())?;
    let vault_dir = resolve_vault_dir(&app)?;
    save_vault_to_dir(&vault_dir, snapshot, allow_shrink.unwrap_or(false))
}

#[tauri::command(async)]
pub fn codelab_vault_status(app: AppHandle) -> Result<CodeLabVaultStatus, String> {
    let _guard = vault_lock()
        .lock()
        .map_err(|_| "CodeLab 本地存储锁异常。".to_string())?;
    let vault_dir = resolve_vault_dir(&app)?;
    Ok(vault_status_in_dir(&vault_dir))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_vault_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "seamind-codelab-vault-test-{tag}-{}",
            Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).expect("create temp vault dir");
        dir
    }

    fn make_snapshot(files: Vec<serde_json::Value>, updated_at: i64) -> CodeLabVaultSnapshot {
        CodeLabVaultSnapshot {
            schema_version: VAULT_SCHEMA_VERSION,
            updated_at,
            files,
            folders: Some(vec!["Python".to_string(), "未归类代码".to_string()]),
            logic_graphs: serde_json::Map::new(),
            drafts: Vec::new(),
        }
    }

    #[test]
    fn saves_atomically_creates_backup_and_recovers_from_corruption() {
        let dir = temp_vault_dir("recover");

        let user_nb = json!({
            "id": "codelab-user-001",
            "title": "变量和数据类型.ipynb",
            "folder": "Python",
            "language": "python",
            "cells": [],
            "tags": ["python"],
            "starred": false,
            "updatedAt": 1798385000000_i64
        });
        let res = save_vault_to_dir(&dir, make_snapshot(vec![user_nb.clone()], 1798385000000), false)
            .expect("initial save");
        assert!(res.ok);
        assert!(!res.blocked_wipe);
        assert_eq!(res.file_count, 1);
        assert!(res.backup_created);

        // Corrupt primary collection.json and verify automatic backup self-healing.
        fs::write(dir.join(COLLECTION_FILE_NAME), b"{corrupted json").expect("corrupt primary");
        let recovered = load_vault_from_dir(&dir)
            .expect("load fallback")
            .expect("should recover from backup");
        assert_eq!(recovered.files.len(), 1);
        assert_eq!(recovered.files[0]["id"], "codelab-user-001");

        // Primary collection.json should now be healed too.
        let status = vault_status_in_dir(&dir);
        assert!(status.exists);
        assert_eq!(status.file_count, 1);
        assert!(status.backup_count >= 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn blocks_accidental_default_only_wipe_unless_allow_shrink_is_true() {
        let dir = temp_vault_dir("anti-wipe");

        let user_nb = json!({
            "id": "codelab-user-real",
            "title": "实验本.ipynb",
            "folder": "数据分析",
            "language": "python",
            "cells": [],
            "tags": [],
            "starred": false,
            "updatedAt": 1798385000000_i64
        });
        save_vault_to_dir(&dir, make_snapshot(vec![user_nb], 1798385000000), false)
            .expect("save real");

        let starter_only = vec![json!({
            "id": "codelab-default-py-companion",
            "title": "默认模板.ipynb",
            "folder": "书籍伴读验证",
            "language": "python",
            "cells": [],
            "tags": [],
            "starred": false,
            "updatedAt": 1731920000000_i64
        })];

        // Accidental overwrite from an evicted WebView must be blocked!
        let blocked = save_vault_to_dir(
            &dir,
            make_snapshot(starter_only.clone(), 1798400000000),
            false,
        )
        .expect("guard result");
        assert!(!blocked.ok);
        assert!(blocked.blocked_wipe);

        // Real notebook is still intact on disk.
        let loaded = load_vault_from_dir(&dir).unwrap().unwrap();
        assert_eq!(loaded.files[0]["id"], "codelab-user-real");

        // Explicit user deletion (allow_shrink = true) succeeds and preserves backup first.
        let allowed = save_vault_to_dir(
            &dir,
            make_snapshot(starter_only, 1798400001000),
            true,
        )
        .expect("explicit shrink");
        assert!(allowed.ok);
        assert!(!allowed.blocked_wipe);
        assert!(allowed.backup_created);

        let _ = fs::remove_dir_all(&dir);
    }
}
