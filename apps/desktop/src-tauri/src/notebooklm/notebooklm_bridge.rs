use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::time::Duration;
use tauri::{AppHandle, Manager};

#[path = "transport.rs"]
mod transport;
use transport::run_cli_with_timeout;

use crate::epub::extract_epub_chapter_texts;
use crate::library::{path_to_relative_string, require_root, safe_file_stem};

const CLI_TIMEOUT: Duration = Duration::from_secs(90);
const CLI_LONG_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_UPLOAD_FILE_BYTES: u64 = 200 * 1024 * 1024;
const MAX_ARTIFACT_TEXT_BYTES: u64 = 4 * 1024 * 1024;
const MAX_MARKDOWN_SOURCE_BYTES: usize = 4 * 1024 * 1024;
const ALLOWED_UPLOAD_EXTS: &[&str] = &["pdf", "md", "markdown", "txt", "csv", "docx"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookEnvironment {
    pub installed: bool,
    pub cli_path: Option<String>,
    pub cli_version: Option<String>,
    pub mcp_installed: bool,
    pub mcp_path: Option<String>,
    pub uv_installed: bool,
    pub uv_path: Option<String>,
    pub chrome_installed: bool,
    pub chrome_path: Option<String>,
    pub has_login: bool,
    pub profiles: Vec<String>,
    pub install_command: String,
    pub login_command: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookSummary {
    pub id: String,
    pub title: String,
    pub source_count: Option<u32>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookSource {
    pub id: String,
    pub title: String,
    pub kind: String,
    pub status: Option<String>,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportedEpubSource {
    pub file_path: String,
    pub relative_path: String,
    pub title: String,
    pub char_count: usize,
    pub chapter_count: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookCitation {
    pub label: String,
    pub text: Option<String>,
    pub source_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookQueryResult {
    pub answer: String,
    pub citations: Vec<NotebookCitation>,
    pub conversation_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookDescription {
    pub summary: String,
    pub suggested_topics: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookNote {
    pub id: String,
    pub title: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookArtifact {
    pub id: String,
    pub title: String,
    pub kind: String,
    pub status: String,
    pub created_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedArtifact {
    pub local_path: String,
    pub relative_path: Option<String>,
    pub kind: String,
    pub title: String,
    pub byte_size: u64,
    pub text_content: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookMcpConfig {
    pub available: bool,
    pub command: String,
    pub args: Vec<String>,
    pub claude_add_command: String,
    pub config_json: String,
}

#[cfg(windows)]
fn apply_no_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn apply_no_window(_cmd: &mut Command) {}

fn sanitize_profile(profile: Option<String>) -> Result<Option<String>, String> {
    let Some(raw) = profile else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.len() > 48
        || !trimmed
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
    {
        return Err("Profile 名称仅支持字母、数字、连字符与下划线（最长 48 位）。".to_string());
    }
    Ok(Some(trimmed.to_string()))
}

fn validate_identifier(value: &str, label: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(format!("{label} 不能为空。"));
    }
    if trimmed.starts_with('-') || trimmed.len() > 160 || trimmed.chars().any(|ch| ch.is_control() || ch.is_whitespace()) {
        return Err(format!("{label} 格式无效。"));
    }
    Ok(trimmed.to_string())
}

fn validate_http_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let parsed = url::Url::parse(trimmed).map_err(|_| "链接格式无效，请输入 http/https 地址。".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("仅支持 http 或 https 链接。".to_string());
    }
    if parsed.host_str().is_none() {
        return Err("链接缺少有效域名。".to_string());
    }
    Ok(parsed.to_string())
}

fn validate_loopback_cdp_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    let parsed = url::Url::parse(trimmed)
        .map_err(|_| "CDP 地址格式无效，例如 http://127.0.0.1:18800".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("CDP 地址仅支持 http 或 https。".to_string());
    }
    let host = parsed.host_str().unwrap_or("");
    let is_loopback = host.eq_ignore_ascii_case("localhost")
        || host
            .parse::<std::net::IpAddr>()
            .map(|ip| ip.is_loopback())
            .unwrap_or(false);
    if !is_loopback {
        return Err("出于安全考虑，CDP 登录仅允许连接本机地址（127.0.0.1 / localhost）。".to_string());
    }
    Ok(parsed.to_string().trim_end_matches('/').to_string())
}

fn validate_cookie_file_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("请选择 Cookie 文件。".to_string());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_file() {
        return Err("找不到所选的 Cookie 文件。".to_string());
    }
    let canonical = std::fs::canonicalize(&path)
        .map_err(|e| format!("无法访问 Cookie 文件：{e}"))?;
    let meta = std::fs::metadata(&canonical)
        .map_err(|e| format!("无法读取 Cookie 文件信息：{e}"))?;
    if meta.len() == 0 {
        return Err("所选 Cookie 文件为空。".to_string());
    }
    if meta.len() > 2 * 1024 * 1024 {
        return Err("Cookie 文件超过 2 MB 上限。".to_string());
    }
    Ok(canonical)
}

fn candidate_bin_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(path_var) = std::env::var("PATH") {
        dirs.extend(std::env::split_paths(&path_var));
    }
    if let Some(home) = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
    {
        dirs.push(home.join(".local").join("bin"));
        dirs.push(home.join(".cargo").join("bin"));
        dirs.push(home.join("AppData").join("Local").join("hermes").join("bin"));
        dirs.push(
            home.join("AppData")
                .join("Roaming")
                .join("uv")
                .join("tools")
                .join("notebooklm-mcp-cli")
                .join("Scripts"),
        );
        dirs.push(
            home.join("AppData")
                .join("Local")
                .join("uv")
                .join("tools")
                .join("notebooklm-mcp-cli")
                .join("Scripts"),
        );
    }
    if let Some(appdata) = std::env::var_os("APPDATA").map(PathBuf::from) {
        dirs.push(
            appdata
                .join("uv")
                .join("tools")
                .join("notebooklm-mcp-cli")
                .join("Scripts"),
        );
    }
    dirs
}

fn find_binary(name: &str) -> Option<PathBuf> {
    let exts: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd", ".bat", ""]
    } else {
        &[""]
    };
    for dir in candidate_bin_dirs() {
        for ext in exts {
            let candidate = dir.join(format!("{name}{ext}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn detect_browser_executable() -> Option<PathBuf> {
    for name in ["chrome", "google-chrome", "chromium", "msedge"] {
        if let Some(found) = find_binary(name) {
            return Some(found);
        }
    }
    #[cfg(windows)]
    {
        let candidates = [
            std::env::var_os("ProgramFiles")
                .map(|p| PathBuf::from(p).join("Google/Chrome/Application/chrome.exe")),
            std::env::var_os("ProgramFiles(x86)")
                .map(|p| PathBuf::from(p).join("Google/Chrome/Application/chrome.exe")),
            std::env::var_os("LocalAppData")
                .map(|p| PathBuf::from(p).join("Google/Chrome/Application/chrome.exe")),
            std::env::var_os("ProgramFiles(x86)")
                .map(|p| PathBuf::from(p).join("Microsoft/Edge/Application/msedge.exe")),
        ];
        for path in candidates.into_iter().flatten() {
            if path.is_file() {
                return Some(path);
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        let path = PathBuf::from("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
        if path.is_file() {
            return Some(path);
        }
    }
    None
}

fn discover_local_profiles() -> Vec<String> {
    let mut roots = Vec::new();
    if let Some(home) = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
    {
        roots.push(home.join(".notebooklm-mcp-cli"));
        roots.push(home.join(".notebooklm"));
    }
    if let Some(appdata) = std::env::var_os("APPDATA").map(PathBuf::from) {
        roots.push(appdata.join("notebooklm-mcp-cli"));
    }
    let mut names = Vec::new();
    for root in roots {
        let profiles_dir = root.join("profiles");
        if let Ok(entries) = std::fs::read_dir(&profiles_dir) {
            for entry in entries.flatten() {
                if entry.path().is_dir() {
                    if let Some(name) = entry.file_name().to_str() {
                        if !name.starts_with('.') && !names.iter().any(|n| n == name) {
                            names.push(name.to_string());
                        }
                    }
                }
            }
        }
        // Detect legacy single-profile auth marker without ever reading cookie contents.
        if names.is_empty()
            && (root.join("auth.json").is_file()
                || root.join("cookies.json").is_file()
                || root.join("storage_state.json").is_file())
        {
            names.push("default".to_string());
        }
    }
    names.sort();
    names
}

fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            if matches!(chars.peek(), Some('[')) {
                chars.next();
                for next in chars.by_ref() {
                    if ('@'..='~').contains(&next) {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(ch);
    }
    out
}

fn cli_error(output: &Output) -> String {
    let raw = strip_ansi(&String::from_utf8_lossy(if output.stderr.is_empty() {
        &output.stdout
    } else {
        &output.stderr
    }));
    if let Ok(value) = extract_json_value(&raw) {
        if let Some(message) = first_string(&value, &["message", "error", "detail"]) {
            return message.chars().take(480).collect();
        }
    }
    let detail = raw.lines().rev()
        .map(|s| s.trim_matches(|c: char| c.is_whitespace() || matches!(c, '│' | '┃' | '╰' | '╯' | '─' | '└' | '┘')))
        .find(|s| !s.is_empty() && !s.starts_with("Usage:"))
        .unwrap_or("NotebookLM 命令未返回有效内容。");
    if ["login", "auth", "cookie", "登录"].iter().any(|word| detail.to_lowercase().contains(word)) {
        return "NotebookLM 登录状态无效，请重新登录当前账号。".into();
    }
    detail.chars().take(480).collect()
}

fn require_nlm_binary() -> Result<PathBuf, String> {
    find_binary("nlm").ok_or_else(|| {
        "尚未检测到 nlm 命令。请先在终端执行：uv tool install notebooklm-mcp-cli".to_string()
    })
}

fn append_profile_arg(args: &mut Vec<String>, profile: &Option<String>) {
    if let Some(p) = profile {
        args.push("--profile".to_string());
        args.push(p.clone());
    }
}

fn extract_json_value(raw: &str) -> Result<Value, String> {
    let clean = strip_ansi(raw).trim().to_string();
    if clean.is_empty() {
        return Err("nlm 返回了空输出。".to_string());
    }
    if let Ok(value) = serde_json::from_str::<Value>(&clean) {
        return Ok(value);
    }
    let first_obj = clean.find('{');
    let first_arr = clean.find('[');
    let start = match (first_obj, first_arr) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    };
    if let Some(start_idx) = start {
        let slice = &clean[start_idx..];
        let end_obj = slice.rfind('}');
        let end_arr = slice.rfind(']');
        let end = match (end_obj, end_arr) {
            (Some(a), Some(b)) => Some(a.max(b)),
            (a, b) => a.or(b),
        };
        if let Some(end_idx) = end {
            if let Ok(value) = serde_json::from_str::<Value>(&slice[..=end_idx]) {
                return Ok(value);
            }
        }
    }
    Err(format!(
        "无法解析 nlm JSON 输出：{}",
        clean.chars().take(240).collect::<String>()
    ))
}

fn run_nlm_json(
    args: Vec<String>,
    timeout: Duration,
) -> Result<Value, String> {
    let nlm = require_nlm_binary()?;
    let output = run_cli_with_timeout(&nlm, &args, timeout)?;
    if !output.status.success() {
        return Err(cli_error(&output));
    }
    extract_json_value(&String::from_utf8_lossy(&output.stdout))
}

fn first_string(obj: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|k| {
        obj.get(*k).and_then(|v| match v {
            Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
            Value::Number(n) => Some(n.to_string()),
            _ => None,
        })
    })
}

fn first_u32(obj: &Value, keys: &[&str]) -> Option<u32> {
    keys.iter().find_map(|k| {
        obj.get(*k).and_then(|v| match v {
            Value::Number(n) => n.as_u64().and_then(|u| u32::try_from(u).ok()),
            Value::Array(arr) => u32::try_from(arr.len()).ok(),
            _ => None,
        })
    })
}

fn array_from_value<'a>(value: &'a Value, keys: &[&str]) -> &'a [Value] {
    if let Some(arr) = value.as_array() {
        return arr.as_slice();
    }
    for key in keys {
        if let Some(arr) = value.get(*key).and_then(Value::as_array) {
            return arr.as_slice();
        }
    }
    &[]
}

fn parse_notebooks_value(value: &Value) -> Vec<NotebookSummary> {
    array_from_value(value, &["notebooks", "items", "data", "results"])
        .iter()
        .filter_map(|item| {
            let id = first_string(item, &["id", "notebook_id", "notebookId"])?;
            let title = first_string(item, &["title", "name"]).unwrap_or_else(|| id.clone());
            Some(NotebookSummary {
                id,
                title,
                source_count: first_u32(item, &["source_count", "sourceCount", "sources"]),
                updated_at: first_string(item, &["updated_at", "updatedAt", "modified_at"]),
            })
        })
        .collect()
}

fn parse_notebook_one(value: &Value, fallback_title: &str) -> Result<NotebookSummary, String> {
    let target = value.get("notebook").unwrap_or(value);
    let id = first_string(target, &["id", "notebook_id", "notebookId"])
        .ok_or_else(|| "创建笔记本成功但未返回 ID。".to_string())?;
    let title = first_string(target, &["title", "name"])
        .unwrap_or_else(|| fallback_title.to_string());
    Ok(NotebookSummary {
        id,
        title,
        source_count: first_u32(target, &["source_count", "sourceCount", "sources"]),
        updated_at: first_string(target, &["updated_at", "updatedAt"]),
    })
}

fn parse_sources_value(value: &Value) -> Vec<NotebookSource> {
    array_from_value(value, &["sources", "items", "data", "results"])
        .iter()
        .filter_map(|item| {
            let id = first_string(item, &["id", "source_id", "sourceId"])?;
            let title = first_string(item, &["title", "name"]).unwrap_or_else(|| id.clone());
            let kind = first_string(item, &["kind", "type", "source_type", "sourceType"])
                .unwrap_or_else(|| "document".to_string());
            Some(NotebookSource {
                id,
                title,
                kind,
                status: first_string(item, &["status", "state"]),
                url: first_string(item, &["url", "source_url"]),
            })
        })
        .collect()
}

fn parse_query_value(value: &Value) -> Result<NotebookQueryResult, String> {
    let target = value.get("result").or_else(|| value.get("data")).unwrap_or(value);
    let answer = ["answer", "response", "text", "content"].iter()
        .filter_map(|key| target.get(*key).and_then(Value::as_str))
        .chain(target.as_str())
        .find(|s| !s.trim().is_empty())
        .map(str::to_owned)
        .ok_or_else(|| first_string(target, &["error", "message"])
            .unwrap_or_else(|| "NotebookLM 未返回回答，请重试或调整来源。".into()))?;
    let conversation_id = first_string(
        target,
        &["conversation_id", "conversationId", "chat_id", "chatId"],
    )
    .or_else(|| first_string(value, &["conversation_id", "conversationId"]));
    // nlm uses a number -> source ID map plus richer passage references.
    let mut citations: Vec<_> = ["references", "citations", "sources"].iter()
        .filter_map(|key| target.get(*key).and_then(Value::as_array))
        .find(|items| !items.is_empty())
        .into_iter().flatten().enumerate()
        .filter_map(|(idx, item)| {
            let text = first_string(item, &["cited_text", "citedText", "text", "quote", "excerpt", "snippet", "title"])
                .or_else(|| item.as_str().map(str::to_owned));
            let source_id = first_string(item, &["source_id", "sourceId", "id"]);
            let label = first_string(item, &["label"]).unwrap_or_else(|| {
                let number = first_string(item, &["citation_number", "citationNumber", "index", "number"])
                    .unwrap_or_else(|| (idx + 1).to_string());
                format!("[{number}]")
            });
            (text.is_some() || source_id.is_some()).then_some(NotebookCitation { label, text, source_id })
        })
        .collect();
    if citations.is_empty() {
        if let Some(map) = target.get("citations").and_then(Value::as_object) {
            let mut numbered: Vec<_> = map.iter().collect();
            numbered.sort_by_key(|(key, _)| key.parse::<usize>().unwrap_or(usize::MAX));
            for (number, source) in numbered {
                if let Some(id) = source.as_str() {
                    citations.push(NotebookCitation { label: format!("[{number}]"), text: None, source_id: Some(id.to_string()) });
                }
            }
        }
    }
    Ok(NotebookQueryResult { answer, citations, conversation_id })
}

fn parse_description_value(value: &Value) -> NotebookDescription {
    let target = value
        .get("result")
        .or_else(|| value.get("description").filter(|v| v.is_object()))
        .or_else(|| value.get("data"))
        .unwrap_or(value);
    let summary = first_string(
        target,
        &["summary", "description", "overview", "text", "answer", "content"],
    )
    .or_else(|| target.as_str().map(str::to_owned))
    .unwrap_or_default();
    let mut suggested_topics = Vec::new();
    for key in [
        "suggested_topics",
        "suggestedTopics",
        "suggested_questions",
        "suggestedQuestions",
        "topics",
        "prompts",
        "questions",
    ] {
        if let Some(arr) = target.get(key).and_then(Value::as_array) {
            for item in arr {
                let text = match item {
                    Value::String(s) => Some(s.trim().to_string()),
                    Value::Object(_) => {
                        first_string(item, &["question", "prompt", "topic", "title", "text"])
                    }
                    _ => None,
                };
                if let Some(t) = text.filter(|s| !s.is_empty()) {
                    if !suggested_topics.iter().any(|existing| existing == &t) {
                        suggested_topics.push(t);
                    }
                }
            }
            if !suggested_topics.is_empty() {
                break;
            }
        }
    }
    NotebookDescription {
        summary,
        suggested_topics: suggested_topics.into_iter().take(6).collect(),
    }
}

fn parse_notes_value(value: &Value) -> Vec<NotebookNote> {
    array_from_value(value, &["notes", "items", "data", "results"])
        .iter()
        .filter_map(|item| {
            let id = first_string(item, &["id", "note_id", "noteId"])?;
            let title = first_string(item, &["title", "name"]).unwrap_or_else(|| "笔记".to_string());
            let content = first_string(item, &["content", "text", "body"]).unwrap_or_default();
            Some(NotebookNote { id, title, content })
        })
        .collect()
}

fn normalize_artifact_kind(raw: &str) -> String {
    let lower = raw.trim().to_lowercase();
    if lower.contains("audio") || lower.contains("podcast") {
        "audio".to_string()
    } else if lower.contains("mind") {
        "mind_map".to_string()
    } else if lower.contains("quiz") {
        "quiz".to_string()
    } else if lower.contains("flash") {
        "flashcards".to_string()
    } else if lower.contains("study") {
        "study_guide".to_string()
    } else if lower.contains("report") || lower.contains("brief") {
        "report".to_string()
    } else if lower.contains("slide") {
        "slides".to_string()
    } else if lower.contains("video") {
        "video".to_string()
    } else if lower.contains("info") {
        "infographic".to_string()
    } else if lower.contains("site") || lower.contains("web") || lower.contains("html") {
        "site".to_string()
    } else if lower.contains("comic") || lower.contains("manga") {
        "comic".to_string()
    } else {
        lower
    }
}

fn download_subcommand(kind: &str) -> &'static str {
    match kind {
        "audio" => "audio",
        "video" => "video",
        "slides" => "slide-deck",
        "mind_map" => "mind-map",
        "quiz" => "quiz",
        "flashcards" => "flashcards",
        "infographic" => "infographic",
        "site" => "site",
        "comic" => "comic",
        _ => "report",
    }
}

fn parse_artifacts_value(value: &Value) -> Vec<NotebookArtifact> {
    array_from_value(value, &["artifacts", "items", "studio", "data", "results"])
        .iter()
        .filter_map(|item| {
            let id = first_string(item, &["id", "artifact_id", "artifactId"])?;
            let kind = normalize_artifact_kind(
                &first_string(item, &["kind", "type", "artifact_type", "artifactType"])
                    .unwrap_or_else(|| "report".to_string()),
            );
            let title = first_string(item, &["title", "name"]).unwrap_or_else(|| kind.clone());
            let status = first_string(item, &["status", "state"])
                .unwrap_or_else(|| "unknown".to_string());
            Some(NotebookArtifact {
                id,
                title,
                kind,
                status,
                created_at: first_string(item, &["created_at", "createdAt", "updated_at"]),
            })
        })
        .collect()
}

fn validate_upload_file_path(raw: &str) -> Result<PathBuf, String> {
    let candidate = PathBuf::from(raw.trim());
    if !candidate.is_file() {
        return Err(format!("找不到待上传文件：{}", raw.trim()));
    }
    let canonical = std::fs::canonicalize(&candidate)
        .map_err(|e| format!("无法访问待上传文件：{e}"))?;
    let ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .unwrap_or_default();
    if !ALLOWED_UPLOAD_EXTS.contains(&ext.as_str()) {
        return Err(format!(
            "暂不支持直接上传 .{ext} 文件（支持 PDF、MD、TXT、CSV、DOCX；EPUB 请先导出为 Markdown）。"
        ));
    }
    let meta = std::fs::metadata(&canonical)
        .map_err(|e| format!("无法读取文件信息：{e}"))?;
    if meta.len() > MAX_UPLOAD_FILE_BYTES {
        return Err("文件超过 200 MB 上限，无法上传至 NotebookLM。".to_string());
    }
    Ok(canonical)
}

fn artifact_extension(kind: &str) -> &'static str {
    match kind {
        "audio" => "m4a",
        "video" => "mp4",
        "slides" | "comic" => "pdf",
        "infographic" => "png",
        "site" => "html",
        "mind_map" | "quiz" | "flashcards" => "json",
        _ => "md",
    }
}

fn sanitize_source_ids(source_ids: Option<Vec<String>>) -> Result<Option<String>, String> {
    let Some(ids) = source_ids else {
        return Ok(None);
    };
    let mut cleaned = Vec::new();
    for raw in ids {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        cleaned.push(validate_identifier(trimmed, "来源 ID")?);
    }
    if cleaned.is_empty() {
        Ok(None)
    } else {
        Ok(Some(cleaned.join(",")))
    }
}

fn unique_file_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let base = safe_file_stem(stem).unwrap_or_else(|_| "notebooklm-item".to_string());
    let first = dir.join(format!("{base}.{ext}"));
    if !first.exists() {
        return first;
    }
    for n in 2..=99 {
        let candidate = dir.join(format!("{base}-{n}.{ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(format!("{base}-{}.{}", uuid::Uuid::new_v4().simple(), ext))
}

fn relative_from_root(root: &Path, full: &Path) -> String {
    let rel = full.strip_prefix(root).unwrap_or(full);
    path_to_relative_string(rel)
}

async fn run_blocking<T, F>(task: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| format!("NotebookLM 后台任务异常：{e}"))?
}

fn notebooklm_get_environment_sync() -> Result<NotebookEnvironment, String> {
    let cli_path = find_binary("nlm");
    let mcp_path = find_binary("notebooklm-mcp");
    let uv_path = find_binary("uv");
    let chrome_path = detect_browser_executable();
    let profiles = discover_local_profiles();
    // --version also checks for updates over the network. Only the setup
    // screen uses the version, so avoid delaying every authenticated open.
    let cli_version = cli_path.as_ref().filter(|_| profiles.is_empty()).and_then(|bin| {
        let output = run_cli_with_timeout(
            bin,
            &["--version".to_string()],
            Duration::from_secs(6),
        )
        .ok()?;
        if !output.status.success() {
            return None;
        }
        let text = strip_ansi(&String::from_utf8_lossy(&output.stdout));
        let line = text.lines().next()?.trim().to_string();
        (!line.is_empty()).then_some(line)
    });

    Ok(NotebookEnvironment {
        installed: cli_path.is_some(),
        cli_path: cli_path.map(|p| p.display().to_string()),
        cli_version,
        mcp_installed: mcp_path.is_some(),
        mcp_path: mcp_path.map(|p| p.display().to_string()),
        uv_installed: uv_path.is_some(),
        uv_path: uv_path.map(|p| p.display().to_string()),
        chrome_installed: chrome_path.is_some(),
        chrome_path: chrome_path.map(|p| p.display().to_string()),
        has_login: !profiles.is_empty(),
        profiles,
        install_command: "uv tool install notebooklm-mcp-cli".to_string(),
        login_command: "nlm login".to_string(),
    })
}

#[tauri::command]
pub async fn notebooklm_get_environment() -> Result<NotebookEnvironment, String> {
    run_blocking(notebooklm_get_environment_sync).await
}

fn detect_chrome_executable() -> Option<PathBuf> {
    for name in ["chrome", "google-chrome", "chromium"] {
        if let Some(found) = find_binary(name) {
            return Some(found);
        }
    }
    #[cfg(windows)]
    {
        let candidates = [
            std::env::var_os("ProgramFiles")
                .map(|p| PathBuf::from(p).join("Google/Chrome/Application/chrome.exe")),
            std::env::var_os("ProgramFiles(x86)")
                .map(|p| PathBuf::from(p).join("Google/Chrome/Application/chrome.exe")),
            std::env::var_os("LocalAppData")
                .map(|p| PathBuf::from(p).join("Google/Chrome/Application/chrome.exe")),
        ];
        for path in candidates.into_iter().flatten() {
            if path.is_file() {
                return Some(path);
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        let path = PathBuf::from("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
        if path.is_file() {
            return Some(path);
        }
    }
    None
}

fn configure_nlm_chrome(nlm: &Path) -> Option<PathBuf> {
    let chrome = detect_chrome_executable()?;
    let _ = run_cli_with_timeout(
        nlm,
        &[
            "config".to_string(),
            "set".to_string(),
            "auth.browser".to_string(),
            "chrome".to_string(),
        ],
        Duration::from_secs(6),
    );
    let _ = run_cli_with_timeout(
        nlm,
        &[
            "config".to_string(),
            "set".to_string(),
            "auth.browser_path".to_string(),
            chrome.to_string_lossy().to_string(),
        ],
        Duration::from_secs(6),
    );
    Some(chrome)
}

#[tauri::command]
pub async fn notebooklm_launch_login(profile: Option<String>) -> Result<String, String> {
    run_blocking(move || {
        let nlm = require_nlm_binary()?;
        let profile = sanitize_profile(profile)?;
        let chrome = configure_nlm_chrome(&nlm);
        let mut login_args = vec![
            "login".to_string(),
            "--storage".to_string(),
            "protected".to_string(),
        ];
        append_profile_arg(&mut login_args, &profile);

        #[cfg(windows)]
        {
            let mut cmd = Command::new("cmd");
            cmd.arg("/c").arg("start").arg("NotebookLM Login").arg(&nlm);
            cmd.args(&login_args);
            cmd.spawn()
                .map_err(|e| format!("无法打开登录终端窗口：{e}"))?;
        }
        #[cfg(not(windows))]
        {
            let mut cmd = Command::new(&nlm);
            cmd.args(&login_args);
            cmd.spawn()
                .map_err(|e| format!("无法启动 nlm login：{e}"))?;
        }

        if chrome.is_some() {
            Ok("已指定使用 Google Chrome 与系统密钥环加密存储（--storage protected），请在弹出的 Chrome 窗口中完成登录，完成后点击「重新检测」。".to_string())
        } else {
            Ok("已启动登录流程（--storage protected）；未检测到 Google Chrome，将使用系统默认可用浏览器，完成后点击「重新检测」。".to_string())
        }
    }).await
}

#[tauri::command]
pub async fn notebooklm_import_cookies(
    file_path: String,
    profile: Option<String>,
) -> Result<String, String> {
    run_blocking(move || {
        let nlm = require_nlm_binary()?;
        let profile = sanitize_profile(profile)?;
        let cookie_file = validate_cookie_file_path(&file_path)?;
        let mut args = vec![
            "login".to_string(),
            "--manual".to_string(),
            "--file".to_string(),
            cookie_file.to_string_lossy().to_string(),
            "--storage".to_string(),
            "protected".to_string(),
        ];
        append_profile_arg(&mut args, &profile);

        let output = run_cli_with_timeout(&nlm, &args, CLI_TIMEOUT)?;
        let stdout = strip_ansi(&String::from_utf8_lossy(&output.stdout));
        let stderr = strip_ansi(&String::from_utf8_lossy(&output.stderr));
        if !output.status.success() {
            let detail = if stderr.trim().is_empty() {
                stdout.trim()
            } else {
                stderr.trim()
            };
            return Err(if detail.is_empty() {
                "导入 Cookie 文件失败，请确认文件为 Chrome 导出的 Netscape cookies.txt 或 JSON 格式。".to_string()
            } else {
                detail.chars().take(420).collect()
            });
        }
        Ok("已通过 Cookie 文件完成登录并加密保存至系统密钥环（--storage protected）。".to_string())
    }).await
}

#[tauri::command]
pub async fn notebooklm_login_cdp(
    cdp_url: String,
    profile: Option<String>,
) -> Result<String, String> {
    run_blocking(move || {
        let nlm = require_nlm_binary()?;
        let profile = sanitize_profile(profile)?;
        let safe_url = validate_loopback_cdp_url(&cdp_url)?;
        let mut args = vec![
            "login".to_string(),
            "--provider".to_string(),
            "openclaw".to_string(),
            "--cdp-url".to_string(),
            safe_url.clone(),
            "--storage".to_string(),
            "protected".to_string(),
        ];
        append_profile_arg(&mut args, &profile);

        let output = run_cli_with_timeout(&nlm, &args, CLI_LONG_TIMEOUT)?;
        let stdout = strip_ansi(&String::from_utf8_lossy(&output.stdout));
        let stderr = strip_ansi(&String::from_utf8_lossy(&output.stderr));
        if !output.status.success() {
            let detail = if stderr.trim().is_empty() {
                stdout.trim()
            } else {
                stderr.trim()
            };
            return Err(format!(
                "连接 {safe_url} 失败（注意 Chrome 136+ 内置 chrome://inspect 的 9222 端口不提供 /json/version HTTP 接口，如需直连请改用独立 --remote-debugging-port 启动 Chrome 或改用「导入 Cookie 文件」）。详情：{}",
                detail.chars().take(360).collect::<String>()
            ));
        }
        Ok(format!("已通过本机 Chrome CDP（{safe_url}）完成登录并加密保存。"))
    }).await
}

#[tauri::command]
pub async fn notebooklm_list_notebooks(profile: Option<String>) -> Result<Vec<NotebookSummary>, String> {
    run_blocking(move || {
        let profile = sanitize_profile(profile)?;
        let mut args = vec!["notebook".to_string(), "list".to_string(), "--json".to_string()];
        append_profile_arg(&mut args, &profile);
        let value = run_nlm_json(args, CLI_TIMEOUT)?;
        Ok(parse_notebooks_value(&value))
    }).await
}

#[tauri::command]
pub async fn notebooklm_create_notebook(
    title: String,
    profile: Option<String>,
) -> Result<NotebookSummary, String> {
    run_blocking(move || {
        let clean_title = title.trim();
        if clean_title.is_empty() {
            return Err("笔记本标题不能为空。".to_string());
        }
        let profile = sanitize_profile(profile)?;
        let mut args = vec![
            "notebook".to_string(),
            "create".to_string(),
            clean_title.to_string(),
            "--json".to_string(),
        ];
        append_profile_arg(&mut args, &profile);
        let value = run_nlm_json(args, CLI_TIMEOUT)?;
        parse_notebook_one(&value, clean_title)
    }).await
}

#[tauri::command]
pub async fn notebooklm_list_sources(
    notebook_id: String,
    profile: Option<String>,
) -> Result<Vec<NotebookSource>, String> {
    run_blocking(move || {
        let notebook_id = validate_identifier(&notebook_id, "笔记本 ID")?;
        let profile = sanitize_profile(profile)?;
        let mut args = vec![
            "source".to_string(),
            "list".to_string(),
            notebook_id,
            "--json".to_string(),
        ];
        append_profile_arg(&mut args, &profile);
        let value = run_nlm_json(args, CLI_TIMEOUT)?;
        Ok(parse_sources_value(&value))
    }).await
}

// Fetch the original transcript/text only on demand, never for the entire list.
#[tauri::command]
pub async fn notebooklm_source_content(
    source_id: String,
    profile: Option<String>,
) -> Result<String, String> {
    run_blocking(move || {
        let source_id = validate_identifier(&source_id, "来源 ID")?;
        let profile = sanitize_profile(profile)?;
        let mut args = vec!["source".into(), "content".into(), source_id, "--json".into()];
        append_profile_arg(&mut args, &profile);
        let value = run_nlm_json(args, CLI_TIMEOUT)?;
        let data = value.get("result").or_else(|| value.get("data")).unwrap_or(&value);
        data.get("content")
            .or_else(|| data.get("text"))
            .and_then(Value::as_str)
            .or_else(|| data.as_str())
            .filter(|text| !text.trim().is_empty())
            .map(str::to_owned)
            .ok_or_else(|| "NotebookLM 暂未提供该来源的正文或字幕。".to_string())
    }).await
}

#[tauri::command]
pub async fn notebooklm_add_source_file(
    app: AppHandle,
    notebook_id: String,
    file_path: String,
    title: Option<String>,
    profile: Option<String>,
) -> Result<NotebookSource, String> {
    run_blocking(move || {
        let notebook_id = validate_identifier(&notebook_id, "笔记本 ID")?;
        let profile = sanitize_profile(profile)?;
        let raw_trimmed = file_path.trim();
        let resolved_path = if Path::new(raw_trimmed).is_absolute() {
            PathBuf::from(raw_trimmed)
        } else {
            let root = require_root(&app)?;
            root.join(raw_trimmed)
        };
        let canonical = validate_upload_file_path(&resolved_path.to_string_lossy())?;

        let mut args = vec![
            "source".to_string(),
            "add".to_string(),
            notebook_id,
            "--file".to_string(),
            canonical.to_string_lossy().to_string(),
            "--json".to_string(),
        ];
        append_profile_arg(&mut args, &profile);
        let value = run_nlm_json(args, CLI_LONG_TIMEOUT)?;
        let target = value.get("source").unwrap_or(&value);
        let fallback_title = title
            .filter(|t| !t.trim().is_empty())
            .unwrap_or_else(|| {
                canonical
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("本地文档")
                    .to_string()
            });
        Ok(NotebookSource {
            id: first_string(target, &["id", "source_id", "sourceId"])
                .unwrap_or_else(|| format!("src-{}", uuid::Uuid::new_v4().simple())),
            title: first_string(target, &["title", "name"]).unwrap_or(fallback_title),
            kind: first_string(target, &["kind", "type"]).unwrap_or_else(|| "file".to_string()),
            status: first_string(target, &["status", "state"]).or_else(|| Some("added".to_string())),
            url: None,
        })
    }).await
}

#[tauri::command]
pub async fn notebooklm_add_source_url(
    notebook_id: String,
    url: String,
    profile: Option<String>,
) -> Result<NotebookSource, String> {
    run_blocking(move || {
        let notebook_id = validate_identifier(&notebook_id, "笔记本 ID")?;
        let valid_url = validate_http_url(&url)?;
        let profile = sanitize_profile(profile)?;
        let mut args = vec![
            "source".to_string(),
            "add".to_string(),
            notebook_id,
            "--url".to_string(),
            valid_url.clone(),
            "--json".to_string(),
        ];
        append_profile_arg(&mut args, &profile);
        let value = run_nlm_json(args, CLI_LONG_TIMEOUT)?;
        let target = value.get("source").unwrap_or(&value);
        Ok(NotebookSource {
            id: first_string(target, &["id", "source_id", "sourceId"])
                .unwrap_or_else(|| format!("src-{}", uuid::Uuid::new_v4().simple())),
            title: first_string(target, &["title", "name"]).unwrap_or_else(|| valid_url.clone()),
            kind: first_string(target, &["kind", "type"]).unwrap_or_else(|| "url".to_string()),
            status: first_string(target, &["status", "state"]).or_else(|| Some("added".to_string())),
            url: Some(valid_url),
        })
    }).await
}

#[tauri::command]
pub async fn notebooklm_export_epub_source(
    app: AppHandle,
    relative_path: String,
    chapter_index: Option<usize>,
) -> Result<ExportedEpubSource, String> {
    run_blocking(move || {
        let root = require_root(&app)?;
        let rel = relative_path.trim().replace('\\', "/");
        if rel.is_empty() || rel.contains("..") {
            return Err("EPUB 路径无效。".to_string());
        }
        let full_path = root.join(&rel);
        if !full_path.is_file() {
            return Err(format!("找不到 EPUB 文件：{rel}"));
        }
        let extracted = extract_epub_chapter_texts(full_path.to_string_lossy().to_string())?;
        let selected: Vec<_> = match chapter_index {
            Some(idx) => extracted
                .chapters
                .into_iter()
                .filter(|ch| ch.root_index == idx)
                .collect(),
            None => extracted.chapters,
        };
        if selected.is_empty() {
            return Err("未能从该 EPUB 提取出可上传的章节正文。".to_string());
        }
        let base_title = full_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("epub-book");
        let title = if let Some(idx) = chapter_index {
            format!("{base_title} · {}", selected.first().map(|c| c.label.as_str()).unwrap_or(&format!("第 {idx} 章")))
        } else {
            base_title.to_string()
        };

        let mut md = format!("# {title}\n\n");
        let mut truncated = false;
        for ch in &selected {
            md.push_str(&format!("## {}\n\n{}\n\n", ch.label.trim(), ch.text.trim()));
            if ch.truncated {
                truncated = true;
            }
        }
        let out_dir = root.join(".seamind").join("notebooklm").join("sources");
        std::fs::create_dir_all(&out_dir)
            .map_err(|e| format!("无法创建 NotebookLM 导出目录：{e}"))?;
        let out_path = unique_file_path(&out_dir, &title, "md");
        std::fs::write(&out_path, md.as_bytes())
            .map_err(|e| format!("写入导出 Markdown 失败：{e}"))?;
        let relative_out = relative_from_root(&root, &out_path);

        Ok(ExportedEpubSource {
            file_path: out_path.to_string_lossy().to_string(),
            relative_path: relative_out,
            title,
            char_count: md.chars().count(),
            chapter_count: selected.len(),
            truncated: truncated || extracted.omitted_chapter_count > 0,
        })
    }).await
}

#[tauri::command]
pub async fn notebooklm_export_markdown_source(
    app: AppHandle,
    title: String,
    markdown: String,
) -> Result<ExportedEpubSource, String> {
    run_blocking(move || {
        let clean_title = title.trim();
        if clean_title.is_empty() {
            return Err("笔记标题不能为空。".to_string());
        }
        if markdown.trim().is_empty() {
            return Err("笔记内容为空，无法上传。".to_string());
        }
        if markdown.len() > MAX_MARKDOWN_SOURCE_BYTES {
            return Err("笔记内容过大（超过 4 MB）。".to_string());
        }
        let root = require_root(&app)?;
        let out_dir = root.join(".seamind").join("notebooklm").join("sources");
        std::fs::create_dir_all(&out_dir)
            .map_err(|e| format!("无法创建 NotebookLM 导出目录：{e}"))?;
        let out_path = unique_file_path(&out_dir, clean_title, "md");
        std::fs::write(&out_path, markdown.as_bytes())
            .map_err(|e| format!("写入笔记临时文件失败：{e}"))?;
        let relative_out = relative_from_root(&root, &out_path);

        Ok(ExportedEpubSource {
            file_path: out_path.to_string_lossy().to_string(),
            relative_path: relative_out,
            title: clean_title.to_string(),
            char_count: markdown.chars().count(),
            chapter_count: 1,
            truncated: false,
        })
    }).await
}

#[tauri::command]
pub async fn notebooklm_query(
    notebook_id: String,
    question: String,
    source_ids: Option<Vec<String>>,
    conversation_id: Option<String>,
    profile: Option<String>,
    on_answer: tauri::ipc::Channel<transport::AnswerUpdate>,
) -> Result<NotebookQueryResult, String> {
    run_blocking(move || {
        let notebook_id = validate_identifier(&notebook_id, "笔记本 ID")?;
        let clean_question = question.trim();
        if clean_question.is_empty() {
            return Err("提问内容不能为空。".to_string());
        }
        let profile = sanitize_profile(profile)?;
        let source_csv = sanitize_source_ids(source_ids)?;
        let conversation_id = conversation_id.as_deref().map(str::trim).filter(|s| !s.is_empty())
            .map(|id| validate_identifier(id, "对话 ID")).transpose()?;
        {
            let request = serde_json::json!({
                "notebook_id": notebook_id,
                "query_text": clean_question,
                "source_ids": source_csv.as_ref().map(|ids| ids.split(',').collect::<Vec<_>>()),
                "conversation_id": conversation_id,
                "profile": profile,
                "timeout": 170,
            });
            if let Some(result) = transport::query_stream(&require_nlm_binary()?, request, on_answer, CLI_LONG_TIMEOUT)? {
                return parse_query_value(&result);
            }
        }
        let mut args = vec![
            "notebook".to_string(),
            "query".to_string(),
            notebook_id,
            clean_question.to_string(),
            "--json".to_string(),
        ];
        if let Some(csv) = source_csv {
            args.push("--source-ids".to_string());
            args.push(csv);
        }
        if let Some(cid) = conversation_id {
            args.push("--conversation-id".to_string());
            args.push(cid);
        }
        append_profile_arg(&mut args, &profile);
        let value = run_nlm_json(args, CLI_LONG_TIMEOUT)?;
        parse_query_value(&value)
    }).await
}

#[tauri::command]
pub async fn notebooklm_describe_notebook(
    notebook_id: String,
    profile: Option<String>,
) -> Result<NotebookDescription, String> {
    run_blocking(move || {
        let notebook_id = validate_identifier(&notebook_id, "笔记本 ID")?;
        let profile = sanitize_profile(profile)?;
        let mut args = vec![
            "notebook".to_string(),
            "describe".to_string(),
            notebook_id,
            "--json".to_string(),
        ];
        append_profile_arg(&mut args, &profile);
        let value = run_nlm_json(args, CLI_TIMEOUT)?;
        Ok(parse_description_value(&value))
    }).await
}

#[tauri::command]
pub async fn notebooklm_list_notes(
    notebook_id: String,
    profile: Option<String>,
) -> Result<Vec<NotebookNote>, String> {
    run_blocking(move || {
        let notebook_id = validate_identifier(&notebook_id, "笔记本 ID")?;
        let profile = sanitize_profile(profile)?;
        let mut args = vec![
            "note".to_string(),
            "list".to_string(),
            notebook_id,
            "--json".to_string(),
        ];
        append_profile_arg(&mut args, &profile);
        let value = run_nlm_json(args, CLI_TIMEOUT)?;
        Ok(parse_notes_value(&value))
    }).await
}

#[tauri::command]
pub async fn notebooklm_create_note(
    notebook_id: String,
    title: String,
    content: String,
    profile: Option<String>,
) -> Result<NotebookNote, String> {
    run_blocking(move || {
        let notebook_id = validate_identifier(&notebook_id, "笔记本 ID")?;
        let clean_content = content.trim();
        if clean_content.is_empty() {
            return Err("笔记内容不能为空。".to_string());
        }
        let clean_title = if title.trim().is_empty() {
            "新笔记"
        } else {
            title.trim()
        };
        let profile = sanitize_profile(profile)?;
        let nlm = require_nlm_binary()?;
        let mut args = vec![
            "note".to_string(),
            "create".to_string(),
            notebook_id,
            "--title".to_string(),
            clean_title.to_string(),
            "--content".to_string(),
            clean_content.to_string(),
        ];
        append_profile_arg(&mut args, &profile);
        let output = run_cli_with_timeout(&nlm, &args, CLI_TIMEOUT)?;
        let stdout = strip_ansi(&String::from_utf8_lossy(&output.stdout));
        let stderr = strip_ansi(&String::from_utf8_lossy(&output.stderr));
        if !output.status.success() {
            let detail = if stderr.trim().is_empty() {
                stdout.trim()
            } else {
                stderr.trim()
            };
            return Err(if detail.is_empty() {
                "创建云端笔记失败。".to_string()
            } else {
                detail.chars().take(420).collect()
            });
        }
        let parsed_id = extract_json_value(&stdout)
            .ok()
            .and_then(|val| first_string(val.get("note").unwrap_or(&val), &["id", "note_id", "noteId"]))
            .unwrap_or_else(|| format!("note-{}", uuid::Uuid::new_v4().simple()));
        Ok(NotebookNote {
            id: parsed_id,
            title: clean_title.to_string(),
            content: clean_content.to_string(),
        })
    }).await
}

#[tauri::command]
pub async fn notebooklm_start_research(
    notebook_id: String,
    query: String,
    source: Option<String>,
    mode: Option<String>,
    profile: Option<String>,
) -> Result<String, String> {
    run_blocking(move || {
        let notebook_id = validate_identifier(&notebook_id, "笔记本 ID")?;
        let clean_query = query.trim();
        if clean_query.is_empty() {
            return Err("搜索关键词不能为空。".to_string());
        }
        let src = match source.as_deref().unwrap_or("web").trim().to_lowercase().as_str() {
            "drive" => "drive",
            _ => "web",
        };
        let md = match mode.as_deref().unwrap_or("fast").trim().to_lowercase().as_str() {
            "deep" => "deep",
            _ => "fast",
        };
        let profile = sanitize_profile(profile)?;
        let nlm = require_nlm_binary()?;
        let mut args = vec![
            "research".to_string(),
            "start".to_string(),
            clean_query.to_string(),
            "--notebook-id".to_string(),
            notebook_id,
            "--source".to_string(),
            src.to_string(),
            "--mode".to_string(),
            md.to_string(),
        ];
        append_profile_arg(&mut args, &profile);
        let output = run_cli_with_timeout(&nlm, &args, CLI_TIMEOUT)?;
        let stdout = strip_ansi(&String::from_utf8_lossy(&output.stdout));
        let stderr = strip_ansi(&String::from_utf8_lossy(&output.stderr));
        if !output.status.success() {
            let detail = if stderr.trim().is_empty() {
                stdout.trim()
            } else {
                stderr.trim()
            };
            return Err(if detail.is_empty() {
                "发起网络来源发现失败。".to_string()
            } else {
                detail.chars().take(420).collect()
            });
        }
        Ok(format!(
            "已在 {} 中发起 {} 研究任务「{}」，完成后可在笔记本中刷新来源查看。",
            if src == "drive" { "Google Drive" } else { "Web" },
            if md == "deep" { "Deep Research" } else { "Fast Research" },
            clean_query
        ))
    }).await
}

#[tauri::command]
pub async fn notebooklm_list_artifacts(
    notebook_id: String,
    profile: Option<String>,
) -> Result<Vec<NotebookArtifact>, String> {
    run_blocking(move || {
        let notebook_id = validate_identifier(&notebook_id, "笔记本 ID")?;
        let profile = sanitize_profile(profile)?;
        let mut args = vec![
            "studio".to_string(),
            "status".to_string(),
            notebook_id,
            "--full".to_string(),
            "--json".to_string(),
        ];
        append_profile_arg(&mut args, &profile);
        let value = run_nlm_json(args, CLI_TIMEOUT)?;
        Ok(parse_artifacts_value(&value))
    }).await
}

#[tauri::command]
pub async fn notebooklm_create_artifact(
    notebook_id: String,
    kind: String,
    instructions: Option<String>,
    language: Option<String>,
    source_ids: Option<Vec<String>>,
    profile: Option<String>,
) -> Result<NotebookArtifact, String> {
    run_blocking(move || {
        let notebook_id = validate_identifier(&notebook_id, "笔记本 ID")?;
        let profile = sanitize_profile(profile)?;
        let source_csv = sanitize_source_ids(source_ids)?;
        let normalized = normalize_artifact_kind(&kind);
        let lang = language
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let inst = instructions
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let mut args = match normalized.as_str() {
            "audio" => vec!["audio".to_string(), "create".to_string(), notebook_id],
            "video" => vec!["video".to_string(), "create".to_string(), notebook_id],
            "slides" => vec!["slides".to_string(), "create".to_string(), notebook_id],
            "mind_map" => {
                let mut v = vec!["mindmap".to_string(), "create".to_string(), notebook_id];
                if let Some(title) = inst {
                    v.push("--title".to_string());
                    v.push(title.chars().take(60).collect());
                }
                v
            }
            "report" => vec![
                "report".to_string(),
                "create".to_string(),
                notebook_id,
                "--format".to_string(),
                "Briefing Doc".to_string(),
            ],
            "study_guide" => vec![
                "report".to_string(),
                "create".to_string(),
                notebook_id,
                "--format".to_string(),
                "Study Guide".to_string(),
            ],
            "flashcards" => vec!["flashcards".to_string(), "create".to_string(), notebook_id],
            "quiz" => vec!["quiz".to_string(), "create".to_string(), notebook_id],
            "infographic" => vec!["infographic".to_string(), "create".to_string(), notebook_id],
            "site" => vec!["site".to_string(), "create".to_string(), notebook_id],
            "comic" => vec!["comic".to_string(), "create".to_string(), notebook_id],
            other => return Err(format!("暂不支持生成此类 Studio 产物：{other}")),
        };

        let supports_language = matches!(
            normalized.as_str(),
            "audio" | "video" | "slides" | "report" | "study_guide" | "infographic" | "site" | "comic"
        );
        let supports_focus = matches!(
            normalized.as_str(),
            "audio" | "video" | "slides" | "flashcards" | "quiz" | "infographic" | "site" | "comic"
        );

        if supports_language {
            if let Some(l) = lang {
                args.push("--language".to_string());
                args.push(l.to_string());
            }
        }
        if supports_focus {
            if let Some(i) = inst {
                args.push("--focus".to_string());
                args.push(i.to_string());
            }
        }
        if let Some(csv) = source_csv {
            args.push("--source-ids".to_string());
            args.push(csv);
        }
        args.push("--confirm".to_string());
        args.push("--json".to_string());
        append_profile_arg(&mut args, &profile);

        let value = run_nlm_json(args, CLI_LONG_TIMEOUT)?;
        let target = value.get("artifact").unwrap_or(&value);
        Ok(NotebookArtifact {
            id: first_string(target, &["id", "artifact_id", "artifactId"])
                .unwrap_or_else(|| format!("art-{}", uuid::Uuid::new_v4().simple())),
            title: first_string(target, &["title", "name"]).unwrap_or_else(|| normalized.clone()),
            kind: normalized,
            status: first_string(target, &["status", "state"])
                .unwrap_or_else(|| "pending".to_string()),
            created_at: first_string(target, &["created_at", "createdAt"]),
        })
    }).await
}

#[tauri::command]
pub async fn notebooklm_download_artifact(
    app: AppHandle,
    notebook_id: String,
    artifact_id: String,
    kind: String,
    title: String,
    profile: Option<String>,
) -> Result<DownloadedArtifact, String> {
    run_blocking(move || {
        let notebook_id = validate_identifier(&notebook_id, "笔记本 ID")?;
        let artifact_id = validate_identifier(&artifact_id, "产物 ID")?;
        let profile = sanitize_profile(profile)?;
        let normalized = normalize_artifact_kind(&kind);
        let root = require_root(&app)?;
        let out_dir = root.join(".seamind").join("notebooklm").join("artifacts");
        std::fs::create_dir_all(&out_dir)
            .map_err(|e| format!("无法创建 NotebookLM 产物目录：{e}"))?;

        let ext = artifact_extension(&normalized);
        let dest = unique_file_path(&out_dir, if title.trim().is_empty() { &normalized } else { &title }, ext);
        let nlm = require_nlm_binary()?;

        let args = vec![
            "download".to_string(),
            download_subcommand(&normalized).to_string(),
            notebook_id,
            "--id".to_string(),
            artifact_id,
            "--output".to_string(),
            dest.to_string_lossy().to_string(),
        ];
        // nlm download subcommands accept NLM_PROFILE, not --profile.
        let mut cmd = Command::new(nlm);
        cmd.args(args);
        if let Some(name) = profile {
            cmd.env("NLM_PROFILE", name);
        }
        let output = transport::run_piped(cmd, CLI_LONG_TIMEOUT, None, None)?;
        if !output.status.success() {
            return Err(cli_error(&output));
        }
        if !dest.is_file() {
            return Err("下载命令已结束，但未找到本地产物文件。".to_string());
        }
        let meta = std::fs::metadata(&dest).map_err(|e| format!("无法读取下载文件信息：{e}"))?;
        if meta.len() == 0 {
            return Err("下载的产物为空，请刷新产物状态后重试。".into());
        }
        if matches!(ext, "m4a" | "mp4" | "png" | "pdf") {
            app.asset_protocol_scope().allow_file(&dest)
                .map_err(|e| format!("无法读取 NotebookLM 产物：{e}"))?;
        }
        let text_content = if matches!(ext, "json" | "md" | "txt" | "html") && meta.len() <= MAX_ARTIFACT_TEXT_BYTES {
            std::fs::read_to_string(&dest).ok()
        } else {
            None
        };

        Ok(DownloadedArtifact {
            local_path: dest.to_string_lossy().to_string(),
            relative_path: Some(relative_from_root(&root, &dest)),
            kind: normalized,
            title: if title.trim().is_empty() {
                dest.file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("NotebookLM 产物")
                    .to_string()
            } else {
                title.trim().to_string()
            },
            byte_size: meta.len(),
            text_content,
        })
    }).await
}

#[tauri::command]
pub async fn notebooklm_get_mcp_config(profile: Option<String>) -> Result<NotebookMcpConfig, String> {
    run_blocking(move || {
        let profile = sanitize_profile(profile)?;
        let mcp = find_binary("notebooklm-mcp");
        let command = mcp
            .as_ref()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|| "notebooklm-mcp".to_string());
        let mut args = Vec::new();
        let mut claude_cmd = "claude mcp add --scope user gemini-notebook-mcp notebooklm-mcp".to_string();
        if let Some(p) = &profile {
            args.push("--profile".to_string());
            args.push(p.clone());
            claude_cmd.push_str(&format!(" -- --profile {p}"));
        }
        let config_json = serde_json::to_string_pretty(&serde_json::json!({
            "mcpServers": {
                "gemini-notebook-mcp": {
                    "command": command,
                    "args": args,
                }
            }
        }))
        .unwrap_or_default();

        Ok(NotebookMcpConfig {
            available: mcp.is_some(),
            command,
            args,
            claude_add_command: claude_cmd,
            config_json,
        })
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn validates_profiles_urls_and_identifiers() {
        assert!(validate_identifier("--output=file", "来源 ID").is_err());
        assert_eq!(sanitize_profile(None).unwrap(), None);
        assert_eq!(sanitize_profile(Some("  ".to_string())).unwrap(), None);
        assert_eq!(
            sanitize_profile(Some("work_2026-a".to_string())).unwrap(),
            Some("work_2026-a".to_string())
        );
        assert!(sanitize_profile(Some("bad profile; rm".to_string())).is_err());
        assert!(validate_identifier("nb_123-abc", "ID").is_ok());
        assert!(validate_identifier("nb 123", "ID").is_err());
        assert!(validate_http_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ").is_ok());
        assert!(validate_http_url("file:///C:/secret.txt").is_err());
        assert_eq!(
            validate_loopback_cdp_url("http://127.0.0.1:18800/").unwrap(),
            "http://127.0.0.1:18800"
        );
        assert!(validate_loopback_cdp_url("http://localhost:9222").is_ok());
        assert!(validate_loopback_cdp_url("http://example.com:9222").is_err());
        assert!(validate_cookie_file_path("").is_err());
    }

    #[test]
    fn extracts_and_parses_nlm_json_payloads_with_ansi_noise() {
        let raw = "\x1b[32mOK\x1b[0m\n{\"notebooks\":[{\"id\":\"nb-1\",\"title\":\"Linear Algebra\",\"source_count\":4}]}";
        let value = extract_json_value(raw).unwrap();
        let list = parse_notebooks_value(&value);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, "nb-1");
        assert_eq!(list[0].title, "Linear Algebra");
        assert_eq!(list[0].source_count, Some(4));

        let query = parse_query_value(&json!({
            "answer": "Eigenvalues satisfy Av = λv.",
            "citations": [{ "label": "1", "text": "Chapter 6", "source_id": "s-1" }]
        })).unwrap();
        assert_eq!(query.answer, "Eigenvalues satisfy Av = λv.");
        assert_eq!(query.citations.len(), 1);
        assert_eq!(query.citations[0].source_id.as_deref(), Some("s-1"));

        let artifacts = parse_artifacts_value(&json!({
            "artifacts": [
                { "id": "a-1", "type": "Audio Overview", "status": "completed", "title": "Ep 1" },
                { "id": "a-2", "type": "infographic", "status": "ready", "title": "Map" },
                { "id": "a-3", "type": "Interactive Site", "status": "ready", "title": "Web" },
                { "id": "a-4", "type": "comic", "status": "pending", "title": "Strip" }
            ]
        }));
        assert_eq!(artifacts.len(), 4);
        assert_eq!(artifacts[0].kind, "audio");
        assert_eq!(artifacts[0].status, "completed");
        assert_eq!(artifacts[1].kind, "infographic");
        assert_eq!(artifacts[2].kind, "site");
        assert_eq!(artifacts[3].kind, "comic");
        assert_eq!(download_subcommand("slides"), "slide-deck");
        assert_eq!(download_subcommand("mind_map"), "mind-map");
        assert_eq!(artifact_extension("infographic"), "png");
        assert_eq!(artifact_extension("site"), "html");
        assert_eq!(artifact_extension("comic"), "pdf");

        let desc = parse_description_value(&json!({
            "summary": "Overview text.",
            "suggested_topics": ["How does memory work?", {"question": "What is a stack frame?"}]
        }));
        assert_eq!(desc.summary, "Overview text.");
        assert_eq!(desc.suggested_topics.len(), 2);
    }

    #[test]
    fn nlm_query_and_summary_keep_full_text_and_numbered_references() {
        let body = "系统与内存 ".repeat(12000);
        let result = parse_query_value(&json!({"result":{
            "answer":body,
            "conversation_id":"chat",
            "citations":{"7":"src"},
            "references":[{"citation_number":7,"source_id":"src","cited_text":"original"}]
        }})).unwrap();
        assert_eq!(result.answer, body);
        assert_eq!(result.citations.len(), 1);
        assert_eq!(result.citations[0].label, "[7]");
        assert_eq!(result.citations[0].text.as_deref(), Some("original"));
        let map = parse_query_value(&json!({"answer":"A","citations":{"10":"b","2":"a"}})).unwrap();
        assert_eq!(map.citations[0].source_id.as_deref(), Some("a"));
        assert!(parse_query_value(&json!({"answer":""})).is_err());
        let desc = parse_description_value(&json!({"description":"概览", "suggested_topics":[{"question":"Q"}]}));
        assert_eq!(desc.summary, "概览");
        assert_eq!(desc.suggested_topics, vec!["Q"]);
    }

    #[test]
    fn environment_and_config_serialize_as_camel_case() {
        let env = NotebookEnvironment {
            installed: false,
            cli_path: None,
            cli_version: None,
            mcp_installed: false,
            mcp_path: None,
            uv_installed: true,
            uv_path: Some("uv".to_string()),
            chrome_installed: true,
            chrome_path: None,
            has_login: false,
            profiles: vec![],
            install_command: "uv tool install notebooklm-mcp-cli".to_string(),
            login_command: "nlm login".to_string(),
        };
        let value = serde_json::to_value(env).unwrap();
        assert_eq!(value.get("mcpInstalled"), Some(&json!(false)));
        assert_eq!(value.get("hasLogin"), Some(&json!(false)));
        assert!(value.get("has_login").is_none());
    }
}
