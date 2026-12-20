use base64::Engine as _;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::watch;
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

#[path = "paper_document.rs"]
mod paper_document;
use paper_document::{
    inline_xhtml, mathml, sanitize_table_html, table_needs_review, table_to_markdown, table_xhtml,
};

const MINERU_ROOT_DIR_NAME: &str = "paper_mineru";
const MINERU_CONFIG_FILE: &str = "config.json";
const MINERU_VENV_DIR_NAME: &str = "venv";
const MINERU_SCHEMA_VERSION: u32 = 1;
const MINERU_PROBE_TIMEOUT_SECS: u64 = 6;
const MINERU_RUN_TIMEOUT_SECS: u64 = 1_800; // 30 min for large multi-column/scanned papers
const MINERU_INSTALL_TIMEOUT_SECS: u64 = 1_800;
const MAX_ZIP_EXTRACT_BYTES: u64 = 512 * 1024 * 1024;
const MAX_ZIP_EXTRACT_FILES: usize = 5_000;
const MAX_LOCAL_HTTP_PDF_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Default, Clone)]
pub struct MineruState {
    active_jobs: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
    install_cancel: Arc<Mutex<Option<watch::Sender<bool>>>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MineruConfig {
    /// "auto" | "local_cli" | "wsl_cli" | "local_http"
    pub runtime: String,
    /// "pipeline" | "hybrid-auto-engine" | "vlm-auto-engine" | "vlm-http-client"
    pub backend: String,
    /// "auto" | "cuda" | "cpu"
    pub device: String,
    /// "ch" | "en" | "japan" | "korean" | "chinese_cht"
    pub lang: String,
    /// "auto" | "txt" | "ocr"
    pub parse_method: String,
    pub formula_enable: bool,
    pub table_enable: bool,
    /// "modelscope" | "huggingface" | "local"
    pub model_source: String,
    pub executable_path: Option<String>,
    pub wsl_distro: Option<String>,
    /// 仅允许本机或局域网自建 mineru-api / vlm-http-client 地址
    pub local_server_url: Option<String>,
}

impl Default for MineruConfig {
    fn default() -> Self {
        Self {
            runtime: "auto".to_string(),
            backend: "pipeline".to_string(),
            device: "auto".to_string(),
            lang: "ch".to_string(),
            parse_method: "auto".to_string(),
            formula_enable: true,
            table_enable: true,
            model_source: "modelscope".to_string(),
            executable_path: None,
            wsl_distro: None,
            local_server_url: Some("http://127.0.0.1:8000".to_string()),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MineruGpuInfo {
    pub name: String,
    pub vram_mb: u64,
    pub recommended_backend: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MineruRuntimeProbe {
    pub available: bool,
    pub executable: Option<String>,
    pub version: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MineruWslProbe {
    pub available: bool,
    pub distros: Vec<String>,
    pub active_distro: Option<String>,
    pub executable: Option<String>,
    pub version: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MineruHttpProbe {
    pub available: bool,
    pub url: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MineruStatus {
    pub ready: bool,
    pub recommended_runtime: Option<String>,
    pub gpu: Option<MineruGpuInfo>,
    pub uv_available: bool,
    pub uv_path: Option<String>,
    pub python_path: Option<String>,
    pub managed_venv_dir: String,
    pub local_cli: MineruRuntimeProbe,
    pub wsl_cli: MineruWslProbe,
    pub local_http: MineruHttpProbe,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MineruBbox {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MineruContentBlock {
    pub id: usize,
    pub page_number: u32,
    /// "title" | "text" | "equation" | "image" | "table" | "list" | "code" | "discarded"
    #[serde(rename = "type")]
    pub block_type: String,
    pub text_level: Option<u8>,
    pub text: Option<String>,
    pub latex: Option<String>,
    pub html: Option<String>,
    pub image_rel_path: Option<String>,
    pub image_abs_path: Option<String>,
    pub caption: Option<String>,
    pub footnote: Option<String>,
    pub bbox: MineruBbox,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct MineruParseStats {
    pub title_count: usize,
    pub paragraph_count: usize,
    pub image_count: usize,
    pub table_count: usize,
    pub equation_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MineruParsedDocument {
    pub schema_version: u32,
    pub pdf_sha256: String,
    pub runtime: String,
    pub backend: String,
    pub device: String,
    pub parsed_at: i64,
    pub page_count: u32,
    pub markdown: String,
    pub images_dir: String,
    pub blocks: Vec<MineruContentBlock>,
    pub stats: MineruParseStats,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MineruProgressEvent {
    pub paper_id: String,
    pub pdf_sha256: String,
    /// "probing" | "running" | "normalizing" | "done" | "error" | "cancelled"
    pub stage: String,
    pub percent: u8,
    pub message: String,
    pub log_line: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MineruInstallProgressEvent {
    /// "preparing" | "venv" | "mineru" | "cuda_torch" | "verifying" | "done" | "error" | "cancelled"
    pub stage: String,
    pub percent: u8,
    pub message: String,
    pub log_line: Option<String>,
    pub done: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MineruEpubResult {
    pub epub_path: String,
    pub title: String,
    pub chapter_count: usize,
    pub image_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MineruExportFilesResult {
    pub output_dir: String,
    pub markdown_path: String,
    pub image_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MineruManifest {
    schema_version: u32,
    pdf_sha256: String,
    runtime: String,
    backend: String,
    device: String,
    parsed_at: i64,
    page_count: u32,
    stats: MineruParseStats,
}

// ============================================================================
// Helpers: Paths, Config, Sanitization, Validation
// ============================================================================

fn now_epoch_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn hidden_tokio_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn mineru_root_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("无法获取应用数据目录：{e}"))?;
    Ok(base.join(MINERU_ROOT_DIR_NAME))
}

fn mineru_config_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(mineru_root_dir(app)?.join(MINERU_CONFIG_FILE))
}

fn managed_venv_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(mineru_root_dir(app)?.join(MINERU_VENV_DIR_NAME))
}

fn managed_venv_mineru_exe(venv_dir: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        venv_dir.join("Scripts").join("mineru.exe")
    }
    #[cfg(not(windows))]
    {
        venv_dir.join("bin").join("mineru")
    }
}

fn managed_venv_python_exe(venv_dir: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        venv_dir.join("Scripts").join("python.exe")
    }
    #[cfg(not(windows))]
    {
        venv_dir.join("bin").join("python")
    }
}

fn normalize_sha256(hash: &str) -> Result<String, String> {
    let trimmed = hash.trim();
    if trimmed.len() == 64 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        Ok(trimmed.to_ascii_lowercase())
    } else {
        Err("PDF 文件 SHA-256 指纹无效。".to_string())
    }
}

fn paper_cache_dir(app: &AppHandle, pdf_sha256: &str) -> Result<PathBuf, String> {
    let hash = normalize_sha256(pdf_sha256)?;
    Ok(mineru_root_dir(app)?.join(hash))
}

fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "无法获取目标文件的父目录。".to_string())?;
    fs::create_dir_all(parent).map_err(|e| format!("无法创建目录：{e}"))?;
    let temp_name = format!(
        "{}.{}.tmp",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("mineru"),
        Uuid::new_v4().simple()
    );
    let temp_path = parent.join(temp_name);
    fs::write(&temp_path, bytes).map_err(|e| format!("写入临时文件失败：{e}"))?;
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&temp_path, path).map_err(|e| {
        let _ = fs::remove_file(&temp_path);
        format!("保存缓存文件失败：{e}")
    })
}

fn sanitize_config(mut config: MineruConfig) -> Result<MineruConfig, String> {
    config.runtime = match config.runtime.trim() {
        "local_cli" => "local_cli",
        "wsl_cli" => "wsl_cli",
        "local_http" => "local_http",
        _ => "auto",
    }
    .to_string();

    config.backend = match config.backend.trim() {
        "flash" => "flash",
        "basic" => "basic",
        "standard" => "standard",
        "advanced" => "advanced",
        "hybrid-auto-engine" => "hybrid-auto-engine",
        "vlm-auto-engine" => "vlm-auto-engine",
        "vlm-transformers" => "vlm-transformers",
        "vlm-http-client" => "vlm-http-client",
        _ => "pipeline",
    }
    .to_string();

    config.device = match config.device.trim() {
        "cuda" => "cuda",
        "cpu" => "cpu",
        _ => "auto",
    }
    .to_string();

    config.lang = match config.lang.trim() {
        "en" => "en",
        "japan" => "japan",
        "korean" => "korean",
        "chinese_cht" => "chinese_cht",
        _ => "ch",
    }
    .to_string();

    config.parse_method = match config.parse_method.trim() {
        "txt" => "txt",
        "ocr" => "ocr",
        _ => "auto",
    }
    .to_string();

    config.model_source = match config.model_source.trim() {
        "huggingface" => "huggingface",
        "local" => "local",
        _ => "modelscope",
    }
    .to_string();

    config.executable_path = config
        .executable_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    config.wsl_distro = config
        .wsl_distro
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if let Some(ref distro) = config.wsl_distro {
        validate_wsl_distro_name(distro)?;
    }

    config.local_server_url = config
        .local_server_url
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty());
    if let Some(ref url_str) = config.local_server_url {
        validate_local_server_url(url_str)?;
    }

    Ok(config)
}

fn validate_wsl_distro_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > 64 || trimmed.starts_with('-') {
        return Err("无效的 WSL 发行版名称。".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ' '))
    {
        return Err("WSL 发行版名称包含非法字符。".to_string());
    }
    Ok(trimmed.to_string())
}

/// 严格校验本地/局域网自建服务地址，禁止误连外部第三方云端 API。
pub fn validate_local_server_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let parsed = url::Url::parse(trimmed).map_err(|_| {
        "本地 MinerU 服务地址格式无效，请输入如 http://127.0.0.1:8000。".to_string()
    })?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err("本地 MinerU 服务仅支持 http:// 或 https:// 协议。".to_string());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "本地 MinerU 服务地址缺少主机名。".to_string())?
        .to_ascii_lowercase();
    let is_local = host == "localhost"
        || host == "127.0.0.1"
        || host == "::1"
        || host == "[::1]"
        || host.ends_with(".local")
        || is_private_ipv4(&host);
    if !is_local {
        return Err(
            "安全策略限制：仅支持连接本机（127.0.0.1 / localhost）或局域网自建 MinerU 服务，不调用外部云端 API。"
                .to_string(),
        );
    }
    Ok(trimmed.to_string())
}

fn is_private_ipv4(host: &str) -> bool {
    let Ok(ip) = host.parse::<std::net::Ipv4Addr>() else {
        return false;
    };
    let [a, b, _, _] = ip.octets();
    a == 10 || (a == 172 && (16..=31).contains(&b)) || (a == 192 && b == 168) || a == 127
}

fn load_config_internal(app: &AppHandle) -> MineruConfig {
    let Ok(path) = mineru_config_path(app) else {
        return MineruConfig::default();
    };
    let Ok(bytes) = fs::read(path) else {
        return MineruConfig::default();
    };
    serde_json::from_slice::<MineruConfig>(&bytes)
        .ok()
        .and_then(|cfg| sanitize_config(cfg).ok())
        .unwrap_or_default()
}

pub fn windows_path_to_wsl(path: &Path) -> Result<String, String> {
    let raw = path.to_string_lossy();
    let cleaned = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    let bytes = cleaned.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        let drive = (bytes[0] as char).to_ascii_lowercase();
        let rest = cleaned[2..].replace('\\', "/");
        if rest.is_empty() {
            return Ok(format!("/mnt/{drive}"));
        }
        let rest = rest.trim_start_matches('/');
        return Ok(format!("/mnt/{drive}/{rest}"));
    }
    if cleaned.starts_with('/') {
        return Ok(cleaned.to_string());
    }
    Err(format!("无法将本地路径转换为 WSL 路径：{cleaned}"))
}

fn decode_wsl_output(bytes: &[u8]) -> String {
    if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    let zero_count = bytes.iter().filter(|&&b| b == 0).count();
    if bytes.len() >= 4 && bytes.len() % 2 == 0 && zero_count * 4 >= bytes.len() {
        let units: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    String::from_utf8_lossy(bytes).into_owned()
}

fn parse_wsl_distro_names(raw: &str) -> Vec<String> {
    let mut default_distros = Vec::new();
    let mut normal_distros = Vec::new();
    for line in raw.lines() {
        let cleaned = line.trim_matches(|c: char| c == '\u{feff}' || c.is_whitespace());
        if cleaned.is_empty() {
            continue;
        }
        let upper = cleaned.to_ascii_uppercase();
        if upper.starts_with("NAME") || cleaned.starts_with("名称") {
            continue;
        }
        let is_default = cleaned.starts_with('*');
        let body = cleaned.trim_start_matches('*').trim();
        // 按两个及以上空格拆分列（NAME / STATE / VERSION）
        let name = body.split("  ").next().unwrap_or(body).trim().to_string();
        if name.is_empty() {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        if lower.contains("docker-desktop") || lower.starts_with("rancher-desktop") {
            continue;
        }
        if validate_wsl_distro_name(&name).is_err() {
            continue;
        }
        if is_default {
            default_distros.push(name);
        } else {
            normal_distros.push(name);
        }
    }
    default_distros.extend(normal_distros);
    default_distros
}

fn shell_quote_posix(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\"'\"'"))
}

// ============================================================================
// Probing: Local GPU, uv, Python, Windows CLI, WSL2 CLI, Local HTTP
// ============================================================================

async fn probe_command_first_line(program: &str, args: &[&str]) -> Option<String> {
    let mut cmd = hidden_tokio_command(program);
    cmd.args(args);
    let output = tokio::time::timeout(Duration::from_secs(MINERU_PROBE_TIMEOUT_SECS), cmd.output())
        .await
        .ok()?
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let text = if !stdout.is_empty() { stdout } else { stderr };
    Some(
        text.lines()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("ok")
            .trim()
            .to_string(),
    )
}

async fn probe_local_gpu() -> Option<MineruGpuInfo> {
    let line = probe_command_first_line(
        "nvidia-smi",
        &[
            "--query-gpu=name,memory.total",
            "--format=csv,noheader,nounits",
        ],
    )
    .await?;
    let mut parts = line.split(',');
    let name = parts.next()?.trim().to_string();
    let vram_raw = parts.next()?.trim();
    let vram_mb = vram_raw
        .split_whitespace()
        .next()
        .and_then(|n| n.parse::<u64>().ok())
        .unwrap_or(0);
    if name.is_empty() {
        return None;
    }
    let recommended_backend = if vram_mb >= 12_000 {
        "hybrid-auto-engine".to_string()
    } else {
        "pipeline".to_string()
    };
    Some(MineruGpuInfo {
        name,
        vram_mb,
        recommended_backend,
    })
}

async fn probe_uv_binary() -> Option<String> {
    if probe_command_first_line("uv", &["--version"])
        .await
        .is_some()
    {
        return Some("uv".to_string());
    }
    #[cfg(windows)]
    {
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let candidates = [
                PathBuf::from(&profile)
                    .join(".local")
                    .join("bin")
                    .join("uv.exe"),
                PathBuf::from(&profile)
                    .join(".cargo")
                    .join("bin")
                    .join("uv.exe"),
            ];
            for path in candidates {
                if path.is_file() {
                    let s = path.to_string_lossy().into_owned();
                    if probe_command_first_line(&s, &["--version"]).await.is_some() {
                        return Some(s);
                    }
                }
            }
        }
    }
    None
}

async fn probe_python_binary() -> Option<String> {
    #[cfg(windows)]
    {
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            for ver in ["Python312", "Python311", "Python310", "Python313"] {
                let candidate = PathBuf::from(&local_app)
                    .join("Programs")
                    .join("Python")
                    .join(ver)
                    .join("python.exe");
                if candidate.is_file() {
                    let s = candidate.to_string_lossy().into_owned();
                    if probe_command_first_line(&s, &["--version"]).await.is_some() {
                        return Some(s);
                    }
                }
            }
        }
    }
    for candidate in ["python", "python3", "py"] {
        if probe_command_first_line(candidate, &["--version"])
            .await
            .is_some()
        {
            return Some(candidate.to_string());
        }
    }
    None
}

fn candidate_local_mineru_paths(app: &AppHandle, config: &MineruConfig) -> Vec<String> {
    let mut candidates = Vec::new();
    if let Some(ref custom) = config.executable_path {
        candidates.push(custom.clone());
    }
    if let Ok(venv) = managed_venv_dir(app) {
        let exe = managed_venv_mineru_exe(&venv);
        if exe.is_file() {
            candidates.push(exe.to_string_lossy().into_owned());
        }
    }
    candidates.push("mineru".to_string());
    candidates.push("magic-pdf".to_string());
    #[cfg(windows)]
    {
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let extra = [
                PathBuf::from(&profile)
                    .join(".local")
                    .join("bin")
                    .join("mineru.exe"),
                PathBuf::from(&profile)
                    .join(".local")
                    .join("share")
                    .join("uv")
                    .join("tools")
                    .join("mineru")
                    .join("Scripts")
                    .join("mineru.exe"),
                PathBuf::from(&profile)
                    .join("anaconda3")
                    .join("Scripts")
                    .join("mineru.exe"),
                PathBuf::from(&profile)
                    .join("miniconda3")
                    .join("Scripts")
                    .join("mineru.exe"),
            ];
            for path in extra {
                if path.is_file() {
                    candidates.push(path.to_string_lossy().into_owned());
                }
            }
        }
    }
    // 去重保持顺序
    let mut seen = HashSet::new();
    candidates.retain(|c| seen.insert(c.clone()));
    candidates
}

async fn probe_local_cli(app: &AppHandle, config: &MineruConfig) -> MineruRuntimeProbe {
    for exe in candidate_local_mineru_paths(app, config) {
        // 如果看起来像绝对路径但不存在，跳过避免多余 spawn
        if (exe.contains('\\') || exe.contains('/')) && !Path::new(&exe).is_file() {
            continue;
        }
        if let Some(ver) = probe_command_first_line(&exe, &["--version"]).await {
            return MineruRuntimeProbe {
                available: true,
                executable: Some(exe.clone()),
                version: Some(ver),
                message: format!("已就绪：{exe}"),
            };
        }
    }
    MineruRuntimeProbe {
        available: false,
        executable: None,
        version: None,
        message:
            "未检测到本机 Windows MinerU CLI，可在设置中一键创建独立虚拟环境安装，或指定现有路径。"
                .to_string(),
    }
}

async fn probe_wsl_cli(config: &MineruConfig) -> MineruWslProbe {
    #[cfg(not(windows))]
    {
        let _ = config;
        return MineruWslProbe {
            available: false,
            distros: Vec::new(),
            active_distro: None,
            executable: None,
            version: None,
            message: "非 Windows 平台无需 WSL 通道。".to_string(),
        };
    }

    #[cfg(windows)]
    {
        let mut list_cmd = hidden_tokio_command("wsl.exe");
        list_cmd.args(["-l", "-v"]);
        let output = match tokio::time::timeout(
            Duration::from_secs(MINERU_PROBE_TIMEOUT_SECS),
            list_cmd.output(),
        )
        .await
        {
            Ok(Ok(out)) if out.status.success() => out,
            _ => {
                return MineruWslProbe {
                    available: false,
                    distros: Vec::new(),
                    active_distro: None,
                    executable: None,
                    version: None,
                    message: "未检测到可用 WSL2 发行版。".to_string(),
                };
            }
        };

        let distros = parse_wsl_distro_names(&decode_wsl_output(&output.stdout));
        if distros.is_empty() {
            return MineruWslProbe {
                available: false,
                distros,
                active_distro: None,
                executable: None,
                version: None,
                message: "未发现已安装的 Linux 发行版。".to_string(),
            };
        }

        let target_distro = config
            .wsl_distro
            .as_ref()
            .filter(|d| distros.contains(d))
            .cloned()
            .unwrap_or_else(|| distros[0].clone());

        let probe_script = r#"for p in "$(command -v mineru 2>/dev/null)" "$HOME/.local/bin/mineru" "$HOME/.venvs/mineru/bin/mineru" "$HOME/mineru/.venv/bin/mineru" "$HOME/miniconda3/bin/mineru" "$HOME/anaconda3/bin/mineru"; do if [ -n "$p" ] && [ -x "$p" ]; then ver="$("$p" --version 2>&1 | head -n 1)"; echo "$p|||$ver"; exit 0; fi; done; exit 1"#;
        let mut check_cmd = hidden_tokio_command("wsl.exe");
        check_cmd.args(["-d", &target_distro, "--", "bash", "-lc", probe_script]);

        if let Ok(Ok(res)) = tokio::time::timeout(
            Duration::from_secs(MINERU_PROBE_TIMEOUT_SECS),
            check_cmd.output(),
        )
        .await
        {
            if res.status.success() {
                let text = String::from_utf8_lossy(&res.stdout).trim().to_string();
                if let Some((exe, ver)) = text.split_once("|||") {
                    return MineruWslProbe {
                        available: true,
                        distros,
                        active_distro: Some(target_distro.clone()),
                        executable: Some(exe.trim().to_string()),
                        version: Some(ver.trim().to_string()),
                        message: format!("WSL2 ({target_distro}) 已检测到 MinerU GPU/CLI 环境。"),
                    };
                }
            }
        }

        MineruWslProbe {
            available: false,
            distros,
            active_distro: Some(target_distro.clone()),
            executable: None,
            version: None,
            message: format!("已发现 WSL2 ({target_distro})，但该发行版内尚未安装 mineru。"),
        }
    }
}

async fn probe_local_http(config: &MineruConfig) -> MineruHttpProbe {
    let Some(ref raw_url) = config.local_server_url else {
        return MineruHttpProbe {
            available: false,
            url: None,
            message: "未配置本地 mineru-api 服务地址。".to_string(),
        };
    };
    let Ok(base_url) = validate_local_server_url(raw_url) else {
        return MineruHttpProbe {
            available: false,
            url: Some(raw_url.clone()),
            message: "服务地址必须为本机或局域网地址。".to_string(),
        };
    };
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .no_proxy()
        .build()
    else {
        return MineruHttpProbe {
            available: false,
            url: Some(base_url),
            message: "HTTP 客户端初始化失败。".to_string(),
        };
    };
    for suffix in ["/openapi.json", "/docs", "/health", "/v1/models"] {
        let target = format!("{base_url}{suffix}");
        if let Ok(resp) = client.get(&target).send().await {
            if resp.status().is_success() || resp.status().as_u16() == 405 {
                return MineruHttpProbe {
                    available: true,
                    url: Some(base_url.clone()),
                    message: format!("本地自建服务在线：{base_url}"),
                };
            }
        }
    }
    MineruHttpProbe {
        available: false,
        url: Some(base_url.clone()),
        message: format!("本地服务 {base_url} 未启动（可选运行 `mineru-api --port 8000`）。"),
    }
}

// ============================================================================
// Normalization: MinerU v1 / v2 content_list.json + middle.json + images/
// ============================================================================

fn extract_page_sizes_from_middle(middle_val: &Value) -> HashMap<u32, (f64, f64)> {
    let mut map = HashMap::new();
    let Some(pdf_info) = middle_val.get("pdf_info").and_then(|v| v.as_array()) else {
        return map;
    };
    for (idx, page) in pdf_info.iter().enumerate() {
        let page_idx = page
            .get("page_idx")
            .and_then(|v| v.as_u64())
            .map(|v| v as u32)
            .unwrap_or(idx as u32);
        if let Some(size) = page.get("page_size").and_then(|v| v.as_array()) {
            if size.len() >= 2 {
                let w = size[0].as_f64().unwrap_or(0.0);
                let h = size[1].as_f64().unwrap_or(0.0);
                if w > 1.0 && h > 1.0 {
                    map.insert(page_idx, (w, h));
                }
            }
        }
    }
    map
}

fn normalize_bbox(raw: Option<&Value>, page_size: Option<(f64, f64)>) -> MineruBbox {
    let Some(arr) = raw.and_then(|v| v.as_array()) else {
        return MineruBbox {
            x: 0.05,
            y: 0.05,
            width: 0.9,
            height: 0.05,
        };
    };
    if arr.len() < 4 {
        return MineruBbox {
            x: 0.05,
            y: 0.05,
            width: 0.9,
            height: 0.05,
        };
    }
    let x0 = arr[0].as_f64().unwrap_or(0.0);
    let y0 = arr[1].as_f64().unwrap_or(0.0);
    let x1 = arr[2].as_f64().unwrap_or(x0);
    let y1 = arr[3].as_f64().unwrap_or(y0);

    let max_coord = x0.abs().max(y0.abs()).max(x1.abs()).max(y1.abs());
    let (nx0, ny0, nx1, ny1) = if max_coord <= 1.05 {
        (x0, y0, x1, y1)
    } else if max_coord <= 1005.0 && page_size.map(|(w, h)| w.max(h) <= 1005.0).unwrap_or(true) {
        // MinerU content_list 标准 0..1000 归一化坐标
        (x0 / 1000.0, y0 / 1000.0, x1 / 1000.0, y1 / 1000.0)
    } else if let Some((w, h)) = page_size {
        (x0 / w, y0 / h, x1 / w, y1 / h)
    } else {
        (x0 / 1000.0, y0 / 1000.0, x1 / 1000.0, y1 / 1000.0)
    };

    let cx0 = nx0.clamp(0.0, 1.0);
    let cy0 = ny0.clamp(0.0, 1.0);
    let cx1 = nx1.clamp(cx0, 1.0);
    let cy1 = ny1.clamp(cy0, 1.0);
    MineruBbox {
        x: cx0,
        y: cy0,
        width: (cx1 - cx0).max(0.015).min(1.0 - cx0),
        height: (cy1 - cy0).max(0.012).min(1.0 - cy0),
    }
}

fn value_text_or_joined(val: Option<&Value>) -> Option<String> {
    let v = val?;
    match v {
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        }
        Value::Array(items) => {
            let mut parts = Vec::new();
            for item in items {
                match item {
                    Value::String(s) if !s.trim().is_empty() => parts.push(s.trim().to_string()),
                    Value::Object(obj) => {
                        if let Some(c) = obj.get("content").and_then(|x| x.as_str()) {
                            let t = c.trim();
                            if !t.is_empty() {
                                parts.push(t.to_string());
                            }
                        } else if let Some(c) = obj.get("text").and_then(|x| x.as_str()) {
                            let t = c.trim();
                            if !t.is_empty() {
                                parts.push(t.to_string());
                            }
                        }
                    }
                    _ => {}
                }
            }
            if parts.is_empty() {
                None
            } else {
                Some(parts.join("\n"))
            }
        }
        Value::Object(obj) => {
            if let Some(s) = value_text_or_joined(obj.get("content")) {
                return Some(s);
            }
            value_text_or_joined(obj.get("text"))
        }
        _ => None,
    }
}

fn strip_math_delimiters(raw: &str) -> String {
    let s = raw.trim();
    if let Some(inner) = s.strip_prefix("$$").and_then(|v| v.strip_suffix("$$")) {
        return inner.trim().to_string();
    }
    if let Some(inner) = s.strip_prefix(r"\[").and_then(|v| v.strip_suffix(r"\]")) {
        return inner.trim().to_string();
    }
    if let Some(inner) = s.strip_prefix('$').and_then(|v| v.strip_suffix('$')) {
        return inner.trim().to_string();
    }
    s.to_string()
}

fn inline_mineru_content(value: Option<&Value>) -> Option<String> {
    let Some(spans) = value.and_then(Value::as_array) else {
        return value_text_or_joined(value);
    };
    let parts: Vec<_> = spans
        .iter()
        .filter_map(|span| {
            let text = value_text_or_joined(Some(span))?;
            match span.get("type").and_then(Value::as_str) {
                Some("inline_equation" | "inline_formula") => {
                    Some(format!("{0}{1}{0}", '$', strip_math_delimiters(&text)))
                }
                _ => Some(text),
            }
        })
        .collect();
    (!parts.is_empty()).then(|| parts.join(" "))
}

fn normalize_image_rel_path(raw: &str) -> Option<String> {
    let cleaned = raw.trim().replace('\\', "/");
    if cleaned.is_empty() {
        return None;
    }
    let file_name = Path::new(&cleaned).file_name()?.to_str()?.trim();
    if file_name.is_empty() || file_name.contains("..") {
        return None;
    }
    Some(format!("images/{file_name}"))
}

fn parse_single_mineru_block(
    item: &Value,
    default_page_idx: u32,
    next_id: usize,
    images_dir: &Path,
    page_sizes: &HashMap<u32, (f64, f64)>,
) -> Option<MineruContentBlock> {
    let obj = item.as_object()?;
    let raw_type = obj
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or("text")
        .trim()
        .to_ascii_lowercase();

    let page_idx = obj
        .get("page_idx")
        .and_then(|v| v.as_u64())
        .map(|v| v as u32)
        .unwrap_or(default_page_idx);
    let page_number = page_idx.saturating_add(1);
    let bbox = normalize_bbox(obj.get("bbox"), page_sizes.get(&page_idx).copied());

    // 兼容 MinerU v2 的嵌套 content 字段与 v1 的扁平字段
    let content_obj = obj.get("content").and_then(|v| v.as_object());

    let mut block_type = match raw_type.as_str() {
        "title" | "heading" => "title",
        "equation" | "interline_equation" | "formula" => "equation",
        "image" | "figure" | "chart" => "image",
        "table" => "table",
        "list" => "list",
        "code" => "code",
        "discarded" | "page_header" | "page_footer" | "page_number" | "header" | "footer"
        | "aside_text" => "discarded",
        _ => "text",
    }
    .to_string();

    let text_level = obj
        .get("text_level")
        .or_else(|| content_obj.and_then(|c| c.get("level")))
        .and_then(|v| v.as_u64())
        .map(|v| v.clamp(1, 6) as u8);

    if block_type == "text" && text_level.is_some() {
        block_type = "title".to_string();
    }

    let raw_text = value_text_or_joined(obj.get("text"))
        .or_else(|| value_text_or_joined(content_obj.and_then(|c| c.get("title_content"))))
        .or_else(|| inline_mineru_content(content_obj.and_then(|c| c.get("paragraph_content"))))
        .or_else(|| value_text_or_joined(content_obj.and_then(|c| c.get("list_items"))))
        .or_else(|| value_text_or_joined(content_obj.and_then(|c| c.get("code_content"))))
        .or_else(|| value_text_or_joined(obj.get("content")));

    let raw_img_path = obj
        .get("img_path")
        .and_then(|v| v.as_str())
        .or_else(|| {
            content_obj
                .and_then(|c| c.get("image_source"))
                .and_then(|s| s.get("path"))
                .and_then(|v| v.as_str())
        })
        .or_else(|| {
            content_obj
                .and_then(|c| c.get("img_path"))
                .and_then(|v| v.as_str())
        })
        .and_then(normalize_image_rel_path);

    let image_abs_path = raw_img_path.as_ref().and_then(|rel| {
        let name = rel.strip_prefix("images/").unwrap_or(rel);
        let full = images_dir.join(name);
        if full.is_file() {
            Some(full.to_string_lossy().into_owned())
        } else {
            None
        }
    });

    let caption = value_text_or_joined(obj.get("image_caption"))
        .or_else(|| value_text_or_joined(obj.get("table_caption")))
        .or_else(|| value_text_or_joined(obj.get("img_caption")))
        .or_else(|| value_text_or_joined(content_obj.and_then(|c| c.get("image_caption"))))
        .or_else(|| value_text_or_joined(content_obj.and_then(|c| c.get("table_caption"))));

    let footnote = value_text_or_joined(obj.get("image_footnote"))
        .or_else(|| value_text_or_joined(obj.get("table_footnote")))
        .or_else(|| value_text_or_joined(obj.get("img_footnote")))
        .or_else(|| value_text_or_joined(content_obj.and_then(|c| c.get("image_footnote"))))
        .or_else(|| value_text_or_joined(content_obj.and_then(|c| c.get("table_footnote"))));

    let html = obj
        .get("table_body")
        .and_then(|v| v.as_str())
        .or_else(|| {
            content_obj
                .and_then(|c| c.get("html"))
                .and_then(|v| v.as_str())
        })
        .map(sanitize_table_html)
        .filter(|s| !s.is_empty());

    let latex = if block_type == "equation" {
        obj.get("text")
            .and_then(|v| v.as_str())
            .or_else(|| {
                content_obj
                    .and_then(|c| c.get("math_content"))
                    .and_then(|v| v.as_str())
            })
            .or(raw_text.as_deref())
            .map(strip_math_delimiters)
            .filter(|s| !s.is_empty())
    } else {
        None
    };

    // 过滤完全空块
    let has_payload = raw_text.is_some()
        || latex.is_some()
        || html.is_some()
        || raw_img_path.is_some()
        || caption.is_some();
    if !has_payload {
        return None;
    }

    Some(MineruContentBlock {
        id: next_id,
        page_number,
        block_type,
        text_level,
        text: raw_text,
        latex,
        html,
        image_rel_path: raw_img_path,
        image_abs_path,
        caption,
        footnote,
        bbox,
    })
}

pub fn normalize_content_list_value(
    content_val: &Value,
    middle_val: Option<&Value>,
    images_dir: &Path,
) -> Vec<MineruContentBlock> {
    let page_sizes = middle_val
        .map(extract_page_sizes_from_middle)
        .unwrap_or_default();
    let mut blocks = Vec::new();
    let Some(outer) = content_val.as_array() else {
        return blocks;
    };

    // 判断是否为 content_list_v2.json（二维按页数组：[[block, ...], [block, ...]]）
    let is_nested_by_page = outer.iter().any(|v| v.is_array());
    if is_nested_by_page {
        for (page_idx, page_val) in outer.iter().enumerate() {
            if let Some(items) = page_val.as_array() {
                for item in items {
                    if let Some(block) = parse_single_mineru_block(
                        item,
                        page_idx as u32,
                        blocks.len(),
                        images_dir,
                        &page_sizes,
                    ) {
                        blocks.push(block);
                    }
                }
            }
        }
    } else {
        for item in outer {
            if let Some(block) =
                parse_single_mineru_block(item, 0, blocks.len(), images_dir, &page_sizes)
            {
                blocks.push(block);
            }
        }
    }

    blocks
}

fn compute_stats(blocks: &[MineruContentBlock]) -> (MineruParseStats, u32) {
    let mut stats = MineruParseStats::default();
    let mut max_page = 0_u32;
    for b in blocks {
        if b.page_number > max_page {
            max_page = b.page_number;
        }
        match b.block_type.as_str() {
            "title" => stats.title_count += 1,
            "text" | "list" | "code" => stats.paragraph_count += 1,
            "image" => stats.image_count += 1,
            "table" => stats.table_count += 1,
            "equation" => stats.equation_count += 1,
            _ => {}
        }
    }
    (stats, max_page.max(1))
}

fn synthesize_markdown_from_blocks(blocks: &[MineruContentBlock]) -> String {
    let mut out = String::new();
    for block in blocks {
        match block.block_type.as_str() {
            "discarded" => continue,
            "title" => {
                if let Some(ref text) = block.text {
                    let level = block.text_level.unwrap_or(2).clamp(1, 6) as usize;
                    out.push_str(&format!("{} {}\n\n", "#".repeat(level), text.trim()));
                }
            }
            "equation" => {
                if let Some(ref latex) = block.latex {
                    out.push_str(&format!("$$\n{}\n$$\n\n", latex.trim()));
                }
            }
            "image" => {
                if let Some(ref rel) = block.image_rel_path {
                    let alt = block
                        .caption
                        .as_deref()
                        .unwrap_or("论文插图")
                        .replace(['[', ']', '\n', '\r'], " ");
                    out.push_str(&format!("![{}]({})\n\n", alt.trim(), rel));
                }
                if let Some(ref cap) = block.caption {
                    out.push_str(&format!("*{}*\n\n", cap.trim()));
                }
                if let Some(ref foot) = block.footnote {
                    out.push_str(&format!("{}\n\n", foot.trim()));
                }
            }
            "table" => {
                if let Some(ref cap) = block.caption {
                    out.push_str(&format!("**{}**\n\n", cap.trim()));
                }
                let html = block.html.as_deref().map(sanitize_table_html);
                let review = html.as_deref().is_none_or(table_needs_review);
                if review {
                    out.push_str(&format!(
                        "> 原 PDF 第 {} 页 · 表格待校对\n\n",
                        block.page_number
                    ));
                }
                match (review, block.image_rel_path.as_deref(), html) {
                    (true, Some(rel), _)
                        if block
                            .image_abs_path
                            .as_deref()
                            .is_some_and(|path| Path::new(path).is_file()) =>
                    {
                        out.push_str(&format!(
                            "![原 PDF 第 {} 页表格]({})\n\n",
                            block.page_number, rel
                        ));
                    }
                    (_, _, Some(html)) => {
                        out.push_str(table_to_markdown(&html).as_deref().unwrap_or(&html).trim());
                        out.push_str("\n\n");
                    }
                    _ => {}
                }
                if let Some(ref foot) = block.footnote {
                    out.push_str(&format!("*{}*\n\n", foot.trim()));
                }
            }
            "code" => {
                if let Some(ref text) = block.text {
                    out.push_str(&format!("```\n{}\n```\n\n", text.trim()));
                }
            }
            _ => {
                if let Some(ref text) = block.text {
                    out.push_str(text.trim());
                    out.push_str("\n\n");
                }
            }
        }
    }
    out.trim().chars().map(normalize_document_char).collect()
}

fn rewrite_markdown_image_refs(markdown: &str) -> String {
    static IMG_RE: OnceLock<Regex> = OnceLock::new();
    let re = IMG_RE
        .get_or_init(|| Regex::new(r"!\[([^\]]*)\]\(([^)\r\n]+)\)").expect("valid img regex"));
    re.replace_all(markdown, |caps: &regex::Captures<'_>| {
        let alt = caps.get(1).map(|m| m.as_str()).unwrap_or("");
        let raw_target = caps.get(2).map(|m| m.as_str()).unwrap_or("").trim();
        if raw_target.starts_with("http://")
            || raw_target.starts_with("https://")
            || raw_target.starts_with("data:")
            || raw_target.starts_with("seamind-media:")
        {
            return caps[0].to_string();
        }
        if let Some(norm) = normalize_image_rel_path(raw_target) {
            format!("![{alt}]({norm})")
        } else {
            caps[0].to_string()
        }
    })
    .into_owned()
}

fn walk_files_bounded(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth == 0 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            walk_files_bounded(&path, depth - 1, out);
        } else if path.is_file() {
            out.push(path);
        }
    }
}

fn copy_extracted_images(all_files: &[PathBuf], target_images_dir: &Path) -> Result<usize, String> {
    fs::create_dir_all(target_images_dir).map_err(|e| format!("无法创建论文图片缓存目录：{e}"))?;
    let mut count = 0_usize;
    for file in all_files {
        let is_img_ext = file
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| {
                matches!(
                    e.to_ascii_lowercase().as_str(),
                    "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "svg"
                )
            })
            .unwrap_or(false);
        if !is_img_ext {
            continue;
        }
        let Some(name) = file.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.contains("..") || name.starts_with('.') {
            continue;
        }
        let dest = target_images_dir.join(name);
        if fs::copy(file, &dest).is_ok() {
            count += 1;
        }
    }
    Ok(count)
}

fn ingest_staging_into_cache(
    app: &AppHandle,
    staging_dir: &Path,
    cache_dir: &Path,
    pdf_sha256: &str,
    runtime: &str,
    backend: &str,
    device: &str,
) -> Result<MineruParsedDocument, String> {
    let mut all_files = Vec::new();
    walk_files_bounded(staging_dir, 5, &mut all_files);

    let images_dir = cache_dir.join("images");
    if images_dir.exists() {
        let _ = fs::remove_dir_all(&images_dir);
    }
    let _ = copy_extracted_images(&all_files, &images_dir)?;

    let raw_dir = cache_dir.join("raw");
    fs::create_dir_all(&raw_dir).map_err(|e| format!("无法创建原始产物目录：{e}"))?;

    // 查找 content_list_v2.json 或 content_list.json
    let content_list_file = all_files
        .iter()
        .find(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map(|n| {
                    let l = n.to_ascii_lowercase();
                    l.ends_with("content_list_v2.json")
                })
                .unwrap_or(false)
        })
        .or_else(|| {
            all_files.iter().find(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| {
                        let l = n.to_ascii_lowercase();
                        l.ends_with("content_list.json")
                    })
                    .unwrap_or(false)
            })
        })
        .cloned();

    let middle_file = all_files
        .iter()
        .find(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map(|n| {
                    let l = n.to_ascii_lowercase();
                    l.ends_with("middle.json") || l == "layout.json"
                })
                .unwrap_or(false)
        })
        .cloned();

    let md_file = all_files
        .iter()
        .filter(|p| {
            p.extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("md"))
                .unwrap_or(false)
        })
        .max_by_key(|p| fs::metadata(p).map(|m| m.len()).unwrap_or(0))
        .cloned();

    let middle_val: Option<Value> = middle_file.as_ref().and_then(|p| {
        let bytes = fs::read(p).ok()?;
        let _ = fs::write(raw_dir.join("middle.json"), &bytes);
        serde_json::from_slice(&bytes).ok()
    });

    let blocks = if let Some(ref cl_path) = content_list_file {
        let bytes = fs::read(cl_path).map_err(|e| format!("读取 content_list.json 失败：{e}"))?;
        let _ = fs::write(raw_dir.join("content_list.json"), &bytes);
        let parsed: Value = serde_json::from_slice(&bytes)
            .map_err(|e| format!("解析 content_list.json 失败：{e}"))?;
        normalize_content_list_value(&parsed, middle_val.as_ref(), &images_dir)
    } else {
        Vec::new()
    };

    let markdown = if !blocks.is_empty() {
        synthesize_markdown_from_blocks(&blocks)
    } else if let Some(ref md_path) = md_file {
        let raw_md = fs::read_to_string(md_path).unwrap_or_default();
        rewrite_markdown_image_refs(&raw_md)
    } else {
        return Err(
            "MinerU 执行结束，但输出目录中未找到 Markdown 或 content_list.json 产物。".to_string(),
        );
    };

    let (stats, block_max_page) = compute_stats(&blocks);
    let middle_pages = middle_val
        .as_ref()
        .and_then(|v| v.get("pdf_info").or_else(|| v.get("pages")))
        .and_then(|v| v.as_array())
        .map(|a| a.len() as u32)
        .unwrap_or(0);
    let page_count = block_max_page.max(middle_pages).max(1);

    let parsed_at = now_epoch_millis();
    let doc = MineruParsedDocument {
        schema_version: MINERU_SCHEMA_VERSION,
        pdf_sha256: pdf_sha256.to_string(),
        runtime: runtime.to_string(),
        backend: backend.to_string(),
        device: device.to_string(),
        parsed_at,
        page_count,
        markdown: markdown.clone(),
        images_dir: images_dir.to_string_lossy().into_owned(),
        blocks,
        stats: stats.clone(),
    };

    let manifest = MineruManifest {
        schema_version: MINERU_SCHEMA_VERSION,
        pdf_sha256: pdf_sha256.to_string(),
        runtime: runtime.to_string(),
        backend: backend.to_string(),
        device: device.to_string(),
        parsed_at,
        page_count,
        stats,
    };

    atomic_write_bytes(&cache_dir.join("full.md"), markdown.as_bytes())?;
    atomic_write_bytes(
        &cache_dir.join("manifest.json"),
        &serde_json::to_vec_pretty(&manifest).map_err(|e| format!("序列化 manifest 失败：{e}"))?,
    )?;
    atomic_write_bytes(
        &cache_dir.join("normalized.json"),
        &serde_json::to_vec(&doc).map_err(|e| format!("序列化解析结果失败：{e}"))?,
    )?;

    let _ = app
        .asset_protocol_scope()
        .allow_directory(&images_dir, true);

    Ok(doc)
}

/// 安全解压本地 `mineru-api` 返回的 ZIP 包（防 Zip Slip 路径穿越 + 体积/文件数上限）
pub fn safe_extract_zip_bytes(zip_bytes: &[u8], dest_dir: &Path) -> Result<usize, String> {
    fs::create_dir_all(dest_dir).map_err(|e| format!("无法创建 ZIP 解压目录：{e}"))?;
    let reader = Cursor::new(zip_bytes);
    let mut archive =
        ZipArchive::new(reader).map_err(|e| format!("本地服务返回的 ZIP 包无效：{e}"))?;
    if archive.len() > MAX_ZIP_EXTRACT_FILES {
        return Err("解析结果 ZIP 内文件数量超出安全上限。".to_string());
    }
    let mut total_bytes = 0_u64;
    let mut extracted = 0_usize;
    for i in 0..archive.len() {
        let mut file = archive
            .by_index(i)
            .map_err(|e| format!("读取 ZIP 条目失败：{e}"))?;
        let Some(enclosed) = file.enclosed_name().map(|p| p.to_path_buf()) else {
            return Err("检测到非法的 ZIP 路径穿越条目，已拒绝解压。".to_string());
        };
        if enclosed.components().any(|c| {
            matches!(
                c,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        }) {
            return Err("检测到非法的 ZIP 路径穿越条目，已拒绝解压。".to_string());
        }
        let out_path = dest_dir.join(&enclosed);
        if file.is_dir() {
            fs::create_dir_all(&out_path).map_err(|e| format!("创建目录失败：{e}"))?;
            continue;
        }
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败：{e}"))?;
        }
        let mut out_file =
            fs::File::create(&out_path).map_err(|e| format!("创建解压文件失败：{e}"))?;
        let mut buf = [0_u8; 32 * 1024];
        loop {
            let n = file
                .read(&mut buf)
                .map_err(|e| format!("解压 ZIP 内容失败：{e}"))?;
            if n == 0 {
                break;
            }
            total_bytes = total_bytes.saturating_add(n as u64);
            if total_bytes > MAX_ZIP_EXTRACT_BYTES {
                return Err("ZIP 解压总体积超出安全上限（512 MB）。".to_string());
            }
            out_file
                .write_all(&buf[..n])
                .map_err(|e| format!("写入解压文件失败：{e}"))?;
        }
        extracted += 1;
    }
    Ok(extracted)
}

// ============================================================================
// Execution Backends: Local CLI, WSL2 GPU CLI, Local Self-Hosted HTTP Server
// ============================================================================

const MINERU_V4_RUNNER_SCRIPT: &str = r#"
import json, os, pathlib, sys
from mineru.parser.mineru_parser import MinerUParser
from mineru.render import render_content_list, render_markdown
from docvortex.export import materialize_middle

pdf_path = pathlib.Path(sys.argv[1])
out_dir = pathlib.Path(sys.argv[2])
tier = sys.argv[3]
parse_mode = sys.argv[4]
image_analysis = sys.argv[5].lower() == "true"

print(f"[Seamind-MinerU] 18% 初始化 MinerU 4.x 本地引擎 (tier={tier}, mode={parse_mode})...", flush=True)
parser = MinerUParser(tier=tier, parse_mode=parse_mode, image_analysis=image_analysis)
print("[Seamind-MinerU] 32% 正在执行本地版面分析、公式与表格识别（首次运行会自动从 ModelScope 缓存权重）...", flush=True)
result = parser.parse(pdf_path)
print("[Seamind-MinerU] 82% 正在导出 Markdown、结构化坐标与独立图片资产...", flush=True)
middle, assets = materialize_middle(result.middle_json)
out_dir.mkdir(parents=True, exist_ok=True)
img_dir = out_dir / "images"
img_dir.mkdir(parents=True, exist_ok=True)
saved_imgs = 0
for rel_name, raw_bytes in assets.items():
    safe_name = pathlib.Path(rel_name).name
    if safe_name and ".." not in safe_name:
        (img_dir / safe_name).write_bytes(raw_bytes)
        saved_imgs += 1
md_text = render_markdown(middle)
(out_dir / "full.md").write_text(md_text, encoding="utf-8")
cl = render_content_list(middle)
(out_dir / "content_list.json").write_text(json.dumps(cl, ensure_ascii=False), encoding="utf-8")
(out_dir / "middle.json").write_text(result.to_json(), encoding="utf-8")
print(f"[Seamind-MinerU] 96% 完成：{len(cl)} 个结构块，{saved_imgs} 张图片", flush=True)
"#;

fn is_mineru_v4_version(version: Option<&str>) -> bool {
    let Some(v) = version else {
        return false;
    };
    let lower = v.to_ascii_lowercase();
    lower.contains(" 4.")
        || lower.contains(": 4.")
        || lower.starts_with("4.")
        || lower.contains("mineru 4.")
        || lower.contains("版本: 4.")
}

fn mineru_v4_tier_for_backend(backend: &str) -> &'static str {
    match backend.trim() {
        "flash" => "flash",
        "standard" | "hybrid-auto-engine" => "standard",
        "advanced" | "vlm-auto-engine" | "vlm-transformers" => "advanced",
        _ => "basic",
    }
}

fn sibling_python_for_mineru_exe(exe: &str) -> Option<PathBuf> {
    let exe_path = Path::new(exe);
    let parent = exe_path.parent()?;
    #[cfg(windows)]
    {
        let py = parent.join("python.exe");
        if py.is_file() {
            return Some(py);
        }
    }
    #[cfg(not(windows))]
    {
        for name in ["python3", "python"] {
            let py = parent.join(name);
            if py.is_file() {
                return Some(py);
            }
        }
    }
    None
}

fn estimate_progress_from_log(line: &str, current: u8) -> u8 {
    static PCT_RE: OnceLock<Regex> = OnceLock::new();
    let re = PCT_RE.get_or_init(|| Regex::new(r"(\d{1,3})%").unwrap());
    let lower = line.to_ascii_lowercase();
    if let Some(cap) = re.captures(line) {
        if let Ok(pct) = cap[1].parse::<u8>() {
            if pct <= 100 {
                let mapped = 15 + ((pct as u16 * 75) / 100) as u8;
                return mapped.max(current).min(92);
            }
        }
    }
    if lower.contains("layout") || lower.contains("predict") {
        return current.max(28);
    }
    if lower.contains("formula") || lower.contains("mfr") || lower.contains("mfd") {
        return current.max(48);
    }
    if lower.contains("table") || lower.contains("ocr") {
        return current.max(64);
    }
    if lower.contains("dump") || lower.contains("markdown") || lower.contains("middle") {
        return current.max(84);
    }
    (current + 1).min(88)
}

fn emit_progress(
    app: &AppHandle,
    paper_id: &str,
    pdf_sha256: &str,
    stage: &str,
    percent: u8,
    message: impl Into<String>,
    log_line: Option<String>,
) {
    let _ = app.emit(
        "mineru:progress",
        MineruProgressEvent {
            paper_id: paper_id.to_string(),
            pdf_sha256: pdf_sha256.to_string(),
            stage: stage.to_string(),
            percent,
            message: message.into(),
            log_line,
        },
    );
}

fn emit_install_progress(
    app: &AppHandle,
    stage: &str,
    percent: u8,
    message: impl Into<String>,
    log_line: Option<String>,
    done: bool,
    error: Option<String>,
) {
    let _ = app.emit(
        "mineru:install-progress",
        MineruInstallProgressEvent {
            stage: stage.to_string(),
            percent,
            message: message.into(),
            log_line,
            done,
            error,
        },
    );
}

async fn run_streaming_command(
    mut cmd: Command,
    cancel_rx: &mut watch::Receiver<bool>,
    timeout_secs: u64,
    mut on_line: impl FnMut(&str),
) -> Result<(), String> {
    cmd.stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = cmd.spawn().map_err(|e| format!("无法启动本地进程：{e}"))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();

    if let Some(out) = stdout {
        let tx_out = tx.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(out).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let _ = tx_out.send(line);
            }
        });
    }
    if let Some(err) = stderr {
        let tx_err = tx.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(err).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let _ = tx_err.send(line);
            }
        });
    }
    drop(tx);

    let mut recent_tail: Vec<String> = Vec::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(timeout_secs);

    let status = loop {
        tokio::select! {
            _ = tokio::time::sleep_until(deadline) => {
                let _ = child.kill().await;
                return Err("本地 MinerU 执行超时，请检查硬件资源或改为单页/更轻量后端。".to_string());
            }
            changed = cancel_rx.changed() => {
                if changed.is_ok() && *cancel_rx.borrow() {
                    let _ = child.kill().await;
                    return Err("已取消本地 MinerU 任务。".to_string());
                }
            }
            maybe_line = rx.recv() => {
                match maybe_line {
                    Some(line) => {
                        let trimmed = line.trim();
                        if !trimmed.is_empty() {
                            on_line(trimmed);
                            recent_tail.push(trimmed.to_string());
                            if recent_tail.len() > 14 {
                                recent_tail.remove(0);
                            }
                        }
                    }
                    None => {
                        break child.wait().await.map_err(|e| format!("等待本地进程退出失败：{e}"))?;
                    }
                }
            }
        }
    };

    if !status.success() {
        let tail = recent_tail.join("\n");
        let summary = if tail.is_empty() {
            format!("进程异常退出（exit code: {:?}）", status.code())
        } else {
            format!("执行失败：\n{tail}")
        };
        return Err(summary);
    }
    Ok(())
}

async fn run_local_http_parse(
    server_url: &str,
    source_pdf: &Path,
    staging_dir: &Path,
    config: &MineruConfig,
    cancel_rx: &mut watch::Receiver<bool>,
) -> Result<(), String> {
    let base_url = validate_local_server_url(server_url)?;
    let meta = fs::metadata(source_pdf).map_err(|e| format!("读取本地 PDF 元数据失败：{e}"))?;
    if meta.len() > MAX_LOCAL_HTTP_PDF_BYTES {
        return Err("PDF 文件超过 200 MB，请改用本地 CLI 直接解析。".to_string());
    }
    let pdf_bytes = fs::read(source_pdf).map_err(|e| format!("读取本地 PDF 失败：{e}"))?;
    let file_name = source_pdf
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("paper.pdf");

    // 纯 Rust 拼装标准 multipart/form-data，无需引入额外 reqwest multipart 特性
    let boundary = format!("----SeamindMineru{}", Uuid::new_v4().simple());
    let mut body = Vec::with_capacity(pdf_bytes.len() + 2048);

    let mut push_field = |name: &str, value: &str| {
        let _ = write!(
            body,
            "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
        );
    };

    push_field("backend", &config.backend);
    push_field("parse_method", &config.parse_method);
    push_field("lang_list", &config.lang);
    push_field(
        "formula_enable",
        if config.formula_enable {
            "true"
        } else {
            "false"
        },
    );
    push_field(
        "table_enable",
        if config.table_enable { "true" } else { "false" },
    );
    push_field("return_md", "true");
    push_field("return_middle_json", "true");
    push_field("return_content_list", "true");
    push_field("return_images", "true");
    push_field("response_format_zip", "true");

    let _ = write!(
        body,
        "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{}\"\r\nContent-Type: application/pdf\r\n\r\n",
        file_name.replace('"', "_")
    );
    body.extend_from_slice(&pdf_bytes);
    let _ = write!(body, "\r\n--{boundary}--\r\n");

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(MINERU_RUN_TIMEOUT_SECS))
        .no_proxy()
        .build()
        .map_err(|e| format!("创建本地 HTTP 客户端失败：{e}"))?;

    let endpoint = format!("{base_url}/file_parse");
    let send_fut = client
        .post(&endpoint)
        .header(
            reqwest::header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(body)
        .send();

    let response = tokio::select! {
        res = send_fut => res.map_err(|e| format!("请求本地 mineru-api ({endpoint}) 失败：{e}"))?,
        changed = cancel_rx.changed() => {
            if changed.is_ok() && *cancel_rx.borrow() {
                return Err("已取消本地 MinerU 解析。".to_string());
            }
            return Err("解析任务已中断。".to_string());
        }
    };

    if !response.status().is_success() {
        let code = response.status();
        let detail = response.text().await.unwrap_or_default();
        return Err(format!("本地 mineru-api 返回错误 ({code})：{detail}"));
    }

    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let resp_bytes = response
        .bytes()
        .await
        .map_err(|e| format!("下载本地解析响应失败：{e}"))?;

    // 判断是 ZIP 包还是 JSON 响应
    if content_type.contains("zip") || (resp_bytes.len() >= 4 && &resp_bytes[0..4] == b"PK\x03\x04")
    {
        safe_extract_zip_bytes(&resp_bytes, staging_dir)?;
        return Ok(());
    }

    // 兼容 mineru-api 返回 JSON（{ results: { <stem>: { md_content, content_list, middle_json, images } } }）
    let json: Value = serde_json::from_slice(&resp_bytes)
        .map_err(|e| format!("本地 mineru-api 响应既非 ZIP 也非合法 JSON：{e}"))?;
    let entry = json
        .get("results")
        .and_then(|r| r.as_object())
        .and_then(|map| map.values().next())
        .unwrap_or(&json);

    fs::create_dir_all(staging_dir.join("images")).map_err(|e| format!("无法创建暂存目录：{e}"))?;

    if let Some(md) = entry.get("md_content").and_then(|v| v.as_str()) {
        fs::write(staging_dir.join("full.md"), md)
            .map_err(|e| format!("写入 Markdown 失败：{e}"))?;
    }
    if let Some(cl) = entry.get("content_list") {
        let text = match cl {
            Value::String(s) => s.clone(),
            other => serde_json::to_string(other).unwrap_or_default(),
        };
        if !text.is_empty() {
            fs::write(staging_dir.join("content_list.json"), text)
                .map_err(|e| format!("写入 content_list.json 失败：{e}"))?;
        }
    }
    if let Some(mid) = entry.get("middle_json") {
        let text = match mid {
            Value::String(s) => s.clone(),
            other => serde_json::to_string(other).unwrap_or_default(),
        };
        if !text.is_empty() {
            fs::write(staging_dir.join("middle.json"), text)
                .map_err(|e| format!("写入 middle.json 失败：{e}"))?;
        }
    }
    if let Some(images_map) = entry.get("images").and_then(|v| v.as_object()) {
        for (name, val) in images_map {
            let Some(b64_raw) = val.as_str() else {
                continue;
            };
            let b64 = b64_raw
                .split_once("base64,")
                .map(|(_, s)| s)
                .unwrap_or(b64_raw);
            let safe_name = Path::new(name)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("");
            if safe_name.is_empty() || safe_name.contains("..") {
                continue;
            }
            if let Ok(decoded) = base64::engine::general_purpose::STANDARD.decode(b64.trim()) {
                let _ = fs::write(staging_dir.join("images").join(safe_name), decoded);
            }
        }
    }

    Ok(())
}

// ============================================================================
// Pure-Rust EPUB 3.0 Generator (Zero External Pandoc Dependency!)
// ============================================================================

fn escape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for ch in input.chars().map(normalize_document_char) {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn normalize_document_char(ch: char) -> char {
    match ch {
        '\u{0}'..='\u{8}' | '\u{B}' | '\u{C}' | '\u{E}'..='\u{1F}' | '\u{FFFE}' | '\u{FFFF}' => {
            '\u{FFFD}'
        }
        _ => ch,
    }
}

fn mime_for_image_name(name: &str) -> &'static str {
    match Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        _ => "image/jpeg",
    }
}

struct EpubChapter {
    id: String,
    file_name: String,
    title: String,
    body_xhtml: String,
}

fn epub_block_image(
    block: &MineruContentBlock,
    alt: &str,
    images: &mut Vec<(String, PathBuf)>,
    seen: &mut HashSet<String>,
) -> Option<String> {
    let path = PathBuf::from(block.image_abs_path.as_deref()?);
    if !path.is_file() {
        return None;
    }
    let name = Path::new(block.image_rel_path.as_deref()?)
        .file_name()?
        .to_str()?;
    if seen.insert(name.to_string()) {
        images.push((name.to_string(), path));
    }
    Some(format!(
        "<img src=\"images/{}\" alt=\"{}\"/>\n",
        escape_xml(name),
        escape_xml(alt)
    ))
}

pub fn build_epub3_archive(
    title: &str,
    authors: &[String],
    year: Option<i32>,
    venue: Option<&str>,
    doi: Option<&str>,
    doc: &MineruParsedDocument,
    output_path: &Path,
) -> Result<(usize, usize), String> {
    if let Some(parent) = output_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建 EPUB 输出目录：{e}"))?;
    }

    let mut chapters: Vec<EpubChapter> = Vec::new();
    let mut referenced_images: Vec<(String, PathBuf)> = Vec::new();
    let mut seen_images: HashSet<String> = HashSet::new();

    // 封面/题录信息页
    let mut cover_html = String::new();
    cover_html.push_str(&format!(
        "<h1 class=\"paper-title\">{}</h1>\n",
        escape_xml(title)
    ));
    if !authors.is_empty() {
        cover_html.push_str(&format!(
            "<p class=\"paper-meta\"><strong>作者：</strong>{}</p>\n",
            escape_xml(&authors.join(", "))
        ));
    }
    if let Some(y) = year {
        cover_html.push_str(&format!(
            "<p class=\"paper-meta\"><strong>年份：</strong>{y}</p>\n"
        ));
    }
    if let Some(v) = venue.filter(|s| !s.trim().is_empty()) {
        cover_html.push_str(&format!(
            "<p class=\"paper-meta\"><strong>出处：</strong>{}</p>\n",
            escape_xml(v)
        ));
    }
    if let Some(d) = doi.filter(|s| !s.trim().is_empty()) {
        cover_html.push_str(&format!(
            "<p class=\"paper-meta\"><strong>DOI：</strong>{}</p>\n",
            escape_xml(d)
        ));
    }
    cover_html.push_str(&format!(
        "<p class=\"paper-badge\">由 Seamind 本地 MinerU 引擎解析生成（共 {} 页 · {} 图 · {} 表 · {} 公式）</p>\n",
        doc.page_count, doc.stats.image_count, doc.stats.table_count, doc.stats.equation_count
    ));
    chapters.push(EpubChapter {
        id: "ch-000".to_string(),
        file_name: "ch-000.xhtml".to_string(),
        title: "论文信息".to_string(),
        body_xhtml: cover_html,
    });

    // 按一级标题切分章节，若无一级标题则按全文一章组装
    let mut current_title = "正文内容".to_string();
    let mut current_body = String::new();
    let mut has_started_content = false;

    let flush_chapter = |chapters: &mut Vec<EpubChapter>, ch_title: &str, ch_body: &mut String| {
        if ch_body.trim().is_empty() {
            return;
        }
        let idx = chapters.len();
        chapters.push(EpubChapter {
            id: format!("ch-{idx:03}"),
            file_name: format!("ch-{idx:03}.xhtml"),
            title: ch_title.to_string(),
            body_xhtml: std::mem::take(ch_body),
        });
    };

    for block in &doc.blocks {
        match block.block_type.as_str() {
            "discarded" => continue,
            "title" => {
                let text = block.text.as_deref().unwrap_or("").trim();
                if text.is_empty() {
                    continue;
                }
                let level = block.text_level.unwrap_or(2).clamp(1, 4);
                if level == 1 {
                    if has_started_content {
                        flush_chapter(&mut chapters, &current_title, &mut current_body);
                    }
                    current_title = text.to_string();
                    has_started_content = true;
                    current_body.push_str(&format!("<h1>{}</h1>\n", inline_xhtml(text)));
                } else {
                    has_started_content = true;
                    current_body
                        .push_str(&format!("<h{level}>{}</h{level}>\n", inline_xhtml(text)));
                }
            }
            "equation" => {
                if let Some(ref latex) = block.latex {
                    has_started_content = true;
                    current_body.push_str("<div class=\"math-block\">");
                    if let Some(markup) = mathml(latex, true) {
                        current_body.push_str(&markup);
                    } else {
                        current_body.push_str(&format!(
                            "<code class=\"math-source\">{}</code><p class=\"paper-source-page\">原 PDF 第 {} 页</p>",
                            escape_xml(latex.trim()), block.page_number,
                        ));
                        if let Some(image) = epub_block_image(
                            block,
                            "原公式",
                            &mut referenced_images,
                            &mut seen_images,
                        ) {
                            current_body.push_str(&image);
                        }
                    }
                    current_body.push_str("</div>\n");
                }
            }
            "image" => {
                has_started_content = true;
                current_body.push_str("<figure class=\"paper-figure\">\n");
                if let Some(image) = epub_block_image(
                    block,
                    block.caption.as_deref().unwrap_or("论文插图"),
                    &mut referenced_images,
                    &mut seen_images,
                ) {
                    current_body.push_str(&image);
                }
                if let Some(ref cap) = block.caption {
                    current_body.push_str(&format!(
                        "  <figcaption>{}</figcaption>\n",
                        inline_xhtml(cap.trim())
                    ));
                }
                if let Some(ref foot) = block.footnote {
                    current_body.push_str(&format!(
                        "<p class=\"table-footnote\">{}</p>\n",
                        inline_xhtml(foot.trim())
                    ));
                }
                current_body.push_str("</figure>\n");
            }
            "table" => {
                has_started_content = true;
                current_body.push_str("<div class=\"paper-table-wrap\">\n");
                if let Some(ref cap) = block.caption {
                    current_body.push_str(&format!(
                        "  <p class=\"table-caption\">{}</p>\n",
                        inline_xhtml(cap.trim())
                    ));
                }
                let html = block.html.as_deref().map(sanitize_table_html);
                let review = html.as_deref().is_none_or(table_needs_review);
                if review {
                    current_body.push_str(&format!(
                        "<p class=\"paper-source-page\">原 PDF 第 {} 页 · 表格待校对</p>\n",
                        block.page_number
                    ));
                }
                let crop = if review {
                    epub_block_image(
                        block,
                        &format!("原 PDF 第 {} 页表格", block.page_number),
                        &mut referenced_images,
                        &mut seen_images,
                    )
                } else {
                    None
                };
                if let Some(crop) = crop.or_else(|| html.as_deref().and_then(table_xhtml)) {
                    current_body.push_str(&crop);
                    current_body.push('\n');
                }
                if let Some(ref foot) = block.footnote {
                    current_body.push_str(&format!(
                        "  <p class=\"table-footnote\">{}</p>\n",
                        inline_xhtml(foot.trim())
                    ));
                }
                current_body.push_str("</div>\n");
            }
            "code" => {
                if let Some(ref text) = block.text {
                    has_started_content = true;
                    current_body.push_str(&format!(
                        "<pre><code>{}</code></pre>\n",
                        escape_xml(text.trim())
                    ));
                }
            }
            _ => {
                if let Some(ref text) = block.text {
                    has_started_content = true;
                    for para in text.split("\n\n") {
                        let trimmed = para.trim();
                        if !trimmed.is_empty() {
                            current_body.push_str(&format!("<p>{}</p>\n", inline_xhtml(trimmed)));
                        }
                    }
                }
            }
        }
    }
    flush_chapter(&mut chapters, &current_title, &mut current_body);

    // 若 blocks 为空但有 markdown，回退纯段落章节
    if chapters.len() == 1 && !doc.markdown.trim().is_empty() {
        let mut fallback = String::new();
        for para in doc.markdown.split("\n\n") {
            let t = para.trim();
            if !t.is_empty() {
                fallback.push_str(&format!("<p>{}</p>\n", inline_xhtml(t)));
            }
        }
        flush_chapter(&mut chapters, "全文内容", &mut fallback);
    }

    let file = fs::File::create(output_path).map_err(|e| format!("无法创建 EPUB 文件：{e}"))?;
    let mut zip = ZipWriter::new(file);

    // 1. mimetype 必须第一个写入且不压缩（EPUB 规范硬性要求）
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    zip.start_file("mimetype", stored)
        .map_err(|e| format!("写入 EPUB mimetype 失败：{e}"))?;
    zip.write_all(b"application/epub+zip")
        .map_err(|e| format!("写入 EPUB mimetype 失败：{e}"))?;

    // 2. META-INF/container.xml
    zip.start_file("META-INF/container.xml", deflated)
        .map_err(|e| format!("写入 container.xml 失败：{e}"))?;
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>"#,
    )
    .map_err(|e| format!("写入 container.xml 失败：{e}"))?;

    // 3. OEBPS/style.css
    let css = r#"
body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", serif; line-height: 1.75; margin: 1.2em; color: #1f2937; }
h1, h2, h3, h4 { line-height: 1.35; margin-top: 1.4em; margin-bottom: 0.55em; }
.paper-title { font-size: 1.55em; border-bottom: 1px solid #cbd5e1; padding-bottom: 0.45em; }
.paper-meta { margin: 0.35em 0; font-size: 0.92em; color: #475569; }
.paper-badge { margin-top: 1.2em; padding: 0.6em 0.8em; background: #f1f5f9; border-left: 3px solid #0f766e; font-size: 0.86em; color: #334155; }
p { margin: 0.7em 0; text-align: justify; }
.math-block { margin: 0.9em 0; padding: 0.75em 0.9em; background: #f8fafc; border: 1px solid #e2e8f0; overflow-x: auto; font-family: Consolas, monospace; font-size: 0.9em; }
.paper-figure { margin: 1.1em 0; text-align: center; }
.paper-figure img { max-width: 100%; height: auto; }
.paper-figure figcaption { margin-top: 0.4em; font-size: 0.86em; color: #475569; }
.paper-table-wrap { margin: 1.1em 0; max-width: 100%; overflow-x: auto; }
.paper-table-wrap img { max-width: 100%; height: auto; }
.paper-table-wrap [data-wide-table-control] { margin-bottom: 0.4em; }
.paper-source-page { font-size: 0.84em; }
.math-block { max-width: 100%; overflow-x: auto; }
.paper-equation-label { display: block; text-align: right; }
.math-source { white-space: pre-wrap; }
.table-caption { font-weight: 600; font-size: 0.9em; margin-bottom: 0.4em; }
.table-footnote { font-size: 0.82em; color: #64748b; margin-top: 0.35em; }
table { border-collapse: collapse; width: max-content; font-size: 0.86em; }
th, td { border: 1px solid #cbd5e1; padding: 0.38em 0.55em; text-align: left; }
th, td { white-space: nowrap; }
.paper-number { text-align: right; font-variant-numeric: tabular-nums; }
th { background: #f1f5f9; font-weight: 600; }
pre { padding: 0.75em; background: #f8fafc; border: 1px solid #e2e8f0; overflow-x: auto; font-size: 0.86em; }
"#;
    zip.start_file("OEBPS/style.css", deflated)
        .map_err(|e| format!("写入 EPUB CSS 失败：{e}"))?;
    zip.write_all(css.as_bytes())
        .map_err(|e| format!("写入 EPUB CSS 失败：{e}"))?;

    // 4. 写入各章节 XHTML
    for ch in &chapters {
        let xhtml = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN">
<head>
  <meta charset="UTF-8"/>
  <title>{}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
{}
</body>
</html>"#,
            escape_xml(&ch.title),
            ch.body_xhtml
        );
        zip.start_file(format!("OEBPS/{}", ch.file_name), deflated)
            .map_err(|e| format!("写入章节 {} 失败：{e}", ch.file_name))?;
        zip.write_all(xhtml.as_bytes())
            .map_err(|e| format!("写入章节 {} 失败：{e}", ch.file_name))?;
    }

    // 5. 写入提取的论文图片资源
    for (img_name, abs_path) in &referenced_images {
        if let Ok(bytes) = fs::read(abs_path) {
            zip.start_file(format!("OEBPS/images/{img_name}"), deflated)
                .map_err(|e| format!("写入图片 {img_name} 失败：{e}"))?;
            zip.write_all(&bytes)
                .map_err(|e| format!("写入图片 {img_name} 失败：{e}"))?;
        }
    }

    // 6. OEBPS/nav.xhtml (EPUB 3 目录)
    let mut nav_items = String::new();
    for ch in &chapters {
        nav_items.push_str(&format!(
            "      <li><a href=\"{}\">{}</a></li>\n",
            escape_xml(&ch.file_name),
            escape_xml(&ch.title)
        ));
    }
    let nav_xhtml = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN">
<head>
  <meta charset="UTF-8"/>
  <title>目录</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
{nav_items}    </ol>
  </nav>
</body>
</html>"#
    );
    zip.start_file("OEBPS/nav.xhtml", deflated)
        .map_err(|e| format!("写入 nav.xhtml 失败：{e}"))?;
    zip.write_all(nav_xhtml.as_bytes())
        .map_err(|e| format!("写入 nav.xhtml 失败：{e}"))?;

    // 7. OEBPS/toc.ncx (兼容 EPUB 2 阅读器)
    let book_uid = format!("urn:uuid:{}", Uuid::new_v4());
    let mut ncx_points = String::new();
    for (idx, ch) in chapters.iter().enumerate() {
        let play_order = idx + 1;
        ncx_points.push_str(&format!(
            r#"    <navPoint id="navPoint-{play_order}" playOrder="{play_order}">
      <navLabel><text>{}</text></navLabel>
      <content src="{}"/>
    </navPoint>
"#,
            escape_xml(&ch.title),
            escape_xml(&ch.file_name)
        ));
    }
    let toc_ncx = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="{book_uid}"/>
    <meta name="dtb:depth" content="1"/>
  </head>
  <docTitle><text>{}</text></docTitle>
  <navMap>
{ncx_points}  </navMap>
</ncx>"#,
        escape_xml(title)
    );
    zip.start_file("OEBPS/toc.ncx", deflated)
        .map_err(|e| format!("写入 toc.ncx 失败：{e}"))?;
    zip.write_all(toc_ncx.as_bytes())
        .map_err(|e| format!("写入 toc.ncx 失败：{e}"))?;

    // 8. OEBPS/content.opf
    let mut manifest_items = String::new();
    manifest_items.push_str(
        "    <item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/>\n",
    );
    manifest_items.push_str(
        "    <item id=\"ncx\" href=\"toc.ncx\" media-type=\"application/x-dtbncx+xml\"/>\n",
    );
    manifest_items.push_str("    <item id=\"css\" href=\"style.css\" media-type=\"text/css\"/>\n");
    let mut spine_items = String::new();
    for ch in &chapters {
        let properties = if ch.body_xhtml.contains("<math ") {
            " properties=\"mathml\""
        } else {
            ""
        };
        manifest_items.push_str(&format!(
            "    <item id=\"{}\" href=\"{}\" media-type=\"application/xhtml+xml\"{properties}/>\n",
            ch.id,
            escape_xml(&ch.file_name)
        ));
        spine_items.push_str(&format!("    <itemref idref=\"{}\"/>\n", ch.id));
    }
    for (idx, (img_name, _)) in referenced_images.iter().enumerate() {
        manifest_items.push_str(&format!(
            "    <item id=\"img-{idx:04}\" href=\"images/{}\" media-type=\"{}\"/>\n",
            escape_xml(img_name),
            mime_for_image_name(img_name)
        ));
    }

    let creator_xml = if authors.is_empty() {
        "    <dc:creator>Unknown</dc:creator>\n".to_string()
    } else {
        authors
            .iter()
            .map(|a| format!("    <dc:creator>{}</dc:creator>\n", escape_xml(a)))
            .collect()
    };
    let modified = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ");
    let content_opf = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">{book_uid}</dc:identifier>
    <dc:title>{}</dc:title>
{creator_xml}    <dc:language>zh-CN</dc:language>
    <meta property="dcterms:modified">{modified}</meta>
  </metadata>
  <manifest>
{manifest_items}  </manifest>
  <spine toc="ncx">
{spine_items}  </spine>
</package>"#,
        escape_xml(title)
    );
    zip.start_file("OEBPS/content.opf", deflated)
        .map_err(|e| format!("写入 content.opf 失败：{e}"))?;
    zip.write_all(content_opf.as_bytes())
        .map_err(|e| format!("写入 content.opf 失败：{e}"))?;

    zip.finish()
        .map_err(|e| format!("完成 EPUB 打包失败：{e}"))?;
    Ok((chapters.len(), referenced_images.len()))
}

// ============================================================================
// Public Crate Helpers (for literature.rs mindmap & cascade cleanup)
// ============================================================================

pub fn try_load_cached_parse(app: &AppHandle, pdf_sha256: &str) -> Option<MineruParsedDocument> {
    let dir = paper_cache_dir(app, pdf_sha256).ok()?;
    let norm_path = dir.join("normalized.json");
    let bytes = fs::read(&norm_path).ok()?;
    let mut doc: MineruParsedDocument = serde_json::from_slice(&bytes).ok()?;
    if doc.schema_version != MINERU_SCHEMA_VERSION {
        return None;
    }
    let images_dir = dir.join("images");
    if images_dir.is_dir() {
        let _ = app
            .asset_protocol_scope()
            .allow_directory(&images_dir, true);
        doc.images_dir = images_dir.to_string_lossy().into_owned();
        for block in &mut doc.blocks {
            block.image_abs_path = block
                .image_rel_path
                .as_deref()
                .and_then(|value| value.strip_prefix("images/"))
                .and_then(|name| Path::new(name).file_name())
                .map(|name| images_dir.join(name))
                .filter(|path| path.is_file())
                .map(|path| path.to_string_lossy().into_owned());
        }
    }
    if !doc.blocks.is_empty() {
        doc.markdown = synthesize_markdown_from_blocks(&doc.blocks);
    }
    Some(doc)
}

pub fn cleanup_cached_parse(app: &AppHandle, pdf_sha256: &str) {
    if let Ok(dir) = paper_cache_dir(app, pdf_sha256) {
        let _ = fs::remove_dir_all(dir);
    }
}

// ============================================================================
// Tauri Commands
// ============================================================================

#[tauri::command]
pub async fn get_mineru_config(app: AppHandle) -> Result<MineruConfig, String> {
    Ok(load_config_internal(&app))
}

#[tauri::command]
pub async fn save_mineru_config(
    app: AppHandle,
    config: MineruConfig,
) -> Result<MineruConfig, String> {
    let clean = sanitize_config(config)?;
    let path = mineru_config_path(&app)?;
    let payload =
        serde_json::to_vec_pretty(&clean).map_err(|e| format!("序列化 MinerU 配置失败：{e}"))?;
    atomic_write_bytes(&path, &payload)?;
    Ok(clean)
}

#[tauri::command]
pub async fn check_mineru_status(app: AppHandle) -> Result<MineruStatus, String> {
    let config = load_config_internal(&app);
    let venv_dir = managed_venv_dir(&app)?;
    let (gpu, uv_path, python_path, local_cli, wsl_cli, local_http) = tokio::join!(
        probe_local_gpu(),
        probe_uv_binary(),
        probe_python_binary(),
        probe_local_cli(&app, &config),
        probe_wsl_cli(&config),
        probe_local_http(&config),
    );

    let recommended_runtime = if local_cli.available {
        Some("local_cli".to_string())
    } else if wsl_cli.available {
        Some("wsl_cli".to_string())
    } else if local_http.available {
        Some("local_http".to_string())
    } else {
        None
    };

    let ready = recommended_runtime.is_some();
    let gpu_label = gpu
        .as_ref()
        .map(|g| {
            format!(
                "检测到本机 GPU：{} ({:.1} GB VRAM)",
                g.name,
                g.vram_mb as f64 / 1024.0
            )
        })
        .unwrap_or_else(|| "未检测到 NVIDIA GPU，将使用本地 CPU 模式".to_string());

    let message = if local_cli.available {
        format!("本地 MinerU CLI 已就绪 · {gpu_label}")
    } else if wsl_cli.available {
        format!(
            "WSL2 ({}) MinerU 已就绪 · {gpu_label}",
            wsl_cli.active_distro.as_deref().unwrap_or("Linux")
        )
    } else if local_http.available {
        format!("本地自建 MinerU HTTP 服务已就绪 · {gpu_label}")
    } else {
        format!("尚未安装本地 MinerU 引擎（{gpu_label}）。点击「一键安装本地环境」即可在独立虚拟环境中自动部署。")
    };

    Ok(MineruStatus {
        ready,
        recommended_runtime,
        gpu,
        uv_available: uv_path.is_some(),
        uv_path,
        python_path,
        managed_venv_dir: venv_dir.to_string_lossy().into_owned(),
        local_cli,
        wsl_cli,
        local_http,
        message,
    })
}

#[tauri::command]
pub async fn get_paper_mineru_parse(
    app: AppHandle,
    paper_id: String,
) -> Result<Option<MineruParsedDocument>, String> {
    let opened = crate::literature::literature_open_pdf(app.clone(), paper_id)?;
    Ok(try_load_cached_parse(&app, &opened.sha256))
}

#[tauri::command]
pub async fn delete_paper_mineru_parse(app: AppHandle, paper_id: String) -> Result<bool, String> {
    let opened = crate::literature::literature_open_pdf(app.clone(), paper_id)?;
    let dir = paper_cache_dir(&app, &opened.sha256)?;
    match fs::remove_dir_all(&dir) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("清除本地 MinerU 缓存失败：{e}")),
    }
}

#[tauri::command]
pub async fn cancel_paper_mineru_parse(
    app: AppHandle,
    state: State<'_, MineruState>,
    paper_id: String,
) -> Result<bool, String> {
    let opened = crate::literature::literature_open_pdf(app, paper_id)?;
    let sender = state
        .active_jobs
        .lock()
        .map_err(|_| "任务状态锁不可用。".to_string())?
        .get(&opened.sha256)
        .cloned();
    if let Some(tx) = sender {
        let _ = tx.send(true);
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
pub async fn start_paper_mineru_parse(
    app: AppHandle,
    state: State<'_, MineruState>,
    paper_id: String,
    force: Option<bool>,
) -> Result<MineruParsedDocument, String> {
    let opened = crate::literature::literature_open_pdf(app.clone(), paper_id.clone())?;
    let pdf_sha256 = normalize_sha256(&opened.sha256)?;
    let source_pdf = PathBuf::from(&opened.path);
    let cache_dir = paper_cache_dir(&app, &pdf_sha256)?;
    parse_local_document(
        app, state, paper_id, force, pdf_sha256, source_pdf, cache_dir, false,
    )
    .await
}

// Exam samples are temporary PDFs, never literature records or permanent paper caches.
#[tauri::command]
pub async fn recognize_exam_sample(
    app: AppHandle,
    state: State<'_, MineruState>,
    request_id: String,
    pdf_base64: String,
) -> Result<Vec<String>, String> {
    if pdf_base64.len() > 24 * 1024 * 1024 {
        return Err("抽样页面过大，请缩小页码范围。".into());
    }
    let id = Uuid::parse_str(&request_id).map_err(|_| "无效的识别任务。".to_string())?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(pdf_base64)
        .map_err(|_| "无法读取抽样 PDF。".to_string())?;
    if !bytes.starts_with(b"%PDF-") {
        return Err("无效的抽样 PDF。".into());
    }
    let hash = format!("{:x}", <sha2::Sha256 as sha2::Digest>::digest(&bytes));
    let dir = mineru_root_dir(&app)?.join(format!("exam-{}", Uuid::new_v4().simple()));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    struct TemporarySample(PathBuf);
    impl Drop for TemporarySample {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    let _sample = TemporarySample(dir.clone());
    let source = dir.join("sample.pdf");
    fs::write(&source, bytes).map_err(|e| e.to_string())?;
    let result = parse_local_document(
        app,
        state,
        format!("exam:{id}"),
        Some(true),
        hash,
        source,
        dir.join("result"),
        true,
    )
    .await?;
    let mut pages = vec![String::new(); 4];
    for block in result.blocks {
        if let Some(page) = pages.get_mut(block.page_number.wrapping_sub(1) as usize) {
            if let Some(text) = block.text.or(block.latex).or(block.caption) {
                page.push_str(&text);
                page.push('\n');
            }
        }
    }
    Ok(pages)
}

#[tauri::command]
pub fn cancel_exam_sample(state: State<'_, MineruState>, request_id: String) -> Result<(), String> {
    let jobs = state
        .active_jobs
        .lock()
        .map_err(|_| "任务状态不可用".to_string())?;
    if let Some(tx) = jobs.get(&format!("exam:{request_id}")) {
        let _ = tx.send(true);
    }
    Ok(())
}

async fn parse_local_document(
    app: AppHandle,
    state: State<'_, MineruState>,
    paper_id: String,
    force: Option<bool>,
    pdf_sha256: String,
    source_pdf: PathBuf,
    cache_dir: PathBuf,
    sample: bool,
) -> Result<MineruParsedDocument, String> {
    let job_key = if sample {
        paper_id.clone()
    } else {
        pdf_sha256.clone()
    };

    if force != Some(true) {
        if let Some(cached) = try_load_cached_parse(&app, &pdf_sha256) {
            return Ok(cached);
        }
    }

    // 注册活跃任务取消句柄，防止重复并发解析同一 PDF
    let (cancel_tx, mut cancel_rx) = watch::channel(false);
    {
        let mut jobs = state
            .active_jobs
            .lock()
            .map_err(|_| "MinerU 任务管理器不可用。".to_string())?;
        if jobs.contains_key(&job_key) {
            return Err("该论文正在本地解析中，请稍候或先取消当前任务。".to_string());
        }
        jobs.insert(job_key.clone(), cancel_tx);
    }

    struct JobGuard {
        jobs: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
        key: String,
        staging: PathBuf,
    }
    impl Drop for JobGuard {
        fn drop(&mut self) {
            if let Ok(mut map) = self.jobs.lock() {
                map.remove(&self.key);
            }
            let _ = fs::remove_dir_all(&self.staging);
        }
    }

    let staging_dir = cache_dir.join(format!("_staging_{}", Uuid::new_v4().simple()));
    let _guard = JobGuard {
        jobs: state.active_jobs.clone(),
        key: job_key,
        staging: staging_dir.clone(),
    };
    fs::create_dir_all(&staging_dir).map_err(|e| format!("无法创建临时输出目录：{e}"))?;

    let mut config = load_config_internal(&app);
    if sample {
        config.parse_method = "ocr".to_string();
        if config.backend == "vlm-http-client" {
            config.backend = "pipeline".to_string();
        }
    }
    emit_progress(
        &app,
        &paper_id,
        &pdf_sha256,
        "probing",
        5,
        "正在检测本地 MinerU 引擎与 GPU 设备…",
        None,
    );

    let status = check_mineru_status(app.clone()).await?;
    let chosen_runtime = match config.runtime.as_str() {
        "local_cli" => "local_cli".to_string(),
        "wsl_cli" => "wsl_cli".to_string(),
        "local_http" => "local_http".to_string(),
        _ => status.recommended_runtime.clone().ok_or_else(|| {
            "未检测到可用的本地 MinerU 引擎。请点击「引擎配置」一键安装本地虚拟环境，或启动本地 mineru-api 服务。".to_string()
        })?,
    };

    if sample && chosen_runtime == "local_http" {
        return Err("试卷识别只使用本机 MinerU，请配置本地 CLI 或 WSL。".into());
    }
    let resolved_device = match config.device.as_str() {
        "cuda" => "cuda",
        "cpu" => "cpu",
        _ => {
            if status.gpu.is_some() {
                "cuda"
            } else {
                "cpu"
            }
        }
    };

    let mut progress_pct: u8 = 12;
    let run_result: Result<(), String> = match chosen_runtime.as_str() {
        "local_cli" => {
            let exe = status
                .local_cli
                .executable
                .clone()
                .ok_or_else(|| status.local_cli.message.clone())?;
            let is_v4 = is_mineru_v4_version(status.local_cli.version.as_deref());
            let tier = mineru_v4_tier_for_backend(&config.backend);
            emit_progress(
                &app,
                &paper_id,
                &pdf_sha256,
                "running",
                14,
                if is_v4 {
                    format!("本地 MinerU 4.x 正在解析（tier: {tier} · device: {resolved_device}）…")
                } else {
                    format!(
                        "本地 CLI 正在解析（backend: {} · device: {}）…",
                        config.backend, resolved_device
                    )
                },
                Some(format!("executable: {exe}")),
            );

            let mut cmd = if is_v4 {
                let py_exe = sibling_python_for_mineru_exe(&exe)
                    .map(|p| p.to_string_lossy().into_owned())
                    .or_else(|| status.python_path.clone())
                    .unwrap_or_else(|| "python".to_string());
                let mut c = hidden_tokio_command(&py_exe);
                c.arg("-c")
                    .arg(MINERU_V4_RUNNER_SCRIPT)
                    .arg(&source_pdf)
                    .arg(&staging_dir)
                    .arg(tier)
                    .arg(&config.parse_method)
                    .arg(if config.table_enable || config.formula_enable {
                        "true"
                    } else {
                        "false"
                    });
                if resolved_device == "cpu" {
                    c.env("MINERU_DEVICE_MODE", "cpu")
                        .env("MINERU_ONNX_DEVICE", "cpu");
                }
                c
            } else {
                let mut c = hidden_tokio_command(&exe);
                let is_legacy_magic_pdf = exe.to_ascii_lowercase().contains("magic-pdf");
                if is_legacy_magic_pdf {
                    c.arg("-p")
                        .arg(&source_pdf)
                        .arg("-o")
                        .arg(&staging_dir)
                        .arg("-m")
                        .arg(&config.parse_method);
                } else {
                    c.arg("-p")
                        .arg(&source_pdf)
                        .arg("-o")
                        .arg(&staging_dir)
                        .arg("-b")
                        .arg(&config.backend)
                        .arg("-m")
                        .arg(&config.parse_method)
                        .arg("-l")
                        .arg(&config.lang)
                        .arg("-d")
                        .arg(resolved_device)
                        .arg("-f")
                        .arg(if config.formula_enable {
                            "true"
                        } else {
                            "false"
                        })
                        .arg("-t")
                        .arg(if config.table_enable { "true" } else { "false" });
                    if config.backend == "vlm-http-client" {
                        if let Some(ref url) = config.local_server_url {
                            let valid_url = validate_local_server_url(url)?;
                            c.arg("-u").arg(valid_url);
                        }
                    }
                }
                c
            };
            cmd.env("MINERU_MODEL_SOURCE", &config.model_source)
                .env("PYTHONIOENCODING", "utf-8")
                .env("PYTHONUTF8", "1");

            let app_clone = app.clone();
            let pid = paper_id.clone();
            let sha = pdf_sha256.clone();
            run_streaming_command(cmd, &mut cancel_rx, MINERU_RUN_TIMEOUT_SECS, |line| {
                progress_pct = estimate_progress_from_log(line, progress_pct);
                emit_progress(
                    &app_clone,
                    &pid,
                    &sha,
                    "running",
                    progress_pct,
                    "本地 MinerU 正在识别版面、公式与图表…",
                    Some(line.to_string()),
                );
            })
            .await
        }
        "wsl_cli" => {
            let distro = status
                .wsl_cli
                .active_distro
                .clone()
                .ok_or_else(|| status.wsl_cli.message.clone())?;
            let exe = status
                .wsl_cli
                .executable
                .clone()
                .ok_or_else(|| status.wsl_cli.message.clone())?;
            let wsl_pdf = windows_path_to_wsl(&source_pdf)?;
            let wsl_out = windows_path_to_wsl(&staging_dir)?;

            let is_v4 = is_mineru_v4_version(status.wsl_cli.version.as_deref());
            let tier = mineru_v4_tier_for_backend(&config.backend);
            emit_progress(
                &app,
                &paper_id,
                &pdf_sha256,
                "running",
                14,
                format!(
                    "WSL2 ({distro}) 正在本地解析（{} · device: {}）…",
                    if is_v4 { tier } else { &config.backend },
                    resolved_device
                ),
                Some(format!("wsl:{distro} -> {exe}")),
            );

            let bash_line = if is_v4 {
                let py_bin = Path::new(&exe)
                    .parent()
                    .map(|p| format!("{}/python", p.to_string_lossy().replace('\\', "/")))
                    .unwrap_or_else(|| "python3".to_string());
                let device_env = if resolved_device == "cpu" {
                    "MINERU_DEVICE_MODE=cpu MINERU_ONNX_DEVICE=cpu "
                } else {
                    ""
                };
                format!(
                    "MINERU_MODEL_SOURCE={} {device_env}PYTHONUTF8=1 {} -c {} {} {} {} {} {}",
                    shell_quote_posix(&config.model_source),
                    shell_quote_posix(&py_bin),
                    shell_quote_posix(MINERU_V4_RUNNER_SCRIPT),
                    shell_quote_posix(&wsl_pdf),
                    shell_quote_posix(&wsl_out),
                    shell_quote_posix(tier),
                    shell_quote_posix(&config.parse_method),
                    if config.table_enable || config.formula_enable {
                        "true"
                    } else {
                        "false"
                    },
                )
            } else {
                let mut line = format!(
                    "MINERU_MODEL_SOURCE={} PYTHONUTF8=1 {} -p {} -o {} -b {} -m {} -l {} -d {} -f {} -t {}",
                    shell_quote_posix(&config.model_source),
                    shell_quote_posix(&exe),
                    shell_quote_posix(&wsl_pdf),
                    shell_quote_posix(&wsl_out),
                    shell_quote_posix(&config.backend),
                    shell_quote_posix(&config.parse_method),
                    shell_quote_posix(&config.lang),
                    shell_quote_posix(resolved_device),
                    if config.formula_enable { "true" } else { "false" },
                    if config.table_enable { "true" } else { "false" },
                );
                if config.backend == "vlm-http-client" {
                    if let Some(ref url) = config.local_server_url {
                        let valid_url = validate_local_server_url(url)?;
                        line.push_str(&format!(" -u {}", shell_quote_posix(&valid_url)));
                    }
                }
                line
            };

            let mut cmd = hidden_tokio_command("wsl.exe");
            cmd.args(["-d", &distro, "--", "bash", "-lc", &bash_line]);

            let app_clone = app.clone();
            let pid = paper_id.clone();
            let sha = pdf_sha256.clone();
            run_streaming_command(cmd, &mut cancel_rx, MINERU_RUN_TIMEOUT_SECS, |line| {
                progress_pct = estimate_progress_from_log(line, progress_pct);
                emit_progress(
                    &app_clone,
                    &pid,
                    &sha,
                    "running",
                    progress_pct,
                    format!("WSL2 ({distro}) 正在解析版面与公式…"),
                    Some(line.to_string()),
                );
            })
            .await
        }
        "local_http" => {
            let server_url = config
                .local_server_url
                .clone()
                .ok_or_else(|| "未配置本地 mineru-api 服务地址。".to_string())?;
            emit_progress(
                &app,
                &paper_id,
                &pdf_sha256,
                "running",
                24,
                format!("正在向本地自建服务 {server_url} 提交 PDF 解析…"),
                None,
            );
            run_local_http_parse(
                &server_url,
                &source_pdf,
                &staging_dir,
                &config,
                &mut cancel_rx,
            )
            .await
        }
        other => Err(format!("不支持的本地运行通道：{other}")),
    };

    if let Err(err) = run_result {
        let stage = if *cancel_rx.borrow() {
            "cancelled"
        } else {
            "error"
        };
        emit_progress(&app, &paper_id, &pdf_sha256, stage, 0, err.clone(), None);
        return Err(err);
    }

    emit_progress(
        &app,
        &paper_id,
        &pdf_sha256,
        "normalizing",
        94,
        "正在整理 Markdown、结构化块坐标与图片资产…",
        None,
    );

    let doc = ingest_staging_into_cache(
        &app,
        &staging_dir,
        &cache_dir,
        &pdf_sha256,
        &chosen_runtime,
        &config.backend,
        resolved_device,
    )?;

    emit_progress(
        &app,
        &paper_id,
        &pdf_sha256,
        "done",
        100,
        format!(
            "解析完成：{} 页 · {} 图 · {} 表 · {} 公式",
            doc.page_count, doc.stats.image_count, doc.stats.table_count, doc.stats.equation_count
        ),
        None,
    );

    Ok(doc)
}

/// 一键在应用私有隔离虚拟环境（<app_local_data_dir>/paper_mineru/venv）安装本地 MinerU（支持 NVIDIA CUDA GPU）
#[tauri::command]
pub async fn install_mineru_local_env(
    app: AppHandle,
    state: State<'_, MineruState>,
    enable_cuda: Option<bool>,
    package_extra: Option<String>,
) -> Result<MineruStatus, String> {
    let (cancel_tx, mut cancel_rx) = watch::channel(false);
    {
        let mut slot = state
            .install_cancel
            .lock()
            .map_err(|_| "安装器状态锁不可用。".to_string())?;
        if slot.is_some() {
            return Err("本地 MinerU 环境正在安装中，请等待当前任务完成。".to_string());
        }
        *slot = Some(cancel_tx);
    }

    struct InstallGuard(Arc<Mutex<Option<watch::Sender<bool>>>>);
    impl Drop for InstallGuard {
        fn drop(&mut self) {
            if let Ok(mut slot) = self.0.lock() {
                *slot = None;
            }
        }
    }
    let _guard = InstallGuard(state.install_cancel.clone());

    let venv_dir = managed_venv_dir(&app)?;
    let uv_bin = probe_uv_binary().await;
    let py_bin = probe_python_binary().await;
    let gpu = probe_local_gpu().await;

    let extra = match package_extra.as_deref().map(str::trim) {
        Some("torch") => "mineru[torch]",
        Some("full") | Some("all") => "mineru[full]",
        _ => "mineru",
    };
    // MinerU 4.x 基础包内置 ONNX DirectML GPU 与 llama.cpp，仅在显式选择 torch/full 时才需安装 CUDA PyTorch
    let need_cuda_torch =
        extra != "mineru" && enable_cuda.unwrap_or(gpu.is_some()) && gpu.is_some();

    emit_install_progress(
        &app,
        "preparing",
        5,
        format!(
            "准备创建隔离虚拟环境：{}（{}）",
            venv_dir.display(),
            if extra == "mineru" {
                "MinerU 4.x · 内置 ONNX DirectML GPU + llama.cpp"
            } else if need_cuda_torch {
                "PyTorch NVIDIA CUDA GPU 加速"
            } else {
                "CPU 模式"
            }
        ),
        None,
        false,
        None,
    );

    if let Some(parent) = venv_dir.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建环境目录：{e}"))?;
    }

    // Step 1: 创建隔离 venv
    if !managed_venv_python_exe(&venv_dir).is_file() {
        emit_install_progress(
            &app,
            "venv",
            15,
            "正在创建 Python 独立虚拟环境…",
            None,
            false,
            None,
        );
        let cmd = if let Some(ref uv) = uv_bin {
            let mut c = hidden_tokio_command(uv);
            c.arg("venv").arg("--python").arg("3.12").arg(&venv_dir);
            c
        } else if let Some(ref py) = py_bin {
            let mut c = hidden_tokio_command(py);
            c.args(["-m", "venv"]).arg(&venv_dir);
            c
        } else {
            let msg = "未检测到 uv 或 Python 3.10+，请先安装 uv（https://docs.astral.sh/uv）或 Python 3.12。".to_string();
            emit_install_progress(&app, "error", 0, msg.clone(), None, true, Some(msg.clone()));
            return Err(msg);
        };

        let app_clone = app.clone();
        if let Err(err) =
            run_streaming_command(cmd, &mut cancel_rx, MINERU_INSTALL_TIMEOUT_SECS, |line| {
                emit_install_progress(
                    &app_clone,
                    "venv",
                    20,
                    "正在初始化虚拟环境…",
                    Some(line.to_string()),
                    false,
                    None,
                );
            })
            .await
        {
            // 若 uv --python 3.12 失败，退回到不锁死小版本重试一次
            if let Some(ref uv) = uv_bin {
                let mut fallback = hidden_tokio_command(uv);
                fallback.arg("venv").arg(&venv_dir);
                let app_fb = app.clone();
                if let Err(err2) = run_streaming_command(
                    fallback,
                    &mut cancel_rx,
                    MINERU_INSTALL_TIMEOUT_SECS,
                    |line| {
                        emit_install_progress(
                            &app_fb,
                            "venv",
                            22,
                            "正在使用系统默认 Python 创建虚拟环境…",
                            Some(line.to_string()),
                            false,
                            None,
                        );
                    },
                )
                .await
                {
                    let final_err = format!("{err}\n{err2}");
                    emit_install_progress(
                        &app,
                        "error",
                        0,
                        "创建虚拟环境失败",
                        None,
                        true,
                        Some(final_err.clone()),
                    );
                    return Err(final_err);
                }
            } else {
                emit_install_progress(
                    &app,
                    "error",
                    0,
                    "创建虚拟环境失败",
                    None,
                    true,
                    Some(err.clone()),
                );
                return Err(err);
            }
        }
    }

    let venv_python = managed_venv_python_exe(&venv_dir);

    // Step 2: 安装 MinerU
    emit_install_progress(
        &app,
        "mineru",
        35,
        format!("正在安装本地解析引擎 {extra}（首次安装依赖较多，请耐心等待）…"),
        None,
        false,
        None,
    );

    let install_cmd = if let Some(ref uv) = uv_bin {
        let mut c = hidden_tokio_command(uv);
        c.args(["pip", "install", "--python"])
            .arg(&venv_python)
            .args(["-U", extra]);
        c
    } else {
        let mut c = hidden_tokio_command(&venv_python.to_string_lossy());
        c.args(["-m", "pip", "install", "-U", extra]);
        c
    };

    let app_clone = app.clone();
    if let Err(err) = run_streaming_command(
        install_cmd,
        &mut cancel_rx,
        MINERU_INSTALL_TIMEOUT_SECS,
        |line| {
            emit_install_progress(
                &app_clone,
                "mineru",
                55,
                format!("正在安装 {extra}…"),
                Some(line.to_string()),
                false,
                None,
            );
        },
    )
    .await
    {
        let stage = if *cancel_rx.borrow() {
            "cancelled"
        } else {
            "error"
        };
        emit_install_progress(&app, stage, 0, err.clone(), None, true, Some(err.clone()));
        return Err(err);
    }

    // Step 3: 仅在用户显式选择 torch/full 扩展且有 NVIDIA GPU 时，安装 CUDA 版 PyTorch
    if need_cuda_torch {
        emit_install_progress(
            &app,
            "cuda_torch",
            72,
            "正在安装 CUDA PyTorch（约 2.4 GB，如网络较慢可改用默认 ONNX DirectML 模式）…",
            None,
            false,
            None,
        );
        let torch_cmd = if let Some(ref uv) = uv_bin {
            let mut c = hidden_tokio_command(uv);
            c.args(["pip", "install", "--python"])
                .arg(&venv_python)
                .args([
                    "--reinstall",
                    "torch",
                    "torchvision",
                    "--index-url",
                    "https://download.pytorch.org/whl/cu124",
                ]);
            c
        } else {
            let mut c = hidden_tokio_command(&venv_python.to_string_lossy());
            c.args([
                "-m",
                "pip",
                "install",
                "--force-reinstall",
                "torch",
                "torchvision",
                "--index-url",
                "https://download.pytorch.org/whl/cu124",
            ]);
            c
        };
        let app_clone = app.clone();
        if let Err(err) = run_streaming_command(
            torch_cmd,
            &mut cancel_rx,
            MINERU_INSTALL_TIMEOUT_SECS,
            |line| {
                emit_install_progress(
                    &app_clone,
                    "cuda_torch",
                    85,
                    "正在配置 CUDA GPU PyTorch…",
                    Some(line.to_string()),
                    false,
                    None,
                );
            },
        )
        .await
        {
            emit_install_progress(
                &app,
                "verifying",
                90,
                format!("CUDA PyTorch 安装未完成（仍可使用 CPU 模式）：{err}"),
                None,
                false,
                None,
            );
        }
    }

    emit_install_progress(
        &app,
        "verifying",
        95,
        "正在验证本地 MinerU CLI 可用性…",
        None,
        false,
        None,
    );

    let status = check_mineru_status(app.clone()).await?;
    if status.local_cli.available {
        emit_install_progress(
            &app,
            "done",
            100,
            format!(
                "本地 MinerU 已就绪（{}）！",
                status.local_cli.version.as_deref().unwrap_or("installed")
            ),
            None,
            true,
            None,
        );
    } else {
        let msg = "安装流程已完成，但未找到 mineru 可执行文件，请检查日志。".to_string();
        emit_install_progress(&app, "error", 0, msg.clone(), None, true, Some(msg.clone()));
        return Err(msg);
    }
    Ok(status)
}

#[tauri::command]
pub async fn cancel_mineru_local_install(state: State<'_, MineruState>) -> Result<bool, String> {
    let sender = state
        .install_cancel
        .lock()
        .map_err(|_| "安装器状态锁不可用。".to_string())?
        .clone();
    if let Some(tx) = sender {
        let _ = tx.send(true);
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
pub async fn export_paper_mineru_epub(
    app: AppHandle,
    paper_id: String,
    save_dialog: Option<bool>,
) -> Result<Option<MineruEpubResult>, String> {
    let paper = crate::literature::literature_get(app.clone(), paper_id.clone())?
        .ok_or_else(|| "找不到指定文献记录。".to_string())?;
    let opened = crate::literature::literature_open_pdf(app.clone(), paper_id)?;
    let doc = try_load_cached_parse(&app, &opened.sha256)
        .ok_or_else(|| "请先执行本地 MinerU 解析，再生成 EPUB 电子书。".to_string())?;

    let safe_stem: String = paper
        .title
        .chars()
        .map(|c| {
            if matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                c
            }
        })
        .take(72)
        .collect::<String>()
        .trim()
        .to_string();
    let file_stem = if safe_stem.is_empty() {
        paper.cite_key.clone()
    } else {
        safe_stem
    };

    let target_path = if save_dialog == Some(true) {
        let Some(selected) = app
            .dialog()
            .file()
            .set_file_name(format!("{file_stem} - 修正版.epub"))
            .add_filter("EPUB 电子书", &["epub"])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        selected
            .into_path()
            .map_err(|e| format!("无法获取 EPUB 保存路径：{e}"))?
    } else {
        paper_cache_dir(&app, &opened.sha256)?
            .join("exports")
            .join(Uuid::new_v4().to_string())
            .join(format!("{file_stem} - 修正版.epub"))
    };

    let (chapter_count, image_count) = build_epub3_archive(
        &paper.title,
        &paper.authors,
        paper.year,
        paper.venue.as_deref(),
        paper.doi.as_deref(),
        &doc,
        &target_path,
    )?;

    Ok(Some(MineruEpubResult {
        epub_path: target_path.to_string_lossy().into_owned(),
        title: paper.title,
        chapter_count,
        image_count,
    }))
}

#[tauri::command]
pub async fn export_paper_mineru_files(
    app: AppHandle,
    paper_id: String,
) -> Result<Option<MineruExportFilesResult>, String> {
    let paper = crate::literature::literature_get(app.clone(), paper_id.clone())?
        .ok_or_else(|| "找不到指定文献记录。".to_string())?;
    let opened = crate::literature::literature_open_pdf(app.clone(), paper_id)?;
    let doc = try_load_cached_parse(&app, &opened.sha256)
        .ok_or_else(|| "请先执行本地 MinerU 解析，再导出文件。".to_string())?;

    let Some(selected_dir) = app.dialog().file().blocking_pick_folder() else {
        return Ok(None);
    };
    let base_dir = selected_dir
        .into_path()
        .map_err(|e| format!("无法读取导出文件夹路径：{e}"))?;

    let safe_dir: String = paper
        .title
        .chars()
        .map(|c| {
            if matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                c
            }
        })
        .take(64)
        .collect::<String>()
        .trim()
        .to_string();
    let stem = if safe_dir.is_empty() {
        paper.cite_key.clone()
    } else {
        safe_dir
    };
    let export_dir = base_dir.join(format!("{stem} - 修正版"));
    let export_dir = match fs::create_dir(&export_dir) {
        Ok(()) => export_dir,
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            let alternate = base_dir.join(format!("{stem} - 修正版 - {}", Uuid::new_v4().simple()));
            fs::create_dir(&alternate).map_err(|e| format!("创建导出目录失败：{e}"))?;
            alternate
        }
        Err(error) => return Err(format!("创建导出目录失败：{error}")),
    };

    let md_path = export_dir.join("paper.md");
    fs::write(&md_path, doc.markdown.as_bytes())
        .map_err(|e| format!("写入 Markdown 文件失败：{e}"))?;

    let json_path = export_dir.join("content_list.normalized.json");
    if let Ok(json_bytes) = serde_json::to_vec_pretty(&doc) {
        let _ = fs::write(&json_path, json_bytes);
    }

    let src_images = PathBuf::from(&doc.images_dir);
    let dst_images = export_dir.join("images");
    let mut image_count = 0_usize;
    if src_images.is_dir() {
        fs::create_dir_all(&dst_images).map_err(|e| format!("创建 images 目录失败：{e}"))?;
        if let Ok(entries) = fs::read_dir(&src_images) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    if let Some(name) = p.file_name() {
                        if fs::copy(&p, dst_images.join(name)).is_ok() {
                            image_count += 1;
                        }
                    }
                }
            }
        }
    }

    Ok(Some(MineruExportFilesResult {
        output_dir: export_dir.to_string_lossy().into_owned(),
        markdown_path: md_path.to_string_lossy().into_owned(),
        image_count,
    }))
}

// ============================================================================
// Unit Tests
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires local MinerU cache and an explicit scratch export directory"]
    fn rebuild_paper_export_samples() {
        let cache = PathBuf::from(std::env::var_os("SEAMIND_PAPER_SAMPLE_CACHE").unwrap());
        let output = PathBuf::from(std::env::var_os("SEAMIND_PAPER_SAMPLE_OUTPUT").unwrap());
        let samples = [
            ("The Price Impact of Order Book Events", "order-book"),
            (
                "Multi-Level Order-Flow Imbalance in a Limit Order Book",
                "order-flow",
            ),
            ("Attention Is All You Need", "attention"),
        ];
        let mut tested = HashSet::new();
        for entry in fs::read_dir(cache).unwrap().flatten() {
            let dir = entry.path();
            let Ok(bytes) = fs::read(dir.join("normalized.json")) else {
                continue;
            };
            let doc: MineruParsedDocument = serde_json::from_slice(&bytes).unwrap();
            let heading: String = doc
                .markdown
                .chars()
                .take(270)
                .collect::<String>()
                .to_ascii_lowercase();
            let Some((title, name)) = samples
                .iter()
                .find(|(title, _)| heading.contains(&title.to_ascii_lowercase()))
            else {
                continue;
            };
            let dir = output.join(name);
            fs::create_dir_all(&dir).unwrap();
            let images = dir.join("images");
            fs::create_dir_all(&images).unwrap();
            for image in fs::read_dir(&doc.images_dir).unwrap().flatten() {
                if image.path().is_file() {
                    fs::copy(image.path(), images.join(image.file_name())).unwrap();
                }
            }
            let markdown = synthesize_markdown_from_blocks(&doc.blocks);
            if *name == "order-book" {
                assert!(markdown.contains("![原 PDF 第 17 页表格]("));
            }
            if *name == "order-flow" {
                assert!(markdown.contains("<sup>1</sup>"));
            }
            fs::write(dir.join("paper.md"), markdown).unwrap();
            let epub = dir.join(format!("{name}.epub"));
            build_epub3_archive(title, &[], None, None, None, &doc, &epub).unwrap();
            let mut archive = ZipArchive::new(fs::File::open(epub).unwrap()).unwrap();
            let mut math_count = 0;
            let mut displayed_math_count = 0;
            for index in 0..archive.len() {
                let mut part = archive.by_index(index).unwrap();
                if part.name().ends_with(".xhtml") || part.name().ends_with(".opf") {
                    let mut xml = String::new();
                    part.read_to_string(&mut xml).unwrap();
                    let document = roxmltree::Document::parse_with_options(
                        &xml,
                        roxmltree::ParsingOptions {
                            allow_dtd: true,
                            ..Default::default()
                        },
                    )
                    .unwrap_or_else(|error| panic!("{name}/{}: {error}", part.name()));
                    for math in document
                        .descendants()
                        .filter(|node| node.has_tag_name("math"))
                    {
                        math_count += 1;
                        displayed_math_count +=
                            usize::from(math.attribute("display") == Some("block"));
                    }
                }
            }
            assert!(math_count > 0 && displayed_math_count > 0);
            println!("{name}: {math_count} MathML elements, {displayed_math_count} block formulas");
            tested.insert(*name);
        }
        assert_eq!(tested.len(), samples.len());
    }

    #[test]
    fn validates_only_loopback_or_lan_server_urls() {
        assert!(validate_local_server_url("http://127.0.0.1:8000").is_ok());
        assert!(validate_local_server_url("http://localhost:30000/").is_ok());
        assert!(validate_local_server_url("http://192.168.1.50:8000").is_ok());
        assert!(validate_local_server_url("http://10.0.0.8:8000").is_ok());
        // 拒绝外部第三方云端 API
        assert!(validate_local_server_url("https://mineru.net").is_err());
        assert!(validate_local_server_url("https://example.com/api").is_err());
        assert!(validate_local_server_url("file:///etc/passwd").is_err());
    }

    #[test]
    fn converts_windows_paths_to_wsl_paths() {
        assert_eq!(
            windows_path_to_wsl(Path::new(r"C:\Users\demo\paper.pdf")).unwrap(),
            "/mnt/c/Users/demo/paper.pdf"
        );
        assert_eq!(
            windows_path_to_wsl(Path::new(r"\\?\D:\Research\A B\doc.pdf")).unwrap(),
            "/mnt/d/Research/A B/doc.pdf"
        );
    }

    #[test]
    fn sanitizes_table_html_while_preserving_spans() {
        let dirty = r#"<table onclick="alert(1)"><script>evil()</script><tr><th colspan="2" style="color:red">Metric</th></tr><tr><td rowspan="2">Acc</td><td>98.5%</td></tr></table>"#;
        let clean = sanitize_table_html(dirty);
        assert!(!clean.contains("script"));
        assert!(!clean.contains("onclick"));
        assert!(!clean.contains("style="));
        assert!(clean.contains(r#"<th colspan="2">Metric</th>"#));
        assert!(clean.contains(r#"<td rowspan="2">Acc</td>"#));
    }

    #[test]
    fn normalizes_mineru_v1_and_v2_content_lists() {
        let tmp = std::env::temp_dir().join(format!("seamind-mineru-test-{}", Uuid::new_v4()));
        let images_dir = tmp.join("images");
        fs::create_dir_all(&images_dir).unwrap();
        fs::write(images_dir.join("fig1.jpg"), b"\xFF\xD8\xFF\xD9").unwrap();

        let v1 = serde_json::json!([
            {
                "type": "text",
                "text": "1 Introduction",
                "text_level": 1,
                "bbox": [100, 120, 500, 160],
                "page_idx": 0
            },
            {
                "type": "equation",
                "text": "$$E = mc^2$$",
                "bbox": [200, 300, 700, 360],
                "page_idx": 0
            },
            {
                "type": "image",
                "img_path": "images/fig1.jpg",
                "image_caption": ["Figure 1: Architecture"],
                "bbox": [100, 400, 900, 700],
                "page_idx": 1
            },
            {
                "type": "table",
                "table_body": "<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>",
                "table_caption": ["Table 1: Benchmark"],
                "bbox": [100, 720, 900, 900],
                "page_idx": 1
            }
        ]);

        let blocks = normalize_content_list_value(&v1, None, &images_dir);
        assert_eq!(blocks.len(), 4);
        assert_eq!(blocks[0].block_type, "title");
        assert_eq!(blocks[0].text_level, Some(1));
        assert_eq!(blocks[0].page_number, 1);
        assert!((blocks[0].bbox.x - 0.1).abs() < 1e-6);
        assert!((blocks[0].bbox.width - 0.4).abs() < 1e-6);
        assert_eq!(blocks[1].block_type, "equation");
        assert_eq!(blocks[1].latex.as_deref(), Some("E = mc^2"));
        assert_eq!(blocks[2].page_number, 2);
        assert!(blocks[2].image_abs_path.is_some());
        assert_eq!(blocks[3].block_type, "table");
        assert!(blocks[3].html.as_deref().unwrap().contains("<table>"));

        // v2 按页二维结构
        let v2 = serde_json::json!([
            [
                {
                    "type": "title",
                    "content": { "title_content": [{ "content": "Abstract" }], "level": 1 },
                    "bbox": [100, 100, 400, 150]
                }
            ],
            [
                {
                    "type": "equation",
                    "content": { "math_content": "a^2 + b^2 = c^2" },
                    "bbox": [150, 200, 600, 260]
                }
            ]
        ]);
        let blocks_v2 = normalize_content_list_value(&v2, None, &images_dir);
        assert_eq!(blocks_v2.len(), 2);
        assert_eq!(blocks_v2[0].page_number, 1);
        assert_eq!(blocks_v2[0].text.as_deref(), Some("Abstract"));
        assert_eq!(blocks_v2[1].page_number, 2);
        assert_eq!(blocks_v2[1].latex.as_deref(), Some("a^2 + b^2 = c^2"));

        // 验证纯 Rust EPUB 3.0 打包合法性
        let doc = MineruParsedDocument {
            schema_version: MINERU_SCHEMA_VERSION,
            pdf_sha256: "a".repeat(64),
            runtime: "local_cli".to_string(),
            backend: "pipeline".to_string(),
            device: "cuda".to_string(),
            parsed_at: 1,
            page_count: 2,
            markdown: synthesize_markdown_from_blocks(&blocks),
            images_dir: images_dir.to_string_lossy().into_owned(),
            blocks,
            stats: MineruParseStats {
                title_count: 1,
                paragraph_count: 0,
                image_count: 1,
                table_count: 1,
                equation_count: 1,
            },
        };
        let epub_path = tmp.join("test.epub");
        let (ch_count, img_count) = build_epub3_archive(
            "Attention Is All You Need",
            &["Ashish Vaswani".to_string()],
            Some(2017),
            Some("NeurIPS"),
            Some("10.48550/arXiv.1706.03762"),
            &doc,
            &epub_path,
        )
        .unwrap();
        assert_eq!(ch_count, 2);
        assert_eq!(img_count, 1);

        let epub_file = fs::File::open(&epub_path).unwrap();
        let mut archive = ZipArchive::new(epub_file).unwrap();
        assert_eq!(archive.by_index(0).unwrap().name(), "mimetype");
        assert!(archive.by_name("OEBPS/content.opf").is_ok());
        assert!(archive.by_name("OEBPS/nav.xhtml").is_ok());
        assert!(archive.by_name("OEBPS/images/fig1.jpg").is_ok());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn safe_zip_rejects_path_traversal() {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut writer = ZipWriter::new(&mut buf);
            let opts = SimpleFileOptions::default();
            writer.start_file("../evil.txt", opts).unwrap();
            writer.write_all(b"boom").unwrap();
            writer.finish().unwrap();
        }
        let tmp = std::env::temp_dir().join(format!("seamind-zip-slip-{}", Uuid::new_v4()));
        let res = safe_extract_zip_bytes(buf.get_ref(), &tmp);
        assert!(res.is_err());
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn detects_mineru_v4_version_and_maps_tiers() {
        assert!(is_mineru_v4_version(Some("MinerU 版本: 4.3.0")));
        assert!(is_mineru_v4_version(Some("mineru 4.2.1")));
        assert!(!is_mineru_v4_version(Some("mineru 2.5.4")));
        assert_eq!(mineru_v4_tier_for_backend("pipeline"), "basic");
        assert_eq!(mineru_v4_tier_for_backend("flash"), "flash");
        assert_eq!(mineru_v4_tier_for_backend("hybrid-auto-engine"), "standard");
        assert_eq!(mineru_v4_tier_for_backend("vlm-auto-engine"), "advanced");
    }
}
