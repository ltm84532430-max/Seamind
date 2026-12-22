//! Rust Tauri bridge for Seamind's Python-powered Bilibili video source engine.
//!
//! Spawns `scripts/bilibili_service.py` asynchronously via `tokio::process::Command` with UTF-8
//! JSON I/O and persists user-authorized Bilibili login cookies in `<app_local_data_dir>/bilibili_session.json`.

use crate::player_store as store;
use serde::Deserialize;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tokio::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const EMBEDDED_SCRIPT: &str = include_str!("../../scripts/bilibili_service.py");
const SESSION_FILE: &str = "bilibili_session.json";
const SCRIPT_TIMEOUT: Duration = Duration::from_secs(30);

static PYTHON_EXE: OnceLock<PathBuf> = OnceLock::new();

#[derive(Debug, Deserialize)]
struct PythonReply {
    ok: bool,
    data: Option<Value>,
    error: Option<PythonError>,
}

#[derive(Debug, Deserialize)]
struct PythonError {
    #[allow(dead_code)]
    code: Option<String>,
    message: Option<String>,
}

fn probe_python_candidate(candidate: &PathBuf) -> bool {
    let mut cmd = std::process::Command::new(candidate);
    cmd.arg("--version")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    match cmd.output() {
        Ok(out) if out.status.success() => {
            let combined = format!(
                "{}{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            combined.contains("Python 3.")
        }
        _ => false,
    }
}

fn find_python_executable() -> Result<PathBuf, String> {
    if let Some(cached) = PYTHON_EXE.get() {
        return Ok(cached.clone());
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(env_py) = std::env::var_os("SEAMIND_PYTHON") {
        candidates.push(PathBuf::from(env_py));
    }
    for name in ["python", "python3"] {
        candidates.push(PathBuf::from(name));
    }

    #[cfg(windows)]
    {
        if let Some(home) = std::env::var_os("USERPROFILE") {
            let home = PathBuf::from(home);
            candidates.push(home.join("anaconda3").join("python.exe"));
            candidates.push(home.join("miniconda3").join("python.exe"));
        }
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let py_root = PathBuf::from(local).join("Programs").join("Python");
            if let Ok(entries) = std::fs::read_dir(&py_root) {
                for entry in entries.flatten() {
                    let exe = entry.path().join("python.exe");
                    if exe.is_file() {
                        candidates.push(exe);
                    }
                }
            }
        }
    }

    for candidate in candidates {
        if probe_python_candidate(&candidate) {
            let _ = PYTHON_EXE.set(candidate.clone());
            return Ok(candidate);
        }
    }

    Err("未找到可用的 Python 3 环境。请安装 Python 3（或设置环境变量 SEAMIND_PYTHON）后重试。".to_string())
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("无法定位应用数据目录：{error}"))?;
    std::fs::create_dir_all(&dir)
        .map_err(|error| format!("无法创建应用数据目录：{error}"))?;
    Ok(dir)
}

fn session_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join(SESSION_FILE))
}

fn script_path(app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(debug_assertions)]
    {
        let dev_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("scripts")
            .join("bilibili_service.py");
        if dev_path.is_file() {
            return Ok(dev_path);
        }
    }

    let dir = data_dir(app)?.join("scripts");
    std::fs::create_dir_all(&dir)
        .map_err(|error| format!("无法创建脚本缓存目录：{error}"))?;
    let target = dir.join("bilibili_service.py");
    let needs_write = match std::fs::read_to_string(&target) {
        Ok(existing) => existing != EMBEDDED_SCRIPT,
        Err(_) => true,
    };
    if needs_write {
        std::fs::write(&target, EMBEDDED_SCRIPT)
            .map_err(|error| format!("无法写入 Bilibili Python 脚本：{error}"))?;
    }
    Ok(target)
}

async fn run_python(app: &AppHandle, args: &[String]) -> Result<Value, String> {
    let python = find_python_executable()?;
    let script = script_path(app)?;
    let session = session_path(app)?;

    let mut cmd = Command::new(&python);
    cmd.arg(&script)
        .arg("--session")
        .arg(&session)
        .args(args)
        .env("PYTHONUTF8", "1")
        .env("PYTHONIOENCODING", "utf-8")
        // Bilibili 走国内直连，强制剥离代理环境变量避免误走海外代理导致风控或卡顿
        .env_remove("HTTP_PROXY")
        .env_remove("HTTPS_PROXY")
        .env_remove("ALL_PROXY")
        .env_remove("http_proxy")
        .env_remove("https_proxy")
        .env_remove("all_proxy")
        .env("NO_PROXY", "*")
        .env("no_proxy", "*")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);

    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = tokio::time::timeout(SCRIPT_TIMEOUT, cmd.output())
        .await
        .map_err(|_| "Bilibili Python 服务响应超时，请稍后重试。".to_string())?
        .map_err(|error| format!("无法启动 Bilibili Python 服务：{error}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if stdout.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "Bilibili Python 服务未返回数据。".to_string()
        } else {
            format!("Bilibili Python 服务异常：{stderr}")
        });
    }

    let reply: PythonReply = serde_json::from_str(&stdout).map_err(|error| {
        format!("无法解析 Bilibili Python 服务返回的数据：{error}")
    })?;

    if reply.ok {
        reply
            .data
            .ok_or_else(|| "Bilibili Python 服务返回空结果。".to_string())
    } else {
        let msg = reply
            .error
            .and_then(|err| err.message)
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| "Bilibili 请求失败。".to_string());
        Err(msg)
    }
}

// ---- Tauri commands -----------------------------------------------------------------------------

#[tauri::command]
pub async fn bilibili_auth_status(app: AppHandle) -> Result<Value, String> {
    run_python(&app, &["auth-status".to_string()]).await
}

#[tauri::command]
pub async fn bilibili_auth_qr_generate(app: AppHandle) -> Result<Value, String> {
    run_python(&app, &["auth-qr-generate".to_string()]).await
}

#[tauri::command]
pub async fn bilibili_auth_qr_poll(app: AppHandle, qrcode_key: String) -> Result<Value, String> {
    if qrcode_key.trim().is_empty() || qrcode_key.len() > 128 {
        return Err("无效的二维码令牌。".to_string());
    }
    run_python(
        &app,
        &[
            "auth-qr-poll".to_string(),
            "--qrcode-key".to_string(),
            qrcode_key,
        ],
    )
    .await
}

#[tauri::command]
pub async fn bilibili_auth_logout(app: AppHandle) -> Result<Value, String> {
    run_python(&app, &["auth-logout".to_string()]).await
}

#[tauri::command]
pub async fn bilibili_resolve_url(app: AppHandle, url: String) -> Result<Value, String> {
    if url.trim().is_empty() || url.len() > 2048 {
        return Err("无效的 Bilibili 链接。".to_string());
    }
    run_python(
        &app,
        &["resolve-url".to_string(), "--url".to_string(), url],
    )
    .await
}

#[tauri::command]
pub async fn bilibili_video_info(
    app: AppHandle,
    bvid: String,
    page: Option<u32>,
) -> Result<Value, String> {
    let mut args = vec!["video-info".to_string(), "--bvid".to_string(), bvid];
    if let Some(p) = page {
        args.push("--page".to_string());
        args.push(p.max(1).to_string());
    }
    run_python(&app, &args).await
}

#[tauri::command]
pub async fn bilibili_resolve_playback(
    app: AppHandle,
    bvid: String,
    cid: Option<u64>,
    page: Option<u32>,
    qn: Option<u32>,
) -> Result<Value, String> {
    let mut args = vec!["playurl".to_string(), "--bvid".to_string(), bvid];
    if let Some(c) = cid {
        args.push("--cid".to_string());
        args.push(c.to_string());
    }
    if let Some(p) = page {
        args.push("--page".to_string());
        args.push(p.max(1).to_string());
    }
    if let Some(q) = qn {
        args.push("--qn".to_string());
        args.push(q.to_string());
    }
    run_python(&app, &args).await
}

#[tauri::command]
pub async fn bilibili_subtitles_list(
    app: AppHandle,
    bvid: String,
    cid: Option<u64>,
    page: Option<u32>,
) -> Result<Value, String> {
    let mut args = vec!["subtitles".to_string(), "--bvid".to_string(), bvid];
    if let Some(c) = cid {
        args.push("--cid".to_string());
        args.push(c.to_string());
    }
    if let Some(p) = page {
        args.push("--page".to_string());
        args.push(p.max(1).to_string());
    }
    run_python(&app, &args).await
}

#[tauri::command]
pub async fn bilibili_subtitle_fetch(app: AppHandle, url: String) -> Result<Value, String> {
    run_python(
        &app,
        &["subtitle-fetch".to_string(), "--url".to_string(), url],
    )
    .await
}

#[tauri::command]
pub async fn bilibili_channel_videos(
    app: AppHandle,
    mid: String,
    page: Option<u32>,
    page_size: Option<u32>,
) -> Result<Value, String> {
    let mut args = vec!["channel-videos".to_string(), "--mid".to_string(), mid];
    if let Some(p) = page {
        args.push("--page".to_string());
        args.push(p.max(1).to_string());
    }
    if let Some(ps) = page_size {
        args.push("--page-size".to_string());
        args.push(ps.clamp(1, 50).to_string());
    }
    run_python(&app, &args).await
}

#[tauri::command]
pub async fn bilibili_channel_collections(
    app: AppHandle,
    mid: String,
    page: Option<u32>,
    page_size: Option<u32>,
) -> Result<Value, String> {
    let mut args = vec!["channel-collections".to_string(), "--mid".to_string(), mid];
    if let Some(p) = page {
        args.push("--page".to_string());
        args.push(p.max(1).to_string());
    }
    if let Some(ps) = page_size {
        args.push("--page-size".to_string());
        args.push(ps.clamp(1, 30).to_string());
    }
    run_python(&app, &args).await
}

#[tauri::command]
pub async fn bilibili_collection_videos(
    app: AppHandle,
    kind: String,
    id: String,
    mid: Option<String>,
) -> Result<Value, String> {
    let mut args = vec![
        "collection".to_string(),
        "--kind".to_string(),
        kind,
        "--id".to_string(),
        id,
    ];
    if let Some(m) = mid {
        if !m.trim().is_empty() {
            args.push("--mid".to_string());
            args.push(m);
        }
    }
    run_python(&app, &args).await
}

#[tauri::command]
pub async fn bilibili_followings(
    app: AppHandle,
    max_items: Option<u32>,
) -> Result<Value, String> {
    let mut args = vec!["followings".to_string()];
    if let Some(limit) = max_items {
        args.push("--max-items".to_string());
        args.push(limit.clamp(1, 500).to_string());
    }
    run_python(&app, &args).await
}

#[tauri::command]
pub async fn bilibili_comments(
    app: AppHandle,
    bvid: Option<String>,
    aid: Option<u64>,
    mode: Option<String>,
    cursor: Option<String>,
) -> Result<Value, String> {
    let mut args = vec!["comments".to_string()];
    if let Some(bv) = bvid.filter(|s| !s.trim().is_empty()) {
        args.push("--bvid".to_string());
        args.push(bv);
    }
    if let Some(a) = aid.filter(|&v| v > 0) {
        args.push("--aid".to_string());
        args.push(a.to_string());
    }
    let normalized_mode = match mode.as_deref() {
        Some("latest") => "latest",
        _ => "hot",
    };
    args.push("--mode".to_string());
    args.push(normalized_mode.to_string());
    if let Some(c) = cursor.filter(|s| !s.is_empty()) {
        args.push("--cursor".to_string());
        args.push(c);
    }
    run_python(&app, &args).await
}

#[tauri::command]
pub async fn bilibili_comment_replies(
    app: AppHandle,
    aid: u64,
    root: String,
    page: Option<u32>,
    page_size: Option<u32>,
    up_mid: Option<String>,
) -> Result<Value, String> {
    if aid == 0 || root.trim().is_empty() || !root.trim().chars().all(|c| c.is_ascii_digit()) {
        return Err("无效的评论区参数。".to_string());
    }
    let mut args = vec![
        "comment-replies".to_string(),
        "--aid".to_string(),
        aid.to_string(),
        "--root".to_string(),
        root.trim().to_string(),
    ];
    if let Some(p) = page {
        args.push("--page".to_string());
        args.push(p.max(1).to_string());
    }
    if let Some(ps) = page_size {
        args.push("--page-size".to_string());
        args.push(ps.clamp(1, 20).to_string());
    }
    if let Some(mid) = up_mid.filter(|s| !s.trim().is_empty()) {
        args.push("--up-mid".to_string());
        args.push(mid.trim().to_string());
    }
    run_python(&app, &args).await
}

#[tauri::command]
pub async fn bilibili_search_videos(
    app: AppHandle,
    keyword: String,
    page: Option<u32>,
    page_size: Option<u32>,
    order: Option<String>,
) -> Result<Value, String> {
    let trimmed = keyword.trim();
    if trimmed.is_empty() || trimmed.len() > 200 {
        return Err("请输入有效的搜索关键词。".to_string());
    }
    let mut args = vec![
        "search".to_string(),
        "--keyword".to_string(),
        trimmed.to_string(),
    ];
    if let Some(p) = page {
        args.push("--page".to_string());
        args.push(p.clamp(1, 50).to_string());
    }
    if let Some(ps) = page_size {
        args.push("--page-size".to_string());
        args.push(ps.clamp(1, 40).to_string());
    }
    let normalized_order = match order.as_deref() {
        Some("click") => "click",
        Some("pubdate") => "pubdate",
        Some("dm") => "dm",
        _ => "totalrank",
    };
    args.push("--order".to_string());
    args.push(normalized_order.to_string());
    run_python(&app, &args).await
}

// ---- Internal helpers used by `player.rs` -------------------------------------------------------

pub async fn fetch_channel_feed(
    app: &AppHandle,
    channel_id: &str,
) -> Result<(Option<String>, Vec<store::VideoInput>), String> {
    let mid = channel_id
        .strip_prefix("bili:mid:")
        .ok_or_else(|| "Bilibili 频道编号无效。".to_string())?;
    let value = run_python(
        app,
        &[
            "channel-videos".to_string(),
            "--mid".to_string(),
            mid.to_string(),
            "--page".to_string(),
            "1".to_string(),
            "--page-size".to_string(),
            "25".to_string(),
        ],
    )
    .await?;

    let channel_name = value
        .pointer("/info/name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let videos_val = value
        .get("videos")
        .cloned()
        .unwrap_or_else(|| Value::Array(Vec::new()));
    let videos: Vec<store::VideoInput> = serde_json::from_value(videos_val)
        .map_err(|error| format!("无法解析 Bilibili UP 主视频列表：{error}"))?;
    Ok((channel_name, videos))
}

pub async fn fetch_video_basics(
    app: &AppHandle,
    video_id: &str,
) -> Result<(String, Option<String>), String> {
    let value = run_python(
        app,
        &[
            "video-info".to_string(),
            "--bvid".to_string(),
            video_id.to_string(),
        ],
    )
    .await?;

    let title = value
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Bilibili 未返回视频标题。".to_string())?
        .to_string();
    let channel_name = value
        .get("channelName")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    Ok((title, channel_name))
}
