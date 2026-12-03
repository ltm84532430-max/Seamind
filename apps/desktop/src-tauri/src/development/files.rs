use super::{checkout, data_dir, path_text};
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Manager};

pub(super) const MAX_SOURCE_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevelopmentLocations {
    reference_root: String,
    desktop: Option<String>,
    local_python: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevelopmentEntry {
    name: String,
    path: String,
    directory: bool,
    size: u64,
}

#[derive(Serialize)]
pub struct DevelopmentListing {
    entries: Vec<DevelopmentEntry>,
    truncated: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum DevelopmentSource {
    File {
        root: String,
        path: String,
    },
    Editor {
        name: String,
        text: String,
        cwd: Option<String>,
    },
}

pub(super) fn reference_root(app: &AppHandle) -> Result<PathBuf, String> {
    let path = match checkout() {
        Some(root) => root.join("参考文件夹"),
        None => data_dir(app)?.join("参考文件夹"),
    };
    fs::create_dir_all(&path).map_err(|err| err.to_string())?;
    Ok(path)
}

#[tauri::command]
pub fn development_locations(app: AppHandle) -> Result<DevelopmentLocations, String> {
    let local_python = checkout()
        .map(|root| {
            root.join(".seamind/development-python")
                .join(if cfg!(windows) {
                    "Scripts/python.exe"
                } else {
                    "bin/python"
                })
        })
        .filter(|path| path.is_file());
    Ok(DevelopmentLocations {
        reference_root: path_text(&reference_root(&app)?),
        desktop: app.path().desktop_dir().ok().as_deref().map(path_text),
        local_python: local_python.as_deref().map(path_text),
    })
}

pub(super) fn resolve_source(root: &str, relative: &str) -> Result<PathBuf, String> {
    let root = fs::canonicalize(root).map_err(|err| err.to_string())?;
    if !root.is_dir() {
        return Err("请选择有效的代码目录。".into());
    }
    if Path::new(relative)
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err("相对路径无效。".into());
    }
    let target = fs::canonicalize(root.join(relative)).map_err(|err| err.to_string())?;
    if !target.starts_with(root) {
        return Err("文件位于所选目录之外。".into());
    }
    Ok(target)
}

pub(super) fn is_code(path: &Path) -> bool {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    if name.starts_with('.') || name.eq_ignore_ascii_case("secrets.toml") {
        return false;
    }
    let ext = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    matches!(name, "Dockerfile" | "Makefile" | "LICENSE" | "Justfile")
        || matches!(
            ext.as_str(),
            "py" | "pyi"
                | "js"
                | "mjs"
                | "cjs"
                | "jsx"
                | "ts"
                | "tsx"
                | "rs"
                | "go"
                | "java"
                | "kt"
                | "cs"
                | "c"
                | "cc"
                | "cpp"
                | "h"
                | "hpp"
                | "sql"
                | "r"
                | "rb"
                | "sh"
                | "ps1"
                | "lua"
                | "zig"
                | "swift"
                | "php"
                | "vue"
                | "svelte"
                | "html"
                | "css"
                | "scss"
                | "md"
                | "txt"
                | "json"
                | "toml"
                | "yml"
                | "yaml"
                | "xml"
                | "ipynb"
        )
}

#[tauri::command]
pub async fn development_list_files(
    root: String,
    directory: String,
) -> Result<DevelopmentListing, String> {
    tauri::async_runtime::spawn_blocking(move || list_files(&root, &directory))
        .await
        .map_err(|err| err.to_string())?
}

fn list_files(root: &str, directory: &str) -> Result<DevelopmentListing, String> {
    let mut entries = Vec::new();
    for entry in fs::read_dir(resolve_source(root, directory)?)
        .map_err(|err| err.to_string())?
        .flatten()
    {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if name.starts_with('.')
            || kind.is_symlink()
            || matches!(
                name.as_str(),
                "node_modules" | "__pycache__" | "target" | "dist" | "venv"
            )
        {
            continue;
        }
        if !kind.is_dir() && (!kind.is_file() || !is_code(&entry.path())) {
            continue;
        }
        entries.push(DevelopmentEntry {
            path: if directory.is_empty() {
                name.clone()
            } else {
                format!("{directory}/{name}")
            },
            name,
            directory: kind.is_dir(),
            size: if kind.is_file() {
                entry.metadata().map(|meta| meta.len()).unwrap_or_default()
            } else {
                0
            },
        });
    }
    entries.sort_by(|left, right| {
        right
            .directory
            .cmp(&left.directory)
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    let truncated = entries.len() > 1500;
    entries.truncate(1500);
    Ok(DevelopmentListing { entries, truncated })
}

pub(super) fn read_bounded(path: &Path, limit: u64) -> Result<String, String> {
    let file = fs::File::open(path).map_err(|err| err.to_string())?;
    let meta = file.metadata().map_err(|err| err.to_string())?;
    if !meta.is_file() || meta.len() > limit {
        return Err(format!(
            "只能读取不超过 {} MiB 的普通文件。",
            limit / 1024 / 1024
        ));
    }
    let mut data = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut data)
        .map_err(|err| err.to_string())?;
    if data.len() as u64 > limit {
        return Err("文件超过大小上限。".into());
    }
    if data.contains(&0) {
        return Err("文件不是 UTF-8 文本。".into());
    }
    String::from_utf8(data).map_err(|_| "文件不是 UTF-8 文本。".into())
}

#[tauri::command]
pub async fn development_read_file(root: String, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let source = resolve_source(&root, &path)?;
        if !is_code(&source) {
            return Err("请选择受支持的代码或文本文件。".into());
        }
        read_bounded(&source, MAX_SOURCE_BYTES)
    })
    .await
    .map_err(|err| err.to_string())?
}

fn validate_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit());
    if name.is_empty()
        || name.starts_with('.')
        || name.ends_with('.')
        || name.chars().count() > 120
        || reserved
        || name
            .chars()
            .any(|ch| ch.is_control() || "<>:\"/\\|?*".contains(ch))
    {
        return Err("名称无效，请使用普通文件名或文件夹名。".into());
    }
    Ok(name)
}

#[tauri::command]
pub fn development_create_category(app: AppHandle, name: String) -> Result<(), String> {
    let name = validate_name(&name)?;
    fs::create_dir(reference_root(&app)?.join(name)).map_err(|err| err.to_string())
}

fn save_copy(directory: &Path, name: &str, data: &[u8]) -> Result<String, String> {
    let name = validate_name(name)?;
    let path = Path::new(name);
    let stem = path
        .file_stem()
        .and_then(|part| part.to_str())
        .unwrap_or(name);
    let extension = path
        .extension()
        .and_then(|part| part.to_str())
        .map(|ext| format!(".{ext}"))
        .unwrap_or_default();
    for number in 1..=1000 {
        let filename = if number == 1 {
            name.to_owned()
        } else {
            format!("{stem} ({number}){extension}")
        };
        let path = directory.join(&filename);
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                let result = file.write_all(data).and_then(|_| file.sync_all());
                drop(file);
                if let Err(err) = result {
                    let _ = fs::remove_file(path);
                    return Err(err.to_string());
                }
                return Ok(filename);
            }
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err.to_string()),
        }
    }
    Err("同名文件过多，请选择其他分类。".into())
}

#[tauri::command]
pub async fn development_copy_reference(
    app: AppHandle,
    category: String,
    source: DevelopmentSource,
    move_existing: bool,
) -> Result<String, String> {
    let root = path_text(&reference_root(&app)?);
    tauri::async_runtime::spawn_blocking(move || {
        let destination = resolve_source(&root, validate_name(&category)?)?;
        if !destination.is_dir() {
            return Err("请选择有效的参考分类。".into());
        }
        let (name, data, original) = match source {
            DevelopmentSource::File {
                root: source_root,
                path,
            } => {
                let file = resolve_source(&source_root, &path)?;
                if !is_code(&file) {
                    return Err("请选择受支持的代码文件。".into());
                }
                if move_existing
                    && (!file.starts_with(fs::canonicalize(&root).map_err(|err| err.to_string())?)
                        || file.parent() == Some(&destination))
                {
                    return Err("请选择另一个参考分类。".into());
                }
                let data = read_bounded(&file, MAX_SOURCE_BYTES)?;
                let name = file
                    .file_name()
                    .and_then(|name| name.to_str())
                    .ok_or("文件名无效。")?
                    .to_owned();
                (name, data, move_existing.then_some(file))
            }
            DevelopmentSource::Editor { name, text, .. } => {
                if move_existing
                    || !is_code(Path::new(&name))
                    || text.len() as u64 > MAX_SOURCE_BYTES
                {
                    return Err("编辑器内容或文件名无效。".into());
                }
                (name, text, None)
            }
        };
        let filename = save_copy(&destination, &name, data.as_bytes())?;
        if let Some(original) = original {
            if let Err(err) = fs::remove_file(original) {
                let _ = fs::remove_file(destination.join(&filename));
                return Err(err.to_string());
            }
        }
        Ok(format!("{category}/{filename}"))
    })
    .await
    .map_err(|err| err.to_string())?
}
