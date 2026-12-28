use ignore::WalkBuilder;
use notify::Watcher;
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{mpsc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

struct IdeWatcherSlot {
    root: PathBuf,
    _watcher: notify::RecommendedWatcher,
}

static IDE_FS_WATCHER: OnceLock<Mutex<Option<IdeWatcherSlot>>> = OnceLock::new();

fn ide_watcher_mutex() -> &'static Mutex<Option<IdeWatcherSlot>> {
    IDE_FS_WATCHER.get_or_init(|| Mutex::new(None))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeWorkspaceFsEvent {
    pub root: String,
    pub exists: bool,
}

const MAX_IDE_FILE_BYTES: u64 = 4 * 1024 * 1024;
const DEFAULT_FILE_INDEX_LIMIT: usize = 8000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeDirEntry {
    pub name: String,
    pub relative_path: String,
    pub is_dir: bool,
    pub size: u64,
    pub is_hidden: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeFileContent {
    pub relative_path: String,
    pub content: String,
    pub size: u64,
    pub line_count: usize,
    pub is_binary: bool,
    pub truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeFileIndexResult {
    pub files: Vec<String>,
    pub truncated: bool,
}

pub(crate) fn canonical_root(root: &str) -> Result<PathBuf, String> {
    let trimmed = root.trim();
    if trimmed.is_empty() {
        return Err("请选择有效的项目目录。".into());
    }
    let canon = fs::canonicalize(trimmed).map_err(|e| format!("无法打开项目目录：{e}"))?;
    if !canon.is_dir() {
        return Err("所选路径不是有效目录。".into());
    }
    Ok(canon)
}

pub(crate) fn safe_relative_join(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let clean = relative.replace('\\', "/");
    let rel_path = Path::new(clean.trim_start_matches('/'));
    for comp in rel_path.components() {
        if !matches!(comp, Component::Normal(_)) {
            return Err("相对路径包含非法片段。".into());
        }
    }
    Ok(root.join(rel_path))
}

pub(crate) fn resolve_existing(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let joined = safe_relative_join(root, relative)?;
    let canon = fs::canonicalize(&joined).map_err(|e| format!("找不到目标路径：{e}"))?;
    if !canon.starts_with(root) {
        return Err("路径越界：目标不在项目根目录内。".into());
    }
    Ok(canon)
}

pub(crate) fn to_unix_relative(root: &Path, full: &Path) -> String {
    full.strip_prefix(root)
        .unwrap_or(full)
        .to_string_lossy()
        .replace('\\', "/")
}

fn is_low_priority_dir(name: &str) -> bool {
    matches!(
        name,
        ".git"
            | "node_modules"
            | "__pycache__"
            | ".pytest_cache"
            | ".mypy_cache"
            | ".ruff_cache"
            | "target"
            | ".venv"
            | "venv"
            | ".ipynb_checkpoints"
            | "dist"
            | "build"
    )
}

pub(crate) async fn run_blocking<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("后台任务执行中断：{e}"))?
}

#[tauri::command]
pub async fn ide_list_dir(
    root: String,
    relative_dir: Option<String>,
) -> Result<Vec<IdeDirEntry>, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let target_dir = match relative_dir {
            Some(rel) if !rel.trim().is_empty() => resolve_existing(&root_path, &rel)?,
            _ => root_path.clone(),
        };
        if !target_dir.is_dir() {
            return Err("目标路径不是目录。".into());
        }

        let mut entries = Vec::new();
        let rd = fs::read_dir(&target_dir).map_err(|e| format!("读取目录失败：{e}"))?;
        for item in rd.flatten() {
            let path = item.path();
            let name = item.file_name().to_string_lossy().to_string();
            if name == ".git" {
                continue;
            }
            let meta = match item.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };
            let is_dir = meta.is_dir();
            let size = if is_dir { 0 } else { meta.len() };
            let is_hidden = name.starts_with('.') || is_low_priority_dir(&name);
            let relative_path = to_unix_relative(&root_path, &path);
            entries.push(IdeDirEntry {
                name,
                relative_path,
                is_dir,
                size,
                is_hidden,
            });
        }

        entries.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(entries)
    })
    .await
}

#[tauri::command]
pub async fn ide_list_all_files(
    root: String,
    limit: Option<usize>,
) -> Result<IdeFileIndexResult, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let cap = limit.unwrap_or(DEFAULT_FILE_INDEX_LIMIT).clamp(100, 20000);
        let mut files = Vec::new();
        let mut truncated = false;

        let walker = WalkBuilder::new(&root_path)
            .hidden(false)
            .git_ignore(true)
            .git_global(true)
            .git_exclude(true)
            .filter_entry(|entry| {
                let name = entry.file_name().to_string_lossy();
                if entry.depth() > 0 && name == ".git" {
                    return false;
                }
                if entry.file_type().map(|t| t.is_dir()).unwrap_or(false)
                    && matches!(
                        name.as_ref(),
                        "node_modules"
                            | "__pycache__"
                            | "target"
                            | ".venv"
                            | "venv"
                            | ".ruff_cache"
                    )
                {
                    return false;
                }
                true
            })
            .build();

        for entry in walker.flatten() {
            if entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
                if files.len() >= cap {
                    truncated = true;
                    break;
                }
                files.push(to_unix_relative(&root_path, entry.path()));
            }
        }

        files.sort();
        Ok(IdeFileIndexResult { files, truncated })
    })
    .await
}

#[tauri::command]
pub async fn ide_read_file(root: String, relative_path: String) -> Result<IdeFileContent, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let file_path = resolve_existing(&root_path, &relative_path)?;
        if !file_path.is_file() {
            return Err("目标路径不是普通文件。".into());
        }
        let meta = fs::metadata(&file_path).map_err(|e| format!("读取文件信息失败：{e}"))?;
        let size = meta.len();
        let truncated = size > MAX_IDE_FILE_BYTES;

        let bytes = if truncated {
            use std::io::Read;
            let mut f = fs::File::open(&file_path).map_err(|e| format!("打开文件失败：{e}"))?;
            let mut buf = vec![0u8; MAX_IDE_FILE_BYTES as usize];
            let n = f.read(&mut buf).map_err(|e| format!("读取文件失败：{e}"))?;
            buf.truncate(n);
            buf
        } else {
            fs::read(&file_path).map_err(|e| format!("读取文件失败：{e}"))?
        };

        let sample_len = bytes.len().min(4096);
        let is_binary = bytes[..sample_len].contains(&0u8);
        if is_binary {
            return Ok(IdeFileContent {
                relative_path: to_unix_relative(&root_path, &file_path),
                content: String::new(),
                size,
                line_count: 0,
                is_binary: true,
                truncated,
            });
        }

        let content = String::from_utf8_lossy(&bytes).into_owned();
        let line_count = content.lines().count().max(1);

        Ok(IdeFileContent {
            relative_path: to_unix_relative(&root_path, &file_path),
            content,
            size,
            line_count,
            is_binary: false,
            truncated,
        })
    })
    .await
}

#[tauri::command]
pub async fn ide_write_file(
    root: String,
    relative_path: String,
    content: String,
) -> Result<u64, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let target = safe_relative_join(&root_path, &relative_path)?;
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败：{e}"))?;
            let canon_parent =
                fs::canonicalize(parent).map_err(|e| format!("校验目录失败：{e}"))?;
            if !canon_parent.starts_with(&root_path) {
                return Err("路径越界：禁止写入项目目录之外。".into());
            }
        }
        fs::write(&target, content.as_bytes()).map_err(|e| format!("保存文件失败：{e}"))?;
        Ok(content.len() as u64)
    })
    .await
}

#[tauri::command]
pub async fn ide_create_entry(
    root: String,
    relative_path: String,
    is_dir: bool,
    initial_content: Option<String>,
) -> Result<String, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let target = safe_relative_join(&root_path, &relative_path)?;
        if target.exists() {
            return Err("同名文件或目录已存在。".into());
        }
        // Check the nearest existing ancestor before creating any missing folders.
        if let Some(parent) = target.parent() {
            let ancestor = parent
                .ancestors()
                .find(|dir| dir.exists())
                .ok_or("无法定位父目录")?;
            if !fs::canonicalize(ancestor)
                .map_err(|e| e.to_string())?
                .starts_with(&root_path)
            {
                return Err("禁止在项目目录外创建文件。".into());
            }
        }
        if is_dir {
            fs::create_dir_all(&target).map_err(|e| format!("新建目录失败：{e}"))?;
        } else {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败：{e}"))?;
            }
            use std::io::Write;
            let mut file = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&target)
                .map_err(|e| format!("新建文件失败：{e}"))?;
            if let Some(content) = initial_content {
                file.write_all(content.as_bytes())
                    .map_err(|e| format!("写入新文件失败：{e}"))?;
            }
        }
        Ok(to_unix_relative(&root_path, &target))
    })
    .await
}

#[tauri::command]
pub async fn ide_rename_entry(
    root: String,
    from_relative: String,
    to_relative: String,
) -> Result<String, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let from_path = resolve_existing(&root_path, &from_relative)?;
        let to_path = safe_relative_join(&root_path, &to_relative)?;
        if to_path.exists() {
            return Err("目标名称已存在。".into());
        }
        if let Some(parent) = to_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败：{e}"))?;
        }
        fs::rename(&from_path, &to_path).map_err(|e| format!("重命名失败：{e}"))?;
        Ok(to_unix_relative(&root_path, &to_path))
    })
    .await
}

#[tauri::command]
pub async fn ide_delete_entry(root: String, relative_path: String) -> Result<(), String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let target = resolve_existing(&root_path, &relative_path)?;
        if target == root_path {
            return Err("不能删除项目根目录。".into());
        }
        if target.is_dir() {
            fs::remove_dir_all(&target).map_err(|e| format!("删除目录失败：{e}"))?;
        } else {
            fs::remove_file(&target).map_err(|e| format!("删除文件失败：{e}"))?;
        }
        Ok(())
    })
    .await
}

fn should_ignore_fs_event(event: &notify::Event) -> bool {
    if event.paths.is_empty() {
        return false;
    }
    event.paths.iter().all(|p| {
        p.components().any(|c| {
            let name = c.as_os_str().to_string_lossy();
            is_low_priority_dir(&name)
        })
    })
}

pub(crate) fn filter_existing_dirs(paths: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut alive = Vec::new();
    for raw in paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let key = if cfg!(windows) {
            trimmed.replace('/', "\\").to_lowercase()
        } else {
            trimmed.to_string()
        };
        if !seen.insert(key) {
            continue;
        }
        if Path::new(trimmed).is_dir() {
            alive.push(trimmed.to_string());
        }
    }
    alive
}

#[tauri::command]
pub async fn ide_prune_existing_dirs(paths: Vec<String>) -> Result<Vec<String>, String> {
    run_blocking(move || Ok(filter_existing_dirs(paths))).await
}

#[tauri::command]
pub async fn ide_watch_workspace(app: AppHandle, root: String) -> Result<(), String> {
    let root_path = canonical_root(&root)?;
    let root_display = root.trim().to_string();

    let (tx, rx) = mpsc::channel::<()>();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(event) = res {
            if !should_ignore_fs_event(&event) {
                let _ = tx.send(());
            }
        }
    })
    .map_err(|e| format!("无法初始化工程目录监听：{e}"))?;

    watcher
        .watch(&root_path, notify::RecursiveMode::Recursive)
        .map_err(|e| format!("无法监听工程目录：{e}"))?;

    {
        let mut guard = ide_watcher_mutex()
            .lock()
            .map_err(|_| "工程目录监听状态异常。".to_string())?;
        *guard = Some(IdeWatcherSlot {
            root: root_path.clone(),
            _watcher: watcher,
        });
    }

    let watch_root = root_path.clone();
    thread::spawn(move || {
        while rx.recv().is_ok() {
            loop {
                match rx.recv_timeout(Duration::from_millis(300)) {
                    Ok(()) => continue,
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            let still_active = ide_watcher_mutex()
                .lock()
                .ok()
                .and_then(|g| g.as_ref().map(|slot| slot.root == watch_root))
                .unwrap_or(false);
            if !still_active {
                return;
            }
            let exists = watch_root.is_dir();
            let _ = app.emit(
                "ide-workspace-fs-changed",
                IdeWorkspaceFsEvent {
                    root: root_display.clone(),
                    exists,
                },
            );
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn ide_unwatch_workspace() -> Result<(), String> {
    if let Ok(mut guard) = ide_watcher_mutex().lock() {
        *guard = None;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prunes_missing_and_duplicate_project_dirs() {
        let existing = std::env::temp_dir().to_string_lossy().into_owned();
        let missing = std::env::temp_dir()
            .join("seamind-nonexistent-dir-999999")
            .to_string_lossy()
            .into_owned();
        let out = filter_existing_dirs(vec![existing.clone(), missing, existing.clone()]);
        assert_eq!(out, vec![existing]);
    }
}
