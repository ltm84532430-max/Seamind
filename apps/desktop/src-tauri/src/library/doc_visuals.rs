use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Manager};
use uuid::Uuid;

const STORE_DIR_NAME: &str = "doc-visuals";
const RUNTIME_DIR_NAME: &str = "runtime";
const STORE_SCHEMA_VERSION: u32 = 1;
const MAX_VERSIONS_PER_DOC: usize = 12;
const MAX_RUNTIME_FILES_PER_DOC: usize = 3;

static DOC_VISUAL_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn store_lock() -> &'static Mutex<()> {
    DOC_VISUAL_LOCK.get_or_init(|| Mutex::new(()))
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DocVisualVersion {
    pub id: String,
    pub created_at: i64,
    pub engine: String,
    pub preset: String,
    pub provider_kind: String,
    pub provider_id: String,
    pub model_id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub instruction: String,
    #[serde(default)]
    pub selected_headings: Vec<String>,
    pub html: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DocVisualRecord {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    pub doc_path: String,
    #[serde(default)]
    pub doc_title: String,
    #[serde(default)]
    pub source_hash: String,
    pub updated_at: i64,
    pub active_version_id: String,
    #[serde(default)]
    pub versions: Vec<DocVisualVersion>,
}

fn default_schema_version() -> u32 {
    STORE_SCHEMA_VERSION
}

fn normalize_doc_path(raw: &str) -> String {
    let unified = raw.trim().replace('\\', "/");
    let stripped = unified.trim_start_matches("./").trim_start_matches('/');
    stripped.to_string()
}

fn doc_storage_key(doc_path: &str) -> Result<String, String> {
    let normalized = normalize_doc_path(doc_path);
    if normalized.is_empty() {
        return Err("文档路径无效。".to_string());
    }
    let key_input = normalized.to_lowercase();
    let id = Uuid::new_v5(&Uuid::NAMESPACE_URL, key_input.as_bytes());
    Ok(id.simple().to_string())
}

fn resolve_store_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_data_dir()
        .or_else(|_| app.path().app_local_data_dir())
        .map_err(|error| format!("无法定位文档交互本地存储目录：{error}"))?;
    Ok(root.join(STORE_DIR_NAME))
}

fn record_file_path(store_dir: &Path, doc_path: &str) -> Result<PathBuf, String> {
    let key = doc_storage_key(doc_path)?;
    Ok(store_dir.join(format!("{key}.json")))
}

fn write_bytes_atomically(target: &Path, payload: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "无法确定文档交互存储目录。".to_string())?;
    fs::create_dir_all(parent).map_err(|error| format!("无法创建文档交互目录：{error}"))?;

    let temp_name = format!(
        "{}.{}.tmp",
        target
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("visual.json"),
        Uuid::new_v4().simple()
    );
    let temp_path = parent.join(temp_name);

    {
        let mut file = fs::File::create(&temp_path)
            .map_err(|error| format!("无法创建临时文档交互文件：{error}"))?;
        file.write_all(payload)
            .map_err(|error| format!("无法写入临时文档交互文件：{error}"))?;
        file.sync_all()
            .map_err(|error| format!("无法刷盘临时文档交互文件：{error}"))?;
    }

    if let Err(first_err) = fs::rename(&temp_path, target) {
        std::thread::sleep(std::time::Duration::from_millis(20));
        if let Err(second_err) = fs::rename(&temp_path, target) {
            let _ = fs::remove_file(&temp_path);
            return Err(format!(
                "无法原子保存文档交互视图（{first_err} / {second_err}）"
            ));
        }
    }
    Ok(())
}

pub fn load_record_from_dir(
    store_dir: &Path,
    doc_path: &str,
) -> Result<Option<DocVisualRecord>, String> {
    let path = record_file_path(store_dir, doc_path)?;
    match fs::read(&path) {
        Ok(bytes) => {
            if bytes.is_empty() {
                return Ok(None);
            }
            let record: DocVisualRecord = serde_json::from_slice(&bytes)
                .map_err(|_| "文档交互本地文件损坏。".to_string())?;
            if record.versions.is_empty() {
                return Ok(None);
            }
            Ok(Some(record))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("无法读取文档交互视图：{error}")),
    }
}

pub fn save_record_to_dir(
    store_dir: &Path,
    mut record: DocVisualRecord,
) -> Result<DocVisualRecord, String> {
    let normalized = normalize_doc_path(&record.doc_path);
    if normalized.is_empty() {
        return Err("文档路径不能为空。".to_string());
    }
    record.schema_version = STORE_SCHEMA_VERSION;
    record.doc_path = normalized;
    if record.versions.len() > MAX_VERSIONS_PER_DOC {
        // Keep the newest versions while preserving the active version if present.
        let active_id = record.active_version_id.clone();
        record
            .versions
            .sort_by(|a, b| b.created_at.cmp(&a.created_at));
        let mut kept: Vec<DocVisualVersion> = record
            .versions
            .iter()
            .take(MAX_VERSIONS_PER_DOC)
            .cloned()
            .collect();
        if !kept.iter().any(|v| v.id == active_id) {
            if let Some(active) = record.versions.iter().find(|v| v.id == active_id) {
                if let Some(last) = kept.last_mut() {
                    *last = active.clone();
                }
            }
        }
        record.versions = kept;
    }

    let target = record_file_path(store_dir, &record.doc_path)?;
    let payload = serde_json::to_vec(&record)
        .map_err(|error| format!("无法序列化文档交互视图：{error}"))?;
    write_bytes_atomically(&target, &payload)?;
    Ok(record)
}

fn sanitize_version_segment(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        .take(48)
        .collect();
    if cleaned.is_empty() {
        "v0".to_string()
    } else {
        cleaned
    }
}

fn cleanup_runtime_files_for_key(store_dir: &Path, key: &str, keep_name: Option<&str>) {
    let runtime_dir = store_dir.join(RUNTIME_DIR_NAME);
    let Ok(entries) = fs::read_dir(&runtime_dir) else {
        return;
    };
    let prefix = format!("{key}-");
    let mut matching: Vec<(std::time::SystemTime, PathBuf, String)> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let path = e.path();
            let name = path.file_name()?.to_str()?.to_string();
            if !name.starts_with(&prefix) || !name.ends_with(".html") {
                return None;
            }
            if keep_name == Some(name.as_str()) {
                return None;
            }
            let mtime = e
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
            Some((mtime, path, name))
        })
        .collect();
    matching.sort_by(|a, b| b.0.cmp(&a.0));
    let keep_others = if keep_name.is_some() {
        MAX_RUNTIME_FILES_PER_DOC.saturating_sub(1)
    } else {
        0
    };
    for (_, stale_path, _) in matching.into_iter().skip(keep_others) {
        let _ = fs::remove_file(stale_path);
    }
}

pub fn prepare_runtime_file_in_dir(
    store_dir: &Path,
    doc_path: &str,
    version_id: &str,
    html: &str,
) -> Result<PathBuf, String> {
    let key = doc_storage_key(doc_path)?;
    let ver = sanitize_version_segment(version_id);
    let runtime_dir = store_dir.join(RUNTIME_DIR_NAME);
    fs::create_dir_all(&runtime_dir)
        .map_err(|error| format!("无法创建文档交互运行目录：{error}"))?;
    let file_name = format!("{key}-{ver}.html");
    let target = runtime_dir.join(&file_name);
    write_bytes_atomically(&target, html.as_bytes())?;
    cleanup_runtime_files_for_key(store_dir, &key, Some(&file_name));
    Ok(target)
}

pub fn delete_record_in_dir(store_dir: &Path, doc_path: &str) -> Result<bool, String> {
    if let Ok(key) = doc_storage_key(doc_path) {
        cleanup_runtime_files_for_key(store_dir, &key, None);
    }
    let target = record_file_path(store_dir, doc_path)?;
    match fs::remove_file(&target) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(format!("无法删除文档交互视图：{error}")),
    }
}

pub fn rename_record_in_dir(
    store_dir: &Path,
    old_path: &str,
    new_path: &str,
) -> Result<bool, String> {
    let old_norm = normalize_doc_path(old_path);
    let new_norm = normalize_doc_path(new_path);
    if old_norm.is_empty() || new_norm.is_empty() {
        return Ok(false);
    }
    if old_norm.eq_ignore_ascii_case(&new_norm) {
        return Ok(false);
    }
    let Some(mut record) = load_record_from_dir(store_dir, &old_norm)? else {
        return Ok(false);
    };
    record.doc_path = new_norm.clone();
    save_record_to_dir(store_dir, record)?;
    let _ = delete_record_in_dir(store_dir, &old_norm);
    Ok(true)
}

#[tauri::command(async)]
pub fn doc_visual_load(app: AppHandle, doc_path: String) -> Result<Option<DocVisualRecord>, String> {
    let _guard = store_lock()
        .lock()
        .map_err(|_| "文档交互存储锁异常。".to_string())?;
    let store_dir = resolve_store_dir(&app)?;
    load_record_from_dir(&store_dir, &doc_path)
}

#[tauri::command(async)]
pub fn doc_visual_save(
    app: AppHandle,
    record: DocVisualRecord,
) -> Result<DocVisualRecord, String> {
    let _guard = store_lock()
        .lock()
        .map_err(|_| "文档交互存储锁异常。".to_string())?;
    let store_dir = resolve_store_dir(&app)?;
    save_record_to_dir(&store_dir, record)
}

#[tauri::command(async)]
pub fn doc_visual_delete(app: AppHandle, doc_path: String) -> Result<bool, String> {
    let _guard = store_lock()
        .lock()
        .map_err(|_| "文档交互存储锁异常。".to_string())?;
    let store_dir = resolve_store_dir(&app)?;
    delete_record_in_dir(&store_dir, &doc_path)
}

#[tauri::command(async)]
pub fn doc_visual_rename(
    app: AppHandle,
    old_path: String,
    new_path: String,
) -> Result<bool, String> {
    let _guard = store_lock()
        .lock()
        .map_err(|_| "文档交互存储锁异常。".to_string())?;
    let store_dir = resolve_store_dir(&app)?;
    rename_record_in_dir(&store_dir, &old_path, &new_path)
}

#[tauri::command(async)]
pub fn doc_visual_prepare_runtime_file(
    app: AppHandle,
    doc_path: String,
    version_id: String,
    html: String,
) -> Result<String, String> {
    let _guard = store_lock()
        .lock()
        .map_err(|_| "文档交互存储锁异常。".to_string())?;
    let store_dir = resolve_store_dir(&app)?;
    let target = prepare_runtime_file_in_dir(&store_dir, &doc_path, &version_id, &html)?;
    let runtime_dir = store_dir.join(RUNTIME_DIR_NAME);
    app.asset_protocol_scope()
        .allow_directory(&runtime_dir, true)
        .map_err(|error| format!("无法授权读取文档交互运行时文件：{error}"))?;
    Ok(target.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "seamind-doc-visual-test-{tag}-{}",
            Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn sample_record(doc_path: &str) -> DocVisualRecord {
        DocVisualRecord {
            schema_version: 1,
            doc_path: doc_path.to_string(),
            doc_title: "For循环".to_string(),
            source_hash: "abc123".to_string(),
            updated_at: 1798446000000,
            active_version_id: "v1".to_string(),
            versions: vec![DocVisualVersion {
                id: "v1".to_string(),
                created_at: 1798446000000,
                engine: "sandbox-html".to_string(),
                preset: "stepper".to_string(),
                provider_kind: "cli".to_string(),
                provider_id: "agy".to_string(),
                model_id: "gemini-2.5-pro".to_string(),
                title: "For循环步进演练".to_string(),
                summary: "交互演示 range 与 for...else".to_string(),
                instruction: "重点演示 break 与 for...else".to_string(),
                selected_headings: vec![],
                html: "<!doctype html><html><body>ok</body></html>".to_string(),
            }],
        }
    }

    #[test]
    fn saves_loads_renames_and_deletes_doc_visuals_atomically() {
        let dir = temp_dir("lifecycle");
        let saved =
            save_record_to_dir(&dir, sample_record("python技术积累\\For循环.md")).expect("save");
        assert_eq!(saved.doc_path, "python技术积累/For循环.md");

        let loaded = load_record_from_dir(&dir, "./python技术积累/For循环.md")
            .expect("load")
            .expect("should exist");
        assert_eq!(loaded.active_version_id, "v1");
        assert_eq!(loaded.versions.len(), 1);

        let moved = rename_record_in_dir(
            &dir,
            "python技术积累/For循环.md",
            "python技术积累/Python_For循环.md",
        )
        .expect("rename");
        assert!(moved);
        assert!(load_record_from_dir(&dir, "python技术积累/For循环.md")
            .unwrap()
            .is_none());
        let after_rename = load_record_from_dir(&dir, "python技术积累/Python_For循环.md")
            .unwrap()
            .expect("moved record");
        assert_eq!(after_rename.doc_path, "python技术积累/Python_For循环.md");

        let deleted = delete_record_in_dir(&dir, "python技术积累/Python_For循环.md").unwrap();
        assert!(deleted);
        assert!(
            load_record_from_dir(&dir, "python技术积累/Python_For循环.md")
                .unwrap()
                .is_none()
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn prepares_and_prunes_runtime_html_files_per_document() {
        let dir = temp_dir("runtime-html");
        let doc = "python技术积累/For循环.md";
        let p1 = prepare_runtime_file_in_dir(&dir, doc, "v1", "<!doctype html><html><body>1</body></html>").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(12));
        let p2 = prepare_runtime_file_in_dir(&dir, doc, "v2", "<!doctype html><html><body>2</body></html>").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(12));
        let p3 = prepare_runtime_file_in_dir(&dir, doc, "v3", "<!doctype html><html><body>3</body></html>").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(12));
        let p4 = prepare_runtime_file_in_dir(&dir, doc, "v4", "<!doctype html><html><body>4</body></html>").unwrap();

        assert!(p4.is_file());
        assert_eq!(fs::read_to_string(&p4).unwrap(), "<!doctype html><html><body>4</body></html>");
        // Oldest runtime file beyond MAX_RUNTIME_FILES_PER_DOC (3) should be pruned
        assert!(!p1.exists());
        assert!(p2.exists() && p3.exists());

        let _ = delete_record_in_dir(&dir, doc);
        assert!(!p4.exists());

        let _ = fs::remove_dir_all(&dir);
    }
}
