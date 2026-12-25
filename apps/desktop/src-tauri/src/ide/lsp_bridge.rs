use super::workspace_fs::{canonical_root, run_blocking, safe_relative_join, to_unix_relative};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::State;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IdeLspToolStatus {
    pub language: String,
    pub server_name: String,
    pub binary_path: Option<String>,
    pub available: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IdeLspDetection {
    pub servers: Vec<IdeLspToolStatus>,
    pub ruff_path: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IdeDiagnostic {
    pub line: usize,
    pub column: usize,
    pub end_line: usize,
    pub end_column: usize,
    pub severity: String, // "error" | "warning" | "info"
    pub message: String,
    pub source: String,
    pub code: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IdeCompletionItem {
    pub label: String,
    pub kind: String,
    pub detail: Option<String>,
    pub documentation: Option<String>,
    pub insert_text: Option<String>,
    pub insert_text_format: Option<u64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IdeHoverResult {
    pub contents: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IdeDefinitionLocation {
    pub relative_path: String,
    pub line: usize,
    pub column: usize,
}

/// Cheap cloneable RPC handle so LSP requests NEVER hold the global sessions lock while awaiting replies.
#[derive(Clone)]
struct LspRpcHandle {
    server_name: String,
    root_path: PathBuf,
    stdin: Arc<Mutex<ChildStdin>>,
    pending: Arc<Mutex<HashMap<u64, mpsc::Sender<Value>>>>,
    diagnostics: Arc<Mutex<HashMap<String, Vec<IdeDiagnostic>>>>,
    next_id: Arc<AtomicU64>,
}

struct LspSession {
    rpc: LspRpcHandle,
    opened_versions: HashMap<String, i64>,
    _child: Child,
}

#[derive(Default)]
pub struct IdeLspState {
    sessions: Arc<Mutex<HashMap<String, LspSession>>>,
    spawning: Arc<Mutex<HashSet<String>>>,
}

fn binary_cache() -> &'static Mutex<HashMap<String, Option<PathBuf>>> {
    static CACHE: OnceLock<Mutex<HashMap<String, Option<PathBuf>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn path_to_file_uri(path: &Path) -> String {
    let raw = path.to_string_lossy().replace('\\', "/");
    let stripped = raw.strip_prefix("//?/").unwrap_or(&raw);
    if stripped.starts_with('/') {
        format!("file://{stripped}")
    } else {
        format!("file:///{stripped}")
    }
}

fn file_uri_to_path(uri: &str) -> Option<PathBuf> {
    let rest = uri.strip_prefix("file://")?;
    let decoded = url::Url::parse(uri).ok()?.to_file_path().ok();
    if decoded.is_some() {
        return decoded;
    }
    let clean = rest.trim_start_matches('/');
    Some(PathBuf::from(clean))
}

fn locate_binary(root: Option<&Path>, names: &[&str]) -> Option<PathBuf> {
    let cache_key = format!(
        "{}::{}",
        root.map(|r| r.to_string_lossy().to_lowercase())
            .unwrap_or_default(),
        names.join(",")
    );
    if let Ok(map) = binary_cache().lock() {
        if let Some(cached) = map.get(&cache_key) {
            return cached.clone();
        }
    }

    let mut extra_dirs: Vec<PathBuf> = Vec::new();
    if let Some(r) = root {
        if cfg!(windows) {
            extra_dirs.push(r.join(".venv").join("Scripts"));
            extra_dirs.push(r.join("venv").join("Scripts"));
            extra_dirs.push(r.join("node_modules").join(".bin"));
        } else {
            extra_dirs.push(r.join(".venv").join("bin"));
            extra_dirs.push(r.join("venv").join("bin"));
            extra_dirs.push(r.join("node_modules").join(".bin"));
        }
    }

    let path_var = std::env::var_os("PATH").unwrap_or_default();
    let mut search_dirs = extra_dirs;
    search_dirs.extend(std::env::split_paths(&path_var));

    let exts: &[&str] = if cfg!(windows) {
        &["", ".exe", ".cmd", ".bat"]
    } else {
        &[""]
    };

    let mut found: Option<PathBuf> = None;
    'outer: for name in names {
        for dir in &search_dirs {
            for ext in exts {
                let candidate = dir.join(format!("{name}{ext}"));
                if candidate.is_file() {
                    found = Some(candidate);
                    break 'outer;
                }
            }
        }
    }

    if let Ok(mut map) = binary_cache().lock() {
        if map.len() > 256 {
            map.clear();
        }
        map.insert(cache_key, found.clone());
    }
    found
}

fn r_languageserver_probe_cache() -> &'static Mutex<HashMap<String, bool>> {
    static CACHE: OnceLock<Mutex<HashMap<String, bool>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn check_r_languageserver_installed(r_bin: &Path) -> bool {
    let key = r_bin.to_string_lossy().to_lowercase();
    if let Ok(map) = r_languageserver_probe_cache().lock() {
        if let Some(&cached) = map.get(&key) {
            return cached;
        }
    }
    let mut cmd = Command::new(r_bin);
    cmd.args([
        "--slave",
        "-e",
        "quit(status = if (requireNamespace('languageserver', quietly = TRUE)) 0 else 1)",
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let ok = cmd
        .status()
        .map(|s| s.success())
        .unwrap_or(false);

    if let Ok(mut map) = r_languageserver_probe_cache().lock() {
        map.insert(key, ok);
    }
    ok
}

fn resolve_server_spec(root: &Path, language: &str) -> Option<(String, PathBuf, Vec<String>)> {
    match language {
        "python" => {
            // Prefer Astral's ultra-fast Rust-native `ty` LSP, then basedpyright/pyright, then pylsp fallback.
            if let Some(p) = locate_binary(Some(root), &["ty"]) {
                return Some(("ty".into(), p, vec!["server".into()]));
            }
            if let Some(p) = locate_binary(Some(root), &["basedpyright-langserver"]) {
                return Some(("basedpyright".into(), p, vec!["--stdio".into()]));
            }
            if let Some(p) = locate_binary(Some(root), &["pyright-langserver"]) {
                return Some(("pyright".into(), p, vec!["--stdio".into()]));
            }
            if let Some(p) = locate_binary(Some(root), &["pylsp"]) {
                return Some(("pylsp".into(), p, vec![]));
            }
            None
        }
        "cpp" | "c" | "cuda" => {
            locate_binary(Some(root), &["clangd"]).map(|p| ("clangd".into(), p, vec![]))
        }
        "java" => locate_binary(Some(root), &["jdtls"]).map(|p| ("jdtls".into(), p, vec![])),
        "r" => {
            let r_bin = locate_binary(Some(root), &["R"])?;
            if check_r_languageserver_installed(&r_bin) {
                Some((
                    "r-languageserver".into(),
                    r_bin,
                    vec!["--slave".into(), "-e".into(), "languageserver::run()".into()],
                ))
            } else {
                None
            }
        }
        "typescript" | "javascript" => locate_binary(Some(root), &["typescript-language-server"])
            .map(|p| ("tsserver".into(), p, vec!["--stdio".into()])),
        "html" => locate_binary(Some(root), &["vscode-html-language-server"])
            .map(|p| ("vscode-html".into(), p, vec!["--stdio".into()])),
        "css" => locate_binary(Some(root), &["vscode-css-language-server"])
            .map(|p| ("vscode-css".into(), p, vec!["--stdio".into()])),
        "rust" => locate_binary(Some(root), &["rust-analyzer"])
            .map(|p| ("rust-analyzer".into(), p, vec![])),
        _ => None,
    }
}

fn send_lsp_message(stdin: &Arc<Mutex<ChildStdin>>, payload: &Value) -> Result<(), String> {
    let body = serde_json::to_string(payload).map_err(|e| e.to_string())?;
    let header = format!("Content-Length: {}\r\n\r\n", body.len());
    let mut guard = stdin
        .lock()
        .map_err(|_| "LSP stdin lock poisoned".to_string())?;
    guard
        .write_all(header.as_bytes())
        .and_then(|_| guard.write_all(body.as_bytes()))
        .and_then(|_| guard.flush())
        .map_err(|e| format!("写入 LSP 消息失败：{e}"))
}

fn lsp_request(
    rpc: &LspRpcHandle,
    method: &str,
    params: Value,
    timeout_ms: u64,
) -> Result<Value, String> {
    let id = rpc.next_id.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = mpsc::channel();
    {
        let mut map = rpc
            .pending
            .lock()
            .map_err(|_| "LSP pending lock poisoned".to_string())?;
        map.insert(id, tx);
    }

    let req = json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": method,
        "params": params,
    });
    if let Err(err) = send_lsp_message(&rpc.stdin, &req) {
        if let Ok(mut map) = rpc.pending.lock() {
            map.remove(&id);
        }
        return Err(err);
    }

    match rx.recv_timeout(Duration::from_millis(timeout_ms)) {
        Ok(resp) => {
            if let Some(err) = resp.get("error") {
                return Err(err.to_string());
            }
            Ok(resp.get("result").cloned().unwrap_or(Value::Null))
        }
        Err(_) => {
            if let Ok(mut map) = rpc.pending.lock() {
                map.remove(&id);
            }
            Err(format!("LSP 请求 {method} 超时"))
        }
    }
}

fn lsp_notify(rpc: &LspRpcHandle, method: &str, params: Value) -> Result<(), String> {
    let msg = json!({
        "jsonrpc": "2.0",
        "method": method,
        "params": params,
    });
    send_lsp_message(&rpc.stdin, &msg)
}

fn parse_lsp_diagnostics(params: &Value, server_name: &str) -> Option<(String, Vec<IdeDiagnostic>)> {
    let uri = params.get("uri")?.as_str()?.to_string();
    let arr = params.get("diagnostics")?.as_array()?;
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let range = match item.get("range") {
            Some(r) => r,
            None => continue,
        };
        let start = range.get("start");
        let end = range.get("end");
        let line = start
            .and_then(|s| s.get("line"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as usize
            + 1;
        let column = start
            .and_then(|s| s.get("character"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as usize
            + 1;
        let end_line = end
            .and_then(|s| s.get("line"))
            .and_then(|v| v.as_u64())
            .unwrap_or((line - 1) as u64) as usize
            + 1;
        let end_column = end
            .and_then(|s| s.get("character"))
            .and_then(|v| v.as_u64())
            .unwrap_or((column - 1) as u64) as usize
            + 1;
        let sev_num = item.get("severity").and_then(|v| v.as_u64()).unwrap_or(2);
        let severity = match sev_num {
            1 => "error",
            2 => "warning",
            _ => "info",
        }
        .to_string();
        let message = item
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let source = item
            .get("source")
            .and_then(|v| v.as_str())
            .unwrap_or(server_name)
            .to_string();
        let code = item.get("code").and_then(|c| {
            c.as_str()
                .map(|s| s.to_string())
                .or_else(|| c.as_i64().map(|n| n.to_string()))
        });
        out.push(IdeDiagnostic {
            line,
            column,
            end_line,
            end_column,
            severity,
            message,
            source,
            code,
        });
    }
    Some((uri, out))
}

fn spawn_lsp_session(root_path: &Path, language: &str) -> Result<LspSession, String> {
    let (server_name, bin, args) = resolve_server_spec(root_path, language)
        .ok_or_else(|| format!("未检测到 {language} 语言服务器"))?;

    let mut cmd = Command::new(&bin);
    cmd.current_dir(root_path)
        .args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动语言服务器 {server_name} 失败：{e}"))?;
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "无法获取 LSP stdin".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法获取 LSP stdout".to_string())?;

    let stdin_arc = Arc::new(Mutex::new(stdin));
    let pending: Arc<Mutex<HashMap<u64, mpsc::Sender<Value>>>> =
        Arc::new(Mutex::new(HashMap::new()));
    let diagnostics: Arc<Mutex<HashMap<String, Vec<IdeDiagnostic>>>> =
        Arc::new(Mutex::new(HashMap::new()));
    let next_id = Arc::new(AtomicU64::new(1));

    let pending_reader = Arc::clone(&pending);
    let diag_reader = Arc::clone(&diagnostics);
    let server_label = server_name.clone();

    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        loop {
            let mut content_length: Option<usize> = None;
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => return,
                    Ok(_) => {
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            break;
                        }
                        if let Some(val) = trimmed
                            .strip_prefix("Content-Length:")
                            .or_else(|| trimmed.strip_prefix("content-length:"))
                        {
                            content_length = val.trim().parse::<usize>().ok();
                        }
                    }
                }
            }
            let len = match content_length {
                Some(n) if n > 0 && n < 32 * 1024 * 1024 => n,
                _ => continue,
            };
            let mut buf = vec![0u8; len];
            if reader.read_exact(&mut buf).is_err() {
                return;
            }
            let msg: Value = match serde_json::from_slice(&buf) {
                Ok(v) => v,
                Err(_) => continue,
            };

            if let Some(id) = msg.get("id").and_then(|v| v.as_u64()) {
                if let Ok(mut map) = pending_reader.lock() {
                    if let Some(tx) = map.remove(&id) {
                        let _ = tx.send(msg);
                    }
                }
            } else if msg.get("method").and_then(|m| m.as_str())
                == Some("textDocument/publishDiagnostics")
            {
                if let Some(params) = msg.get("params") {
                    if let Some((uri, diags)) = parse_lsp_diagnostics(params, &server_label) {
                        if let Ok(mut map) = diag_reader.lock() {
                            map.insert(uri, diags);
                        }
                    }
                }
            }
        }
    });

    let rpc = LspRpcHandle {
        server_name,
        root_path: root_path.to_path_buf(),
        stdin: stdin_arc,
        pending,
        diagnostics,
        next_id,
    };

    let root_uri = path_to_file_uri(root_path);
    let _ = lsp_request(
        &rpc,
        "initialize",
        json!({
            "processId": std::process::id(),
            "rootUri": root_uri,
            "capabilities": {
                "textDocument": {
                    "completion": { "completionItem": { "snippetSupport": false } },
                    "hover": { "contentFormat": ["markdown", "plaintext"] },
                    "definition": { "linkSupport": false },
                    "publishDiagnostics": {}
                }
            }
        }),
        4500,
    )?;
    let _ = lsp_notify(&rpc, "initialized", json!({}));

    Ok(LspSession {
        rpc,
        opened_versions: HashMap::new(),
        _child: child,
    })
}

fn session_key(root: &Path, language: &str) -> String {
    let norm_lang = match language {
        "c" | "cuda" => "cpp",
        "javascript" => "typescript",
        other => other,
    };
    format!("{}::{}", root.to_string_lossy().to_lowercase(), norm_lang)
}

fn lsp_language_id(language: &str) -> &str {
    match language {
        "python" => "python",
        "typescript" => "typescript",
        "javascript" => "javascript",
        "java" => "java",
        "r" => "r",
        "html" => "html",
        "css" => "css",
        "rust" => "rust",
        "cpp" | "cuda" => "cpp",
        "c" => "c",
        _ => "plaintext",
    }
}

fn completion_kind_label(kind_num: u64) -> &'static str {
    match kind_num {
        2 => "method",
        3 => "function",
        4 => "class",
        5 => "property",
        6 => "variable",
        7 => "class",
        8 => "interface",
        9 => "namespace",
        10 => "property",
        14 => "keyword",
        15 => "snippet",
        21 => "constant",
        22 => "class",
        _ => "text",
    }
}

fn parse_lsp_completion_items(result: &Value) -> Vec<IdeCompletionItem> {
    let items_arr = result
        .as_array()
        .or_else(|| result.get("items").and_then(|v| v.as_array()));
    let mut out = Vec::new();
    if let Some(arr) = items_arr {
        for item in arr.iter().take(80) {
            let label = match item.get("label").and_then(|v| v.as_str()) {
                Some(l) if !l.is_empty() => l.to_string(),
                _ => continue,
            };
            let kind = completion_kind_label(
                item.get("kind").and_then(|v| v.as_u64()).unwrap_or(1),
            )
            .to_string();
            let detail = item
                .get("detail")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let documentation = item.get("documentation").and_then(|d| {
                d.as_str().map(|s| s.to_string()).or_else(|| {
                    d.get("value")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string())
                })
            });
            let insert_text = item
                .get("insertText")
                .and_then(|v| v.as_str())
                .or_else(|| {
                    item.get("textEdit")
                        .and_then(|te| te.get("newText"))
                        .and_then(|v| v.as_str())
                })
                .map(|s| s.to_string());
            let insert_text_format = item
                .get("insertTextFormat")
                .and_then(|v| v.as_u64());
            out.push(IdeCompletionItem {
                label,
                kind,
                detail,
                documentation,
                insert_text,
                insert_text_format,
            });
        }
    }
    out
}

#[tauri::command]
pub async fn ide_lsp_detect(root: Option<String>) -> Result<IdeLspDetection, String> {
    run_blocking(move || {
        let root_path = root
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .and_then(|r| canonical_root(r).ok());

        let mut servers = Vec::new();
        for (lang, default_name, bins) in [
            (
                "python",
                "ty / basedpyright / pyright",
                &["ty", "basedpyright-langserver", "pyright-langserver", "pylsp"][..],
            ),
            ("cpp", "clangd", &["clangd"][..]),
            ("java", "jdtls", &["jdtls"][..]),
            (
                "typescript",
                "typescript-language-server",
                &["typescript-language-server"][..],
            ),
            (
                "html",
                "vscode-html-language-server",
                &["vscode-html-language-server"][..],
            ),
            (
                "css",
                "vscode-css-language-server",
                &["vscode-css-language-server"][..],
            ),
            ("rust", "rust-analyzer", &["rust-analyzer"][..]),
        ] {
            let found = locate_binary(root_path.as_deref(), bins);
            let server_name = found
                .as_ref()
                .and_then(|p| p.file_stem())
                .and_then(|s| s.to_str())
                .unwrap_or(default_name)
                .to_string();
            servers.push(IdeLspToolStatus {
                language: lang.to_string(),
                server_name,
                binary_path: found.as_ref().map(|p| p.to_string_lossy().to_string()),
                available: found.is_some(),
            });
        }

        // Probe R languageserver package only if R is installed
        let r_bin = locate_binary(root_path.as_deref(), &["R"]);
        let r_available = r_bin
            .as_deref()
            .map(check_r_languageserver_installed)
            .unwrap_or(false);
        servers.push(IdeLspToolStatus {
            language: "r".to_string(),
            server_name: "r-languageserver".to_string(),
            binary_path: if r_available {
                r_bin.map(|p| p.to_string_lossy().to_string())
            } else {
                None
            },
            available: r_available,
        });

        let ruff_path = locate_binary(root_path.as_deref(), &["ruff"])
            .map(|p| p.to_string_lossy().to_string());

        Ok(IdeLspDetection { servers, ruff_path })
    })
    .await
}

#[tauri::command]
pub async fn ide_lsp_sync_document(
    state: State<'_, IdeLspState>,
    root: String,
    relative_path: String,
    language: String,
    content: String,
) -> Result<Option<String>, String> {
    let sessions = Arc::clone(&state.sessions);
    let spawning = Arc::clone(&state.spawning);

    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let key = session_key(&root_path, &language);

        // Check if session already exists; if not, spawn completely OUTSIDE the global sessions lock.
        let already_exists = sessions
            .lock()
            .map_err(|_| "LSP state lock poisoned".to_string())?
            .contains_key(&key);

        if !already_exists {
            let should_spawn = {
                let mut sp = spawning
                    .lock()
                    .map_err(|_| "LSP spawning lock poisoned".to_string())?;
                if sp.contains(&key) {
                    false
                } else {
                    sp.insert(key.clone());
                    true
                }
            };
            if !should_spawn {
                return Ok(None);
            }

            let spawn_res = spawn_lsp_session(&root_path, &language);
            if let Ok(mut sp) = spawning.lock() {
                sp.remove(&key);
            }
            match spawn_res {
                Ok(session) => {
                    let mut guard = sessions
                        .lock()
                        .map_err(|_| "LSP state lock poisoned".to_string())?;
                    guard.insert(key.clone(), session);
                }
                Err(_) => return Ok(None),
            }
        }

        let full_path = safe_relative_join(&root_path, &relative_path)?;
        let uri = path_to_file_uri(&full_path);

        // Extract lightweight RPC handle & version under microsecond lock, then send notification lock-free.
        let (rpc, next_ver_opt) = {
            let mut guard = sessions
                .lock()
                .map_err(|_| "LSP state lock poisoned".to_string())?;
            let Some(session) = guard.get_mut(&key) else {
                return Ok(None);
            };
            let rpc = session.rpc.clone();
            let ver = if let Some(v) = session.opened_versions.get_mut(&uri) {
                *v += 1;
                Some(*v)
            } else {
                session.opened_versions.insert(uri.clone(), 1);
                None
            };
            (rpc, ver)
        };

        if let Some(next_ver) = next_ver_opt {
            let _ = lsp_notify(
                &rpc,
                "textDocument/didChange",
                json!({
                    "textDocument": { "uri": uri, "version": next_ver },
                    "contentChanges": [{ "text": content }]
                }),
            );
        } else {
            let _ = lsp_notify(
                &rpc,
                "textDocument/didOpen",
                json!({
                    "textDocument": {
                        "uri": uri,
                        "languageId": lsp_language_id(&language),
                        "version": 1,
                        "text": content
                    }
                }),
            );
        }

        Ok(Some(rpc.server_name))
    })
    .await
}

#[tauri::command]
pub async fn ide_lsp_complete(
    state: State<'_, IdeLspState>,
    root: String,
    relative_path: String,
    language: String,
    line: usize,
    character: usize,
) -> Result<Vec<IdeCompletionItem>, String> {
    let sessions = Arc::clone(&state.sessions);
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let key = session_key(&root_path, &language);
        let rpc = {
            let guard = sessions
                .lock()
                .map_err(|_| "LSP state lock poisoned".to_string())?;
            match guard.get(&key) {
                Some(s) => s.rpc.clone(),
                None => return Ok(Vec::new()),
            }
        };

        let full_path = safe_relative_join(&root_path, &relative_path)?;
        let uri = path_to_file_uri(&full_path);
        let result = lsp_request(
            &rpc,
            "textDocument/completion",
            json!({
                "textDocument": { "uri": uri },
                "position": { "line": line.saturating_sub(1), "character": character.saturating_sub(1) }
            }),
            1800,
        )
        .unwrap_or(Value::Null);

        Ok(parse_lsp_completion_items(&result))
    })
    .await
}

#[tauri::command]
pub async fn ide_lsp_hover(
    state: State<'_, IdeLspState>,
    root: String,
    relative_path: String,
    language: String,
    line: usize,
    character: usize,
) -> Result<Option<IdeHoverResult>, String> {
    let sessions = Arc::clone(&state.sessions);
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let key = session_key(&root_path, &language);
        let rpc = {
            let guard = sessions
                .lock()
                .map_err(|_| "LSP state lock poisoned".to_string())?;
            match guard.get(&key) {
                Some(s) => s.rpc.clone(),
                None => return Ok(None),
            }
        };

        let full_path = safe_relative_join(&root_path, &relative_path)?;
        let uri = path_to_file_uri(&full_path);
        let result = lsp_request(
            &rpc,
            "textDocument/hover",
            json!({
                "textDocument": { "uri": uri },
                "position": { "line": line.saturating_sub(1), "character": character.saturating_sub(1) }
            }),
            1200,
        )
        .unwrap_or(Value::Null);

        let contents = match result.get("contents") {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Object(map)) => map
                .get("value")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            Some(Value::Array(arr)) => arr
                .iter()
                .filter_map(|v| {
                    v.as_str().map(|s| s.to_string()).or_else(|| {
                        v.get("value")
                            .and_then(|s| s.as_str())
                            .map(|s| s.to_string())
                    })
                })
                .collect::<Vec<_>>()
                .join("\n\n"),
            _ => String::new(),
        };

        if contents.trim().is_empty() {
            Ok(None)
        } else {
            Ok(Some(IdeHoverResult { contents }))
        }
    })
    .await
}

#[tauri::command]
pub async fn ide_lsp_definition(
    state: State<'_, IdeLspState>,
    root: String,
    relative_path: String,
    language: String,
    line: usize,
    character: usize,
) -> Result<Option<IdeDefinitionLocation>, String> {
    let sessions = Arc::clone(&state.sessions);
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let key = session_key(&root_path, &language);
        let rpc = {
            let guard = sessions
                .lock()
                .map_err(|_| "LSP state lock poisoned".to_string())?;
            match guard.get(&key) {
                Some(s) => s.rpc.clone(),
                None => return Ok(None),
            }
        };

        let full_path = safe_relative_join(&root_path, &relative_path)?;
        let uri = path_to_file_uri(&full_path);
        let result = lsp_request(
            &rpc,
            "textDocument/definition",
            json!({
                "textDocument": { "uri": uri },
                "position": { "line": line.saturating_sub(1), "character": character.saturating_sub(1) }
            }),
            2000,
        )
        .unwrap_or(Value::Null);

        let first_loc = if let Some(arr) = result.as_array() {
            arr.first().cloned()
        } else if result.is_object() {
            Some(result)
        } else {
            None
        };

        let loc = match first_loc {
            Some(v) => v,
            None => return Ok(None),
        };

        let target_uri = match loc
            .get("uri")
            .or_else(|| loc.get("targetUri"))
            .and_then(|v| v.as_str())
        {
            Some(u) => u,
            None => return Ok(None),
        };
        let range = loc
            .get("range")
            .or_else(|| loc.get("targetSelectionRange"))
            .or_else(|| loc.get("targetRange"));
        let target_line = range
            .and_then(|r| r.get("start"))
            .and_then(|s| s.get("line"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as usize
            + 1;
        let target_col = range
            .and_then(|r| r.get("start"))
            .and_then(|s| s.get("character"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as usize
            + 1;

        let target_path = match file_uri_to_path(target_uri) {
            Some(p) => p,
            None => return Ok(None),
        };
        let canon_target = std::fs::canonicalize(&target_path).unwrap_or(target_path);
        if !canon_target.starts_with(&rpc.root_path) {
            return Ok(None);
        }

        Ok(Some(IdeDefinitionLocation {
            relative_path: to_unix_relative(&rpc.root_path, &canon_target),
            line: target_line,
            column: target_col,
        }))
    })
    .await
}

#[tauri::command]
pub async fn ide_lsp_diagnostics(
    state: State<'_, IdeLspState>,
    root: String,
    relative_path: String,
    language: String,
    content: String,
) -> Result<Vec<IdeDiagnostic>, String> {
    let sessions = Arc::clone(&state.sessions);
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let mut merged: Vec<IdeDiagnostic> = Vec::new();

        // 1) Collect cached LSP diagnostics (microsecond lock)
        let key = session_key(&root_path, &language);
        let diag_arc = sessions
            .lock()
            .ok()
            .and_then(|g| g.get(&key).map(|s| Arc::clone(&s.rpc.diagnostics)));
        if let Some(diag_map) = diag_arc {
            if let Ok(full_path) = safe_relative_join(&root_path, &relative_path) {
                let uri = path_to_file_uri(&full_path);
                if let Ok(map) = diag_map.lock() {
                    if let Some(diags) = map.get(&uri) {
                        merged.extend(diags.iter().cloned());
                    }
                }
            }
        }

        // 2) For Python, also run ultra-fast Ruff check over stdin if installed (binary path cached)
        if language == "python" {
            if let Some(ruff_bin) = locate_binary(Some(&root_path), &["ruff"]) {
                let mut cmd = Command::new(ruff_bin);
                cmd.current_dir(&root_path)
                    .args([
                        "check",
                        "--output-format",
                        "json",
                        "--stdin-filename",
                        &relative_path,
                        "-",
                    ])
                    .stdin(Stdio::piped())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::null());
                #[cfg(windows)]
                cmd.creation_flags(CREATE_NO_WINDOW);

                if let Ok(mut child) = cmd.spawn() {
                    if let Some(mut stdin) = child.stdin.take() {
                        let _ = stdin.write_all(content.as_bytes());
                    }
                    if let Ok(out) = child.wait_with_output() {
                        if let Ok(Value::Array(items)) =
                            serde_json::from_slice::<Value>(&out.stdout)
                        {
                            for item in items.iter().take(120) {
                                let loc = item.get("location");
                                let end_loc = item.get("end_location");
                                let line = loc
                                    .and_then(|l| l.get("row"))
                                    .and_then(|v| v.as_u64())
                                    .unwrap_or(1) as usize;
                                let column = loc
                                    .and_then(|l| l.get("column"))
                                    .and_then(|v| v.as_u64())
                                    .unwrap_or(1) as usize;
                                let end_line = end_loc
                                    .and_then(|l| l.get("row"))
                                    .and_then(|v| v.as_u64())
                                    .unwrap_or(line as u64)
                                    as usize;
                                let end_column = end_loc
                                    .and_then(|l| l.get("column"))
                                    .and_then(|v| v.as_u64())
                                    .unwrap_or((column + 1) as u64)
                                    as usize;
                                let code = item
                                    .get("code")
                                    .and_then(|v| v.as_str())
                                    .map(|s| s.to_string());
                                let message = item
                                    .get("message")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .to_string();
                                let severity = if code
                                    .as_deref()
                                    .map(|c| c.starts_with('E') || c == "F821" || c == "F822")
                                    .unwrap_or(false)
                                {
                                    "error"
                                } else {
                                    "warning"
                                };
                                merged.push(IdeDiagnostic {
                                    line,
                                    column,
                                    end_line,
                                    end_column,
                                    severity: severity.to_string(),
                                    message,
                                    source: "ruff".to_string(),
                                    code,
                                });
                            }
                        }
                    }
                }
            }
        }

        Ok(merged)
    })
    .await
}

#[tauri::command]
pub async fn ide_format_document(
    root: String,
    relative_path: String,
    language: String,
    content: String,
) -> Result<Option<String>, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let (bin, args): (PathBuf, Vec<String>) = match language.as_str() {
            "python" => {
                let Some(ruff) = locate_binary(Some(&root_path), &["ruff"]) else {
                    return Err("未检测到 ruff，请先安装 ruff 以启用极速 Python 格式化。".into());
                };
                (
                    ruff,
                    vec![
                        "format".into(),
                        "--stdin-filename".into(),
                        relative_path,
                        "-".into(),
                    ],
                )
            }
            "rust" => {
                let Some(rustfmt) = locate_binary(Some(&root_path), &["rustfmt"]) else {
                    return Err("未检测到 rustfmt。".into());
                };
                (rustfmt, vec!["--emit".into(), "stdout".into()])
            }
            "cpp" | "c" | "cuda" => {
                let Some(cf) = locate_binary(Some(&root_path), &["clang-format"]) else {
                    return Err("未检测到 clang-format。".into());
                };
                (cf, vec![format!("--assume-filename={relative_path}")])
            }
            _ => return Ok(None),
        };

        let mut cmd = Command::new(bin);
        cmd.current_dir(&root_path)
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("启动格式化工具失败：{e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(content.as_bytes())
                .map_err(|e| format!("发送待格式化代码失败：{e}"))?;
        }
        let out = child
            .wait_with_output()
            .map_err(|e| format!("等待格式化完成失败：{e}"))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if stderr.is_empty() {
                "格式化失败，请先检查代码语法。".into()
            } else {
                stderr
            });
        }
        Ok(Some(String::from_utf8_lossy(&out.stdout).into_owned()))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lsp_language_and_session_mapping_covers_java_r_html_css() {
        let root = Path::new("/tmp/project");
        assert_eq!(lsp_language_id("java"), "java");
        assert_eq!(lsp_language_id("r"), "r");
        assert_eq!(lsp_language_id("html"), "html");
        assert_eq!(lsp_language_id("css"), "css");
        assert_eq!(session_key(root, "c"), session_key(root, "cpp"));
        assert_eq!(session_key(root, "javascript"), session_key(root, "typescript"));
        assert_ne!(session_key(root, "java"), session_key(root, "r"));
    }

    #[test]
    fn parses_lsp_completion_items_with_snippets_and_text_edit() {
        let payload = json!({
            "isIncomplete": false,
            "items": [
                {
                    "label": "println",
                    "kind": 2,
                    "detail": "void println(String x)",
                    "documentation": { "kind": "markdown", "value": "Prints a String and terminates the line." },
                    "insertText": "println(${1:x})",
                    "insertTextFormat": 2
                },
                {
                    "label": "printf",
                    "kind": 3,
                    "detail": "int printf(const char*, ...)",
                    "textEdit": { "newText": "printf(\"$1\\n\", $2)" },
                    "insertTextFormat": 2
                },
                {
                    "label": "fori",
                    "kind": 15,
                    "insertText": "for (int i = 0; i < $1; i++) {\n  $0\n}",
                    "insertTextFormat": 2
                }
            ]
        });

        let parsed = parse_lsp_completion_items(&payload);
        assert_eq!(parsed.len(), 3);
        assert_eq!(parsed[0].label, "println");
        assert_eq!(parsed[0].kind, "method");
        assert_eq!(parsed[0].insert_text_format, Some(2));
        assert_eq!(
            parsed[0].documentation.as_deref(),
            Some("Prints a String and terminates the line.")
        );
        assert_eq!(
            parsed[1].insert_text.as_deref(),
            Some("printf(\"$1\\n\", $2)")
        );
        assert_eq!(parsed[2].kind, "snippet");
    }
}
