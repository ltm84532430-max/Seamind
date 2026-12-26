use super::workspace_fs::{canonical_root, run_blocking, safe_relative_join};
use regex::Regex;
use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const MAX_OUTPUT_CHARS: usize = 64_000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeToolchainStatus {
    pub language: String,
    pub label: String,
    pub compiler_or_runtime: Option<String>,
    pub static_tool: Option<String>,
    pub test_tool: Option<String>,
    pub available: bool,
    pub install_hint: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeStaticDiagnostic {
    pub file: String,
    pub line: usize,
    pub column: usize,
    pub severity: String, // "error" | "warning" | "info"
    pub code: Option<String>,
    pub tool: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeStaticCheckResult {
    pub id: String,
    pub language: String,
    pub scope: String, // "file" | "project"
    pub target: String,
    pub tool: String,
    pub command: String,
    pub passed: bool,
    pub duration_ms: f64,
    pub error_count: usize,
    pub warning_count: usize,
    pub diagnostics: Vec<IdeStaticDiagnostic>,
    pub raw_output: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeTestCaseResult {
    pub name: String,
    pub status: String, // "passed" | "failed" | "skipped"
    pub duration_ms: Option<f64>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeCodeRunResult {
    pub id: String,
    pub title: String,
    pub language: String,
    pub mode: String, // "run" | "test"
    pub target_path: Option<String>,
    pub tool: String,
    pub command: String,
    pub status: String, // "passed" | "failed" | "compile_error" | "timeout"
    pub exit_code: Option<i32>,
    pub compile_ms: Option<f64>,
    pub run_ms: f64,
    pub total_ms: f64,
    pub passed_count: usize,
    pub failed_count: usize,
    pub skipped_count: usize,
    pub cases: Vec<IdeTestCaseResult>,
    pub stdout: String,
    pub stderr: String,
    pub timestamp: i64,
}

struct ExecOutput {
    exit_code: Option<i32>,
    timed_out: bool,
    duration_ms: f64,
    stdout: String,
    stderr: String,
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn make_run_id(prefix: &str) -> String {
    format!("{prefix}-{}", now_millis())
}

fn truncate_output(raw: String) -> String {
    if raw.len() <= MAX_OUTPUT_CHARS {
        return raw;
    }
    let mut end = MAX_OUTPUT_CHARS;
    while end > 0 && !raw.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n…(输出过长已截断)", &raw[..end])
}

fn normalize_lang(raw: &str, relative_path: Option<&str>) -> String {
    let lower = raw.trim().to_lowercase();
    match lower.as_str() {
        "c++" | "cpp" | "cc" | "cxx" | "hpp" | "h" | "c" => {
            if lower == "c" || relative_path.map(|p| p.to_lowercase().ends_with(".c")).unwrap_or(false) {
                "c".to_string()
            } else {
                "cpp".to_string()
            }
        }
        "r" | "rlang" => "r".to_string(),
        "java" => "java".to_string(),
        "py" | "python" => "python".to_string(),
        "rs" | "rust" => "rust".to_string(),
        _ => {
            if let Some(p) = relative_path {
                let lp = p.to_lowercase();
                if lp.ends_with(".py") {
                    return "python".to_string();
                }
                if lp.ends_with(".rs") {
                    return "rust".to_string();
                }
                if lp.ends_with(".java") {
                    return "java".to_string();
                }
                if lp.ends_with(".r") {
                    return "r".to_string();
                }
                if lp.ends_with(".c") {
                    return "c".to_string();
                }
                if lp.ends_with(".cpp")
                    || lp.ends_with(".cc")
                    || lp.ends_with(".cxx")
                    || lp.ends_with(".hpp")
                {
                    return "cpp".to_string();
                }
            }
            lower
        }
    }
}

fn is_exec_file(path: &Path) -> bool {
    path.is_file()
}

fn find_in_path(names: &[&str]) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        for name in names {
            let direct = dir.join(name);
            if is_exec_file(&direct) {
                return Some(direct);
            }
            #[cfg(windows)]
            {
                for ext in [".exe", ".cmd", ".bat"] {
                    let with_ext = dir.join(format!("{name}{ext}"));
                    if is_exec_file(&with_ext) {
                        return Some(with_ext);
                    }
                }
            }
        }
    }
    None
}

fn find_python(root: Option<&Path>) -> Option<PathBuf> {
    if let Some(r) = root {
        let candidates = [
            r.join(".venv").join("Scripts").join("python.exe"),
            r.join("venv").join("Scripts").join("python.exe"),
            r.join(".venv").join("bin").join("python"),
            r.join("venv").join("bin").join("python"),
        ];
        for c in candidates {
            if is_exec_file(&c) {
                return Some(c);
            }
        }
    }
    find_in_path(&["python", "python3", "py"])
}

fn find_pytest(root: Option<&Path>) -> Option<PathBuf> {
    if let Some(r) = root {
        let candidates = [
            r.join(".venv").join("Scripts").join("pytest.exe"),
            r.join("venv").join("Scripts").join("pytest.exe"),
            r.join(".venv").join("bin").join("pytest"),
            r.join("venv").join("bin").join("pytest"),
        ];
        for c in candidates {
            if is_exec_file(&c) {
                return Some(c);
            }
        }
    }
    find_in_path(&["pytest"])
}

fn find_ruff(root: Option<&Path>) -> Option<PathBuf> {
    if let Some(r) = root {
        let candidates = [
            r.join(".venv").join("Scripts").join("ruff.exe"),
            r.join("venv").join("Scripts").join("ruff.exe"),
            r.join(".venv").join("bin").join("ruff"),
        ];
        for c in candidates {
            if is_exec_file(&c) {
                return Some(c);
            }
        }
    }
    find_in_path(&["ruff"])
}

fn find_cpp_compiler(is_c: bool) -> Option<PathBuf> {
    let names: &[&str] = if is_c {
        &["gcc", "clang", "g++", "clang++"]
    } else {
        &["g++", "clang++", "c++"]
    };
    if let Some(found) = find_in_path(names) {
        return Some(found);
    }
    #[cfg(windows)]
    {
        let fallback_dirs = [
            r"C:\msys64\ucrt64\bin",
            r"C:\msys64\mingw64\bin",
            r"C:\mingw64\bin",
            r"C:\Program Files\LLVM\bin",
        ];
        for dir in fallback_dirs {
            for name in names {
                let p = Path::new(dir).join(format!("{name}.exe"));
                if is_exec_file(&p) {
                    return Some(p);
                }
            }
        }
    }
    None
}

fn find_rscript() -> Option<PathBuf> {
    if let Some(found) = find_in_path(&["Rscript"]) {
        return Some(found);
    }
    #[cfg(windows)]
    {
        let r_base = Path::new(r"C:\Program Files\R");
        if let Ok(entries) = fs::read_dir(r_base) {
            let mut dirs: Vec<PathBuf> = entries
                .filter_map(|e| e.ok().map(|e| e.path()))
                .filter(|p| p.is_dir())
                .collect();
            dirs.sort();
            dirs.reverse();
            for d in dirs {
                let cand = d.join("bin").join("Rscript.exe");
                if is_exec_file(&cand) {
                    return Some(cand);
                }
                let cand64 = d.join("bin").join("x64").join("Rscript.exe");
                if is_exec_file(&cand64) {
                    return Some(cand64);
                }
            }
        }
    }
    None
}

fn find_java_bin(tool: &str) -> Option<PathBuf> {
    if let Some(java_home) = std::env::var_os("JAVA_HOME") {
        let base = PathBuf::from(java_home).join("bin");
        let direct = base.join(tool);
        if is_exec_file(&direct) {
            return Some(direct);
        }
        #[cfg(windows)]
        {
            let exe = base.join(format!("{tool}.exe"));
            if is_exec_file(&exe) {
                return Some(exe);
            }
        }
    }
    if let Some(found) = find_in_path(&[tool]) {
        return Some(found);
    }
    #[cfg(windows)]
    {
        for root in [
            r"C:\Program Files\Java",
            r"C:\Program Files\Eclipse Adoptium",
            r"C:\Program Files\Microsoft",
        ] {
            if let Ok(entries) = fs::read_dir(root) {
                let mut dirs: Vec<PathBuf> = entries
                    .filter_map(|e| e.ok().map(|e| e.path()))
                    .filter(|p| p.is_dir())
                    .collect();
                dirs.sort();
                dirs.reverse();
                for d in dirs {
                    let cand = d.join("bin").join(format!("{tool}.exe"));
                    if is_exec_file(&cand) {
                        return Some(cand);
                    }
                }
            }
        }
    }
    None
}

fn find_rust_bin(tool: &str) -> Option<PathBuf> {
    if let Some(found) = find_in_path(&[tool]) {
        return Some(found);
    }
    if let Some(home) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
        let base = PathBuf::from(home).join(".cargo").join("bin");
        #[cfg(windows)]
        let cand = base.join(format!("{tool}.exe"));
        #[cfg(not(windows))]
        let cand = base.join(tool);
        if is_exec_file(&cand) {
            return Some(cand);
        }
    }
    None
}

fn run_command_with_timeout(
    program: &Path,
    args: &[String],
    cwd: &Path,
    stdin_text: Option<&str>,
    timeout: Duration,
) -> Result<ExecOutput, String> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .current_dir(cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if stdin_text.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }

    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let started = Instant::now();
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动 `{}`：{e}", program.display()))?;

    if let Some(input) = stdin_text {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(input.as_bytes());
        }
    }

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let out_handle = thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut pipe) = stdout_pipe {
            let _ = pipe.read_to_end(&mut buf);
        }
        String::from_utf8_lossy(&buf).into_owned()
    });
    let err_handle = thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut pipe) = stderr_pipe {
            let _ = pipe.read_to_end(&mut buf);
        }
        String::from_utf8_lossy(&buf).into_owned()
    });

    let mut timed_out = false;
    let exit_code = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.code(),
            Ok(None) => {
                if started.elapsed() >= timeout {
                    timed_out = true;
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                thread::sleep(Duration::from_millis(18));
            }
            Err(_) => break None,
        }
    };

    let duration_ms = started.elapsed().as_secs_f64() * 1000.0;
    let stdout = truncate_output(out_handle.join().unwrap_or_default());
    let stderr = truncate_output(err_handle.join().unwrap_or_default());

    Ok(ExecOutput {
        exit_code,
        timed_out,
        duration_ms,
        stdout,
        stderr,
    })
}

fn find_cargo_manifest_dir(start: &Path, root: &Path) -> Option<PathBuf> {
    let mut cur = if start.is_file() {
        start.parent()?.to_path_buf()
    } else {
        start.to_path_buf()
    };
    for _ in 0..8 {
        if cur.join("Cargo.toml").is_file() {
            return Some(cur);
        }
        if cur == root {
            break;
        }
        match cur.parent() {
            Some(p) => cur = p.to_path_buf(),
            None => break,
        }
    }
    if root.join("Cargo.toml").is_file() {
        Some(root.to_path_buf())
    } else {
        None
    }
}

fn normalize_diag_file(raw_path: &str, root: &Path, fallback: &str) -> String {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return fallback.to_string();
    }
    let clean_raw = trimmed.replace('\\', "/");
    let clean_root = root
        .to_string_lossy()
        .replace('\\', "/")
        .trim_start_matches("//?/")
        .trim_end_matches('/')
        .to_string();
    let raw_no_prefix = clean_raw.trim_start_matches("//?/");
    if raw_no_prefix
        .to_lowercase()
        .starts_with(&format!("{}/", clean_root.to_lowercase()))
    {
        return raw_no_prefix[clean_root.len() + 1..].to_string();
    }
    raw_no_prefix.to_string()
}

/// Parses GNU/Clang/Rust-short/Ruff/javac/R diagnostic lines into structured IDE diagnostics.
pub(crate) fn parse_static_diagnostics(
    language: &str,
    tool: &str,
    output: &str,
    root: &Path,
    fallback_file: &str,
) -> Vec<IdeStaticDiagnostic> {
    static RE_STANDARD: OnceLock<Regex> = OnceLock::new();
    static RE_JAVAC: OnceLock<Regex> = OnceLock::new();
    static RE_RUFF: OnceLock<Regex> = OnceLock::new();

    let re_std = RE_STANDARD.get_or_init(|| {
        Regex::new(r"^(.+?):(\d+):(\d+):\s*(fatal error|error|warning|note|info|style)(?:\[([^\]]+)\])?:\s*(.+)$")
            .unwrap()
    });
    let re_javac = RE_JAVAC.get_or_init(|| {
        Regex::new(r"^(.+?\.java):(\d+):\s*(error|warning):\s*(.+)$").unwrap()
    });
    let re_ruff = RE_RUFF.get_or_init(|| {
        Regex::new(r"^(.+?):(\d+):(\d+):\s*([A-Z]+\d+)\s+(.+)$").unwrap()
    });

    let mut out = Vec::new();
    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if language == "python" {
            if let Some(cap) = re_ruff.captures(trimmed) {
                let code = cap[4].to_string();
                let severity = if code.starts_with('E') || code.starts_with('F') {
                    "error"
                } else {
                    "warning"
                };
                out.push(IdeStaticDiagnostic {
                    file: normalize_diag_file(&cap[1], root, fallback_file),
                    line: cap[2].parse().unwrap_or(1),
                    column: cap[3].parse().unwrap_or(1),
                    severity: severity.to_string(),
                    code: Some(code),
                    tool: tool.to_string(),
                    message: cap[5].trim().to_string(),
                });
                continue;
            }
        }
        if let Some(cap) = re_std.captures(trimmed) {
            let sev_raw = cap[4].to_lowercase();
            let severity = if sev_raw.contains("error") {
                "error"
            } else if sev_raw.contains("warn") || sev_raw == "style" {
                "warning"
            } else {
                "info"
            };
            out.push(IdeStaticDiagnostic {
                file: normalize_diag_file(&cap[1], root, fallback_file),
                line: cap[2].parse().unwrap_or(1),
                column: cap[3].parse().unwrap_or(1),
                severity: severity.to_string(),
                code: cap.get(5).map(|m| m.as_str().to_string()),
                tool: tool.to_string(),
                message: cap[6].trim().to_string(),
            });
            continue;
        }
        if language == "java" {
            if let Some(cap) = re_javac.captures(trimmed) {
                let severity = if cap[3].eq_ignore_ascii_case("error") {
                    "error"
                } else {
                    "warning"
                };
                out.push(IdeStaticDiagnostic {
                    file: normalize_diag_file(&cap[1], root, fallback_file),
                    line: cap[2].parse().unwrap_or(1),
                    column: 1,
                    severity: severity.to_string(),
                    code: None,
                    tool: tool.to_string(),
                    message: cap[4].trim().to_string(),
                });
            }
        }
    }

    if out.len() > 200 {
        out.truncate(200);
    }
    out
}

/// Parses test case lines from pytest, unittest, cargo test / rustc --test, GTest, testthat, ctest.
pub(crate) fn parse_dynamic_test_cases(language: &str, output: &str) -> Vec<IdeTestCaseResult> {
    static RE_PYTEST: OnceLock<Regex> = OnceLock::new();
    static RE_CARGO: OnceLock<Regex> = OnceLock::new();
    static RE_GTEST: OnceLock<Regex> = OnceLock::new();
    static RE_TESTTHAT: OnceLock<Regex> = OnceLock::new();
    static RE_UNITTEST: OnceLock<Regex> = OnceLock::new();

    let re_pytest = RE_PYTEST.get_or_init(|| {
        Regex::new(r"^([^\s]+::[^\s]+)\s+(PASSED|FAILED|SKIPPED|ERROR)\b").unwrap()
    });
    let re_cargo = RE_CARGO.get_or_init(|| {
        Regex::new(r"^test\s+([^\s]+)\s+\.\.\.\s+(ok|FAILED|ignored)\b").unwrap()
    });
    let re_gtest = RE_GTEST.get_or_init(|| {
        Regex::new(r"^\[\s+(OK|FAILED)\s+\]\s+([^\s]+)(?:\s+\((\d+)\s*ms\))?").unwrap()
    });
    let re_testthat = RE_TESTTHAT.get_or_init(|| {
        Regex::new(r"^SEAMIND_R_TEST\|(passed|failed|skipped)\|([^|]+)\|(.*)$").unwrap()
    });
    let re_unittest = RE_UNITTEST.get_or_init(|| {
        Regex::new(r"^([^\s]+\s+\([^)]+\))\s+\.\.\.\s+(ok|FAIL|ERROR|skipped)\b").unwrap()
    });

    let mut cases = Vec::new();
    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if language == "rust" {
            if let Some(cap) = re_cargo.captures(trimmed) {
                let status = match &cap[2] {
                    "ok" => "passed",
                    "ignored" => "skipped",
                    _ => "failed",
                };
                cases.push(IdeTestCaseResult {
                    name: cap[1].to_string(),
                    status: status.to_string(),
                    duration_ms: None,
                    message: None,
                });
                continue;
            }
        }
        if language == "python" {
            if let Some(cap) = re_pytest.captures(trimmed) {
                let status = match &cap[2] {
                    "PASSED" => "passed",
                    "SKIPPED" => "skipped",
                    _ => "failed",
                };
                cases.push(IdeTestCaseResult {
                    name: cap[1].to_string(),
                    status: status.to_string(),
                    duration_ms: None,
                    message: None,
                });
                continue;
            }
            if let Some(cap) = re_unittest.captures(trimmed) {
                let status = match &cap[2] {
                    "ok" => "passed",
                    "skipped" => "skipped",
                    _ => "failed",
                };
                cases.push(IdeTestCaseResult {
                    name: cap[1].to_string(),
                    status: status.to_string(),
                    duration_ms: None,
                    message: None,
                });
                continue;
            }
        }
        if language == "cpp" || language == "c" {
            if let Some(cap) = re_gtest.captures(trimmed) {
                let status = if &cap[1] == "OK" { "passed" } else { "failed" };
                let dur = cap.get(3).and_then(|m| m.as_str().parse::<f64>().ok());
                cases.push(IdeTestCaseResult {
                    name: cap[2].to_string(),
                    status: status.to_string(),
                    duration_ms: dur,
                    message: None,
                });
                continue;
            }
        }
        if language == "r" {
            if let Some(cap) = re_testthat.captures(trimmed) {
                let msg = cap[3].trim();
                cases.push(IdeTestCaseResult {
                    name: cap[2].trim().to_string(),
                    status: cap[1].to_string(),
                    duration_ms: None,
                    message: if msg.is_empty() {
                        None
                    } else {
                        Some(msg.to_string())
                    },
                });
            }
        }
    }
    cases
}

fn extract_java_main_class(file_path: &Path) -> String {
    let stem = file_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Main")
        .to_string();
    let content = fs::read_to_string(file_path).unwrap_or_default();
    let pkg = Regex::new(r"(?m)^\s*package\s+([a-zA-Z0-9_.]+)\s*;")
        .ok()
        .and_then(|re| re.captures(&content))
        .map(|c| c[1].to_string());
    let cls = Regex::new(r"\bpublic\s+class\s+([A-Za-z_][A-Za-z0-9_]*)")
        .ok()
        .and_then(|re| re.captures(&content))
        .map(|c| c[1].to_string())
        .unwrap_or(stem);
    match pkg {
        Some(p) if !p.is_empty() => format!("{p}.{cls}"),
        _ => cls,
    }
}

fn temp_work_dir(tag: &str) -> Result<PathBuf, String> {
    let dir = std::env::temp_dir()
        .join("seamind-ide-test")
        .join(format!("{tag}-{}", now_millis()));
    fs::create_dir_all(&dir).map_err(|e| format!("创建临时编译目录失败：{e}"))?;
    Ok(dir)
}

#[tauri::command]
pub async fn ide_test_detect_toolchains(
    root: Option<String>,
) -> Result<Vec<IdeToolchainStatus>, String> {
    run_blocking(move || {
        let root_path = root.as_deref().and_then(|r| canonical_root(r).ok());
        let cpp = find_cpp_compiler(false);
        let clang_tidy = find_in_path(&["clang-tidy"]);
        let ctest = find_in_path(&["ctest"]);

        let rscript = find_rscript();

        let javac = find_java_bin("javac");
        let java = find_java_bin("java");
        let mvn = find_in_path(&["mvn"]);

        let python = find_python(root_path.as_deref());
        let ruff = find_ruff(root_path.as_deref());
        let pytest = find_pytest(root_path.as_deref());

        let cargo = find_rust_bin("cargo");
        let rustc = find_rust_bin("rustc");
        let clippy = find_rust_bin("cargo-clippy");

        Ok(vec![
            IdeToolchainStatus {
                language: "cpp".to_string(),
                label: "C / C++".to_string(),
                compiler_or_runtime: cpp.as_ref().map(|p| p.to_string_lossy().into_owned()),
                static_tool: clang_tidy
                    .as_ref()
                    .or(cpp.as_ref())
                    .map(|p| p.file_name().unwrap_or_default().to_string_lossy().into_owned()),
                test_tool: ctest
                    .as_ref()
                    .or(cpp.as_ref())
                    .map(|p| p.file_name().unwrap_or_default().to_string_lossy().into_owned()),
                available: cpp.is_some(),
                install_hint: "winget install LLVM.LLVM 或安装 MSYS2 MinGW-w64 (g++)".to_string(),
            },
            IdeToolchainStatus {
                language: "r".to_string(),
                label: "R 语言".to_string(),
                compiler_or_runtime: rscript.as_ref().map(|p| p.to_string_lossy().into_owned()),
                static_tool: rscript.as_ref().map(|_| "Rscript parse / lintr".to_string()),
                test_tool: rscript.as_ref().map(|_| "Rscript / testthat".to_string()),
                available: rscript.is_some(),
                install_hint: "winget install RProject.R".to_string(),
            },
            IdeToolchainStatus {
                language: "java".to_string(),
                label: "Java".to_string(),
                compiler_or_runtime: java
                    .as_ref()
                    .or(javac.as_ref())
                    .map(|p| p.to_string_lossy().into_owned()),
                static_tool: javac.as_ref().map(|_| "javac -Xlint:all".to_string()),
                test_tool: mvn
                    .as_ref()
                    .map(|_| "mvn test".to_string())
                    .or_else(|| java.as_ref().map(|_| "java -ea".to_string())),
                available: javac.is_some() && java.is_some(),
                install_hint: "winget install EclipseAdoptium.Temurin.21.JDK".to_string(),
            },
            IdeToolchainStatus {
                language: "python".to_string(),
                label: "Python".to_string(),
                compiler_or_runtime: python.as_ref().map(|p| p.to_string_lossy().into_owned()),
                static_tool: ruff
                    .as_ref()
                    .map(|_| "ruff".to_string())
                    .or_else(|| python.as_ref().map(|_| "py_compile".to_string())),
                test_tool: pytest
                    .as_ref()
                    .map(|_| "pytest".to_string())
                    .or_else(|| python.as_ref().map(|_| "unittest".to_string())),
                available: python.is_some(),
                install_hint: "winget install Python.Python.3.12 && pip install ruff pytest".to_string(),
            },
            IdeToolchainStatus {
                language: "rust".to_string(),
                label: "Rust".to_string(),
                compiler_or_runtime: cargo
                    .as_ref()
                    .or(rustc.as_ref())
                    .map(|p| p.to_string_lossy().into_owned()),
                static_tool: clippy
                    .as_ref()
                    .map(|_| "cargo clippy".to_string())
                    .or_else(|| cargo.as_ref().map(|_| "cargo check".to_string()))
                    .or_else(|| rustc.as_ref().map(|_| "rustc".to_string())),
                test_tool: cargo
                    .as_ref()
                    .map(|_| "cargo test".to_string())
                    .or_else(|| rustc.as_ref().map(|_| "rustc --test".to_string())),
                available: cargo.is_some() || rustc.is_some(),
                install_hint: "winget install Rustlang.Rustup".to_string(),
            },
        ])
    })
    .await
}

#[tauri::command]
pub async fn ide_run_static_check(
    root: String,
    relative_path: Option<String>,
    language: String,
    scope: String,
) -> Result<IdeStaticCheckResult, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let rel_clean = relative_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let lang = normalize_lang(&language, rel_clean);
        let file_path = match rel_clean {
            Some(rel) => Some(safe_relative_join(&root_path, rel)?),
            None => None,
        };
        let target_label = if scope == "project" {
            root_path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("project")
                .to_string()
        } else {
            rel_clean.unwrap_or("当前工程").to_string()
        };

        let (tool, cmd_display, exec) = match lang.as_str() {
            "python" => {
                if let Some(ruff) = find_ruff(Some(&root_path)) {
                    let target_arg = if scope == "project" || file_path.is_none() {
                        ".".to_string()
                    } else {
                        file_path.as_ref().unwrap().to_string_lossy().into_owned()
                    };
                    let args = vec![
                        "check".to_string(),
                        "--output-format=concise".to_string(),
                        target_arg.clone(),
                    ];
                    let display = format!("ruff check --output-format=concise {target_arg}");
                    let out = run_command_with_timeout(
                        &ruff,
                        &args,
                        &root_path,
                        None,
                        Duration::from_secs(45),
                    )?;
                    ("ruff".to_string(), display, out)
                } else if let Some(py) = find_python(Some(&root_path)) {
                    let target = file_path
                        .as_ref()
                        .ok_or_else(|| "请先打开一个 Python 文件进行语法检查。".to_string())?;
                    let t_str = target.to_string_lossy().into_owned();
                    let args = vec![
                        "-m".to_string(),
                        "py_compile".to_string(),
                        t_str.clone(),
                    ];
                    let display = format!("python -m py_compile {t_str}");
                    let out = run_command_with_timeout(
                        &py,
                        &args,
                        &root_path,
                        None,
                        Duration::from_secs(30),
                    )?;
                    ("py_compile".to_string(), display, out)
                } else {
                    return Err("未检测到 ruff 或 Python 解释器。".to_string());
                }
            }
            "cpp" | "c" => {
                let is_c = lang == "c";
                let compiler = find_cpp_compiler(is_c).ok_or_else(|| {
                    "未检测到 g++ / clang++ / gcc 编译器，请先安装 MinGW-w64 或 LLVM。".to_string()
                })?;
                let target = file_path
                    .as_ref()
                    .ok_or_else(|| "请先打开一个 C / C++ 源文件进行静态检查。".to_string())?;
                let mut args = vec![
                    "-fsyntax-only".to_string(),
                    "-Wall".to_string(),
                    "-Wextra".to_string(),
                ];
                if !is_c {
                    args.push("-std=c++17".to_string());
                }
                args.push(target.to_string_lossy().into_owned());
                let tool_name = compiler
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned();
                let display = format!("{tool_name} {}", args.join(" "));
                let out = run_command_with_timeout(
                    &compiler,
                    &args,
                    &root_path,
                    None,
                    Duration::from_secs(45),
                )?;
                (tool_name, display, out)
            }
            "java" => {
                let javac = find_java_bin("javac")
                    .ok_or_else(|| "未检测到 javac（JDK），请先安装 JDK 或配置 JAVA_HOME。".to_string())?;
                let target = file_path
                    .as_ref()
                    .ok_or_else(|| "请先打开一个 Java 源文件进行静态检查。".to_string())?;
                let tmp = temp_work_dir("javac-lint")?;
                let args = vec![
                    "-Xlint:all".to_string(),
                    "-encoding".to_string(),
                    "UTF-8".to_string(),
                    "-d".to_string(),
                    tmp.to_string_lossy().into_owned(),
                    target.to_string_lossy().into_owned(),
                ];
                let display = format!("javac -Xlint:all {}", rel_clean.unwrap_or("*.java"));
                let out = run_command_with_timeout(
                    &javac,
                    &args,
                    &root_path,
                    None,
                    Duration::from_secs(45),
                )?;
                let _ = fs::remove_dir_all(&tmp);
                ("javac -Xlint".to_string(), display, out)
            }
            "r" => {
                let rscript = find_rscript()
                    .ok_or_else(|| "未检测到 Rscript，请先安装 R 语言运行环境。".to_string())?;
                let target = file_path
                    .as_ref()
                    .ok_or_else(|| "请先打开一个 R 脚本进行静态检查。".to_string())?;
                let escaped = target.to_string_lossy().replace('\\', "/").replace('\'', "\\'");
                let expr = format!(
                    "f <- '{escaped}'; tryCatch({{ parse(file=f); if (requireNamespace('lintr', quietly=TRUE)) {{ ls <- lintr::lint(f); for (l in ls) cat(sprintf('%s:%d:%d: warning[%s]: %s\\n', f, l$line_number, l$column_number, l$linter, l$message)); if (length(ls) > 0) quit(status=1) }} else {{ cat('R 语法解析通过（安装 lintr 包可启用风格与静态规则检查）\\n') }} }}, error=function(e) {{ cat(sprintf('%s:1:1: error: %s\\n', f, conditionMessage(e))); quit(status=1) }})"
                );
                let args = vec!["--vanilla".to_string(), "-e".to_string(), expr];
                let display = format!("Rscript parse + lintr ({})", rel_clean.unwrap_or("script.R"));
                let out = run_command_with_timeout(
                    &rscript,
                    &args,
                    &root_path,
                    None,
                    Duration::from_secs(45),
                )?;
                ("Rscript / lintr".to_string(), display, out)
            }
            "rust" => {
                let cargo_dir = file_path
                    .as_deref()
                    .and_then(|p| find_cargo_manifest_dir(p, &root_path))
                    .or_else(|| find_cargo_manifest_dir(&root_path, &root_path));
                if let (Some(cargo), Some(cdir)) = (find_rust_bin("cargo"), cargo_dir) {
                    let has_clippy = find_rust_bin("cargo-clippy").is_some();
                    let sub = if has_clippy { "clippy" } else { "check" };
                    let args = vec![sub.to_string(), "--message-format=short".to_string()];
                    let display = format!("cargo {sub} --message-format=short");
                    let out = run_command_with_timeout(
                        &cargo,
                        &args,
                        &cdir,
                        None,
                        Duration::from_secs(90),
                    )?;
                    (format!("cargo {sub}"), display, out)
                } else if let Some(rustc) = find_rust_bin("rustc") {
                    let target = file_path
                        .as_ref()
                        .ok_or_else(|| "请先打开一个 .rs 文件或 Cargo 工程。".to_string())?;
                    let tmp = temp_work_dir("rustc-check")?;
                    let args = vec![
                        "--emit=metadata".to_string(),
                        "--error-format=short".to_string(),
                        "--out-dir".to_string(),
                        tmp.to_string_lossy().into_owned(),
                        target.to_string_lossy().into_owned(),
                    ];
                    let display = format!("rustc --emit=metadata {}", rel_clean.unwrap_or("main.rs"));
                    let out = run_command_with_timeout(
                        &rustc,
                        &args,
                        &root_path,
                        None,
                        Duration::from_secs(45),
                    )?;
                    let _ = fs::remove_dir_all(&tmp);
                    ("rustc".to_string(), display, out)
                } else {
                    return Err("未检测到 cargo / rustc 工具链。".to_string());
                }
            }
            _ => {
                return Err(format!(
                    "当前静态测试优先适配 C++ / R / Java / Python / Rust（暂不支持：{lang}）。"
                ));
            }
        };

        let combined = [exec.stdout.as_str(), exec.stderr.as_str()]
            .iter()
            .filter(|s| !s.trim().is_empty())
            .copied()
            .collect::<Vec<_>>()
            .join("\n");
        let diagnostics = parse_static_diagnostics(
            &lang,
            &tool,
            &combined,
            &root_path,
            rel_clean.unwrap_or(&target_label),
        );
        let error_count = diagnostics.iter().filter(|d| d.severity == "error").count();
        let warning_count = diagnostics.iter().filter(|d| d.severity == "warning").count();
        let passed = !exec.timed_out && exec.exit_code == Some(0) && error_count == 0;

        Ok(IdeStaticCheckResult {
            id: make_run_id("static"),
            language: lang,
            scope,
            target: target_label,
            tool,
            command: cmd_display,
            passed,
            duration_ms: exec.duration_ms,
            error_count,
            warning_count,
            diagnostics,
            raw_output: combined,
            timestamp: now_millis(),
        })
    })
    .await
}

#[tauri::command]
pub async fn ide_run_code_or_test(
    root: String,
    relative_path: Option<String>,
    language: String,
    mode: String,
    args: Vec<String>,
    stdin_text: Option<String>,
) -> Result<IdeCodeRunResult, String> {
    run_blocking(move || {
        let root_path = canonical_root(&root)?;
        let rel_clean = relative_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let lang = normalize_lang(&language, rel_clean.as_deref());
        let file_path = match rel_clean.as_deref() {
            Some(rel) => Some(safe_relative_join(&root_path, rel)?),
            None => None,
        };
        let is_test = mode == "test";
        let title = rel_clean
            .as_deref()
            .and_then(|p| Path::new(p).file_name().and_then(|n| n.to_str()))
            .map(str::to_string)
            .unwrap_or_else(|| {
                root_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("工程")
                    .to_string()
            });

        let mut compile_ms: Option<f64> = None;
        let run_ms: f64;
        let total_ms: f64;
        let exit_code: Option<i32>;
        let timed_out: bool;
        let mut compile_failed = false;
        let stdout: String;
        let stderr: String;
        let tool: String;
        let command: String;

        match lang.as_str() {
            "python" => {
                if is_test {
                    if let Some(pytest) = find_pytest(Some(&root_path)) {
                        let mut cmd_args = vec!["-v".to_string(), "--tb=short".to_string()];
                        if let Some(ref fp) = file_path {
                            cmd_args.push(fp.to_string_lossy().into_owned());
                        }
                        cmd_args.extend(args.clone());
                        tool = "pytest".to_string();
                        command = format!("pytest {}", cmd_args.join(" "));
                        let out = run_command_with_timeout(
                            &pytest,
                            &cmd_args,
                            &root_path,
                            stdin_text.as_deref(),
                            Duration::from_secs(60),
                        )?;
                        run_ms = out.duration_ms;
                        total_ms = out.duration_ms;
                        exit_code = out.exit_code;
                        timed_out = out.timed_out;
                        stdout = out.stdout;
                        stderr = out.stderr;
                    } else if let Some(py) = find_python(Some(&root_path)) {
                        let mut cmd_args = vec!["-m".to_string(), "unittest".to_string(), "-v".to_string()];
                        if let Some(ref fp) = file_path {
                            cmd_args.push(fp.to_string_lossy().into_owned());
                        } else {
                            cmd_args.push("discover".to_string());
                        }
                        tool = "unittest".to_string();
                        command = format!("python {}", cmd_args.join(" "));
                        let out = run_command_with_timeout(
                            &py,
                            &cmd_args,
                            &root_path,
                            stdin_text.as_deref(),
                            Duration::from_secs(60),
                        )?;
                        run_ms = out.duration_ms;
                        total_ms = out.duration_ms;
                        exit_code = out.exit_code;
                        timed_out = out.timed_out;
                        stdout = out.stdout;
                        stderr = out.stderr;
                    } else {
                        return Err("未检测到 pytest 或 Python 解释器。".to_string());
                    }
                } else {
                    let py = find_python(Some(&root_path))
                        .ok_or_else(|| "未检测到 Python 解释器。".to_string())?;
                    let target = file_path
                        .as_ref()
                        .ok_or_else(|| "请先打开一个 Python 文件。".to_string())?;
                    let mut cmd_args = vec!["-u".to_string(), target.to_string_lossy().into_owned()];
                    cmd_args.extend(args.clone());
                    tool = "python".to_string();
                    command = format!("python {}", cmd_args.join(" "));
                    let out = run_command_with_timeout(
                        &py,
                        &cmd_args,
                        &root_path,
                        stdin_text.as_deref(),
                        Duration::from_secs(45),
                    )?;
                    run_ms = out.duration_ms;
                    total_ms = out.duration_ms;
                    exit_code = out.exit_code;
                    timed_out = out.timed_out;
                    stdout = out.stdout;
                    stderr = out.stderr;
                }
            }
            "cpp" | "c" => {
                let is_c = lang == "c";
                if is_test && root_path.join("build").join("CTestTestfile.cmake").is_file() {
                    if let Some(ctest) = find_in_path(&["ctest"]) {
                        let cmd_args = vec![
                            "--test-dir".to_string(),
                            "build".to_string(),
                            "--output-on-failure".to_string(),
                        ];
                        tool = "ctest".to_string();
                        command = "ctest --test-dir build --output-on-failure".to_string();
                        let out = run_command_with_timeout(
                            &ctest,
                            &cmd_args,
                            &root_path,
                            None,
                            Duration::from_secs(60),
                        )?;
                        run_ms = out.duration_ms;
                        total_ms = out.duration_ms;
                        exit_code = out.exit_code;
                        timed_out = out.timed_out;
                        stdout = out.stdout;
                        stderr = out.stderr;
                    } else {
                        return Err("检测到 CTest 配置但未找到 ctest 可执行文件。".to_string());
                    }
                } else {
                    let compiler = find_cpp_compiler(is_c).ok_or_else(|| {
                        "未检测到 g++ / clang++ / gcc 编译器。".to_string()
                    })?;
                    let target = file_path
                        .as_ref()
                        .ok_or_else(|| "请先打开一个 C / C++ 文件。".to_string())?;
                    let tmp = temp_work_dir("cpp-run")?;
                    #[cfg(windows)]
                    let bin_path = tmp.join("program.exe");
                    #[cfg(not(windows))]
                    let bin_path = tmp.join("program");

                    let mut comp_args = Vec::new();
                    if !is_c {
                        comp_args.push("-std=c++17".to_string());
                    }
                    comp_args.push("-O2".to_string());
                    comp_args.push("-Wall".to_string());
                    comp_args.push(target.to_string_lossy().into_owned());
                    comp_args.push("-o".to_string());
                    comp_args.push(bin_path.to_string_lossy().into_owned());

                    let compiler_name = compiler
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned();
                    tool = compiler_name.clone();
                    command = format!(
                        "{compiler_name} {} && ./program",
                        rel_clean.as_deref().unwrap_or("main.cpp")
                    );

                    let comp_out = run_command_with_timeout(
                        &compiler,
                        &comp_args,
                        &root_path,
                        None,
                        Duration::from_secs(45),
                    )?;
                    compile_ms = Some(comp_out.duration_ms);

                    if comp_out.timed_out || comp_out.exit_code != Some(0) {
                        compile_failed = true;
                        run_ms = 0.0;
                        total_ms = comp_out.duration_ms;
                        exit_code = comp_out.exit_code;
                        timed_out = comp_out.timed_out;
                        stdout = comp_out.stdout;
                        stderr = comp_out.stderr;
                    } else {
                        let exec_out = run_command_with_timeout(
                            &bin_path,
                            &args,
                            &root_path,
                            stdin_text.as_deref(),
                            Duration::from_secs(35),
                        )?;
                        run_ms = exec_out.duration_ms;
                        total_ms = comp_out.duration_ms + exec_out.duration_ms;
                        exit_code = exec_out.exit_code;
                        timed_out = exec_out.timed_out;
                        stdout = exec_out.stdout;
                        stderr = if comp_out.stderr.trim().is_empty() {
                            exec_out.stderr
                        } else if exec_out.stderr.trim().is_empty() {
                            comp_out.stderr
                        } else {
                            format!("{}\n{}", comp_out.stderr, exec_out.stderr)
                        };
                    }
                    let _ = fs::remove_dir_all(&tmp);
                }
            }
            "java" => {
                if is_test && root_path.join("pom.xml").is_file() {
                    if let Some(mvn) = find_in_path(&["mvn"]) {
                        let cmd_args = vec!["test".to_string()];
                        tool = "mvn test".to_string();
                        command = "mvn test".to_string();
                        let out = run_command_with_timeout(
                            &mvn,
                            &cmd_args,
                            &root_path,
                            None,
                            Duration::from_secs(90),
                        )?;
                        run_ms = out.duration_ms;
                        total_ms = out.duration_ms;
                        exit_code = out.exit_code;
                        timed_out = out.timed_out;
                        stdout = out.stdout;
                        stderr = out.stderr;
                    } else {
                        return Err("检测到 pom.xml，但未找到 Maven (`mvn`)。".to_string());
                    }
                } else {
                    let javac = find_java_bin("javac")
                        .ok_or_else(|| "未检测到 javac，请安装 JDK。".to_string())?;
                    let java = find_java_bin("java")
                        .ok_or_else(|| "未检测到 java 运行时，请安装 JDK。".to_string())?;
                    let target = file_path
                        .as_ref()
                        .ok_or_else(|| "请先打开一个 Java 源文件。".to_string())?;
                    let tmp = temp_work_dir("java-run")?;
                    let main_class = extract_java_main_class(target);

                    let comp_args = vec![
                        "-encoding".to_string(),
                        "UTF-8".to_string(),
                        "-d".to_string(),
                        tmp.to_string_lossy().into_owned(),
                        target.to_string_lossy().into_owned(),
                    ];
                    tool = if is_test {
                        "javac + java -ea".to_string()
                    } else {
                        "javac + java".to_string()
                    };
                    command = format!(
                        "javac {} && java -ea {main_class}",
                        rel_clean.as_deref().unwrap_or("Main.java")
                    );

                    let comp_out = run_command_with_timeout(
                        &javac,
                        &comp_args,
                        &root_path,
                        None,
                        Duration::from_secs(45),
                    )?;
                    compile_ms = Some(comp_out.duration_ms);

                    if comp_out.timed_out || comp_out.exit_code != Some(0) {
                        compile_failed = true;
                        run_ms = 0.0;
                        total_ms = comp_out.duration_ms;
                        exit_code = comp_out.exit_code;
                        timed_out = comp_out.timed_out;
                        stdout = comp_out.stdout;
                        stderr = comp_out.stderr;
                    } else {
                        let mut run_args = vec![
                            "-ea".to_string(),
                            "-cp".to_string(),
                            tmp.to_string_lossy().into_owned(),
                            main_class,
                        ];
                        run_args.extend(args.clone());
                        let exec_out = run_command_with_timeout(
                            &java,
                            &run_args,
                            &root_path,
                            stdin_text.as_deref(),
                            Duration::from_secs(35),
                        )?;
                        run_ms = exec_out.duration_ms;
                        total_ms = comp_out.duration_ms + exec_out.duration_ms;
                        exit_code = exec_out.exit_code;
                        timed_out = exec_out.timed_out;
                        stdout = exec_out.stdout;
                        stderr = exec_out.stderr;
                    }
                    let _ = fs::remove_dir_all(&tmp);
                }
            }
            "r" => {
                let rscript = find_rscript()
                    .ok_or_else(|| "未检测到 Rscript，请先安装 R 环境。".to_string())?;
                if is_test {
                    let target_escaped = file_path
                        .as_ref()
                        .map(|p| p.to_string_lossy().replace('\\', "/").replace('\'', "\\'"))
                        .unwrap_or_default();
                    let expr = format!(
                        "f <- '{target_escaped}'; if (requireNamespace('testthat', quietly=TRUE) && (nzchar(f) && grepl('test', basename(f), ignore.case=TRUE) || dir.exists('tests/testthat'))) {{ res <- if (nzchar(f) && grepl('test', basename(f), ignore.case=TRUE)) testthat::test_file(f, reporter='silent') else testthat::test_local(reporter='silent'); df <- as.data.frame(res); fail_total <- 0L; for (i in seq_len(nrow(df))) {{ st <- if (df$failed[i] > 0 || df$error[i]) 'failed' else if (df$skipped[i] > 0) 'skipped' else 'passed'; if (st == 'failed') fail_total <- fail_total + 1L; cat(sprintf('SEAMIND_R_TEST|%s|%s|passed:%d failed:%d\\n', st, df$test[i], df$passed[i], df$failed[i])) }}; if (fail_total > 0L) quit(status=1) }} else if (nzchar(f)) {{ source(f, echo=FALSE) }} else {{ stop('未找到 tests/testthat 目录或选中的 R 文件') }}"
                    );
                    let cmd_args = vec!["--vanilla".to_string(), "-e".to_string(), expr];
                    tool = "Rscript / testthat".to_string();
                    command = format!("Rscript testthat ({})", rel_clean.as_deref().unwrap_or("tests"));
                    let out = run_command_with_timeout(
                        &rscript,
                        &cmd_args,
                        &root_path,
                        stdin_text.as_deref(),
                        Duration::from_secs(60),
                    )?;
                    run_ms = out.duration_ms;
                    total_ms = out.duration_ms;
                    exit_code = out.exit_code;
                    timed_out = out.timed_out;
                    stdout = out.stdout;
                    stderr = out.stderr;
                } else {
                    let target = file_path
                        .as_ref()
                        .ok_or_else(|| "请先打开一个 R 脚本文件。".to_string())?;
                    let mut cmd_args = vec![
                        "--vanilla".to_string(),
                        target.to_string_lossy().into_owned(),
                    ];
                    cmd_args.extend(args.clone());
                    tool = "Rscript".to_string();
                    command = format!("Rscript --vanilla {}", rel_clean.as_deref().unwrap_or("script.R"));
                    let out = run_command_with_timeout(
                        &rscript,
                        &cmd_args,
                        &root_path,
                        stdin_text.as_deref(),
                        Duration::from_secs(45),
                    )?;
                    run_ms = out.duration_ms;
                    total_ms = out.duration_ms;
                    exit_code = out.exit_code;
                    timed_out = out.timed_out;
                    stdout = out.stdout;
                    stderr = out.stderr;
                }
            }
            "rust" => {
                let cargo_dir = file_path
                    .as_deref()
                    .and_then(|p| find_cargo_manifest_dir(p, &root_path))
                    .or_else(|| find_cargo_manifest_dir(&root_path, &root_path));
                if let (Some(cargo), Some(cdir)) = (find_rust_bin("cargo"), cargo_dir) {
                    if is_test {
                        let mut cmd_args = vec!["test".to_string()];
                        if !args.is_empty() {
                            cmd_args.extend(args.clone());
                        } else {
                            cmd_args.push("--".to_string());
                            cmd_args.push("--nocapture".to_string());
                        }
                        tool = "cargo test".to_string();
                        command = format!("cargo {}", cmd_args.join(" "));
                        let out = run_command_with_timeout(
                            &cargo,
                            &cmd_args,
                            &cdir,
                            None,
                            Duration::from_secs(90),
                        )?;
                        run_ms = out.duration_ms;
                        total_ms = out.duration_ms;
                        exit_code = out.exit_code;
                        timed_out = out.timed_out;
                        stdout = out.stdout;
                        stderr = out.stderr;
                    } else {
                        let mut cmd_args = vec!["run".to_string()];
                        if !args.is_empty() {
                            cmd_args.push("--".to_string());
                            cmd_args.extend(args.clone());
                        }
                        tool = "cargo run".to_string();
                        command = format!("cargo {}", cmd_args.join(" "));
                        let out = run_command_with_timeout(
                            &cargo,
                            &cmd_args,
                            &cdir,
                            stdin_text.as_deref(),
                            Duration::from_secs(90),
                        )?;
                        run_ms = out.duration_ms;
                        total_ms = out.duration_ms;
                        exit_code = out.exit_code;
                        timed_out = out.timed_out;
                        stdout = out.stdout;
                        stderr = out.stderr;
                    }
                } else if let Some(rustc) = find_rust_bin("rustc") {
                    let target = file_path
                        .as_ref()
                        .ok_or_else(|| "请先打开一个 .rs 文件或 Cargo 工程。".to_string())?;
                    let tmp = temp_work_dir("rust-run")?;
                    #[cfg(windows)]
                    let bin_path = tmp.join("main.exe");
                    #[cfg(not(windows))]
                    let bin_path = tmp.join("main");
                    let src_text = fs::read_to_string(target).unwrap_or_default();
                    let use_test_flag = is_test || src_text.contains("#[test]");

                    let mut comp_args = Vec::new();
                    if use_test_flag {
                        comp_args.push("--test".to_string());
                    }
                    comp_args.push(target.to_string_lossy().into_owned());
                    comp_args.push("-o".to_string());
                    comp_args.push(bin_path.to_string_lossy().into_owned());

                    tool = if use_test_flag {
                        "rustc --test".to_string()
                    } else {
                        "rustc".to_string()
                    };
                    command = format!(
                        "{tool} {} && ./main",
                        rel_clean.as_deref().unwrap_or("main.rs")
                    );

                    let comp_out = run_command_with_timeout(
                        &rustc,
                        &comp_args,
                        &root_path,
                        None,
                        Duration::from_secs(60),
                    )?;
                    compile_ms = Some(comp_out.duration_ms);

                    if comp_out.timed_out || comp_out.exit_code != Some(0) {
                        compile_failed = true;
                        run_ms = 0.0;
                        total_ms = comp_out.duration_ms;
                        exit_code = comp_out.exit_code;
                        timed_out = comp_out.timed_out;
                        stdout = comp_out.stdout;
                        stderr = comp_out.stderr;
                    } else {
                        let run_args = if use_test_flag && args.is_empty() {
                            vec!["--nocapture".to_string()]
                        } else {
                            args.clone()
                        };
                        let exec_out = run_command_with_timeout(
                            &bin_path,
                            &run_args,
                            &root_path,
                            stdin_text.as_deref(),
                            Duration::from_secs(45),
                        )?;
                        run_ms = exec_out.duration_ms;
                        total_ms = comp_out.duration_ms + exec_out.duration_ms;
                        exit_code = exec_out.exit_code;
                        timed_out = exec_out.timed_out;
                        stdout = exec_out.stdout;
                        stderr = exec_out.stderr;
                    }
                    let _ = fs::remove_dir_all(&tmp);
                } else {
                    return Err("未检测到 cargo / rustc 工具链。".to_string());
                }
            }
            _ => {
                return Err(format!(
                    "当前运行与动态测试优先适配 C++ / R / Java / Python / Rust（暂不支持：{lang}）。"
                ));
            }
        }

        let combined = format!("{stdout}\n{stderr}");
        let cases = parse_dynamic_test_cases(&lang, &combined);
        let passed_count = cases.iter().filter(|c| c.status == "passed").count();
        let failed_count = cases.iter().filter(|c| c.status == "failed").count();
        let skipped_count = cases.iter().filter(|c| c.status == "skipped").count();

        let status = if timed_out {
            "timeout"
        } else if compile_failed {
            "compile_error"
        } else if exit_code == Some(0) && failed_count == 0 {
            "passed"
        } else {
            "failed"
        };

        Ok(IdeCodeRunResult {
            id: make_run_id(if is_test { "test" } else { "run" }),
            title,
            language: lang,
            mode,
            target_path: rel_clean,
            tool,
            command,
            status: status.to_string(),
            exit_code,
            compile_ms,
            run_ms,
            total_ms,
            passed_count,
            failed_count,
            skipped_count,
            cases,
            stdout,
            stderr,
            timestamp: now_millis(),
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_static_diagnostics_across_five_languages() {
        let root = PathBuf::from(r"C:\proj");

        let cpp_out = "main.cpp:12:5: warning: unused variable 'x' [-Wunused-variable]\nmain.cpp:18:10: error: expected ';' before '}' token";
        let cpp_diags = parse_static_diagnostics("cpp", "g++", cpp_out, &root, "main.cpp");
        assert_eq!(cpp_diags.len(), 2);
        assert_eq!(cpp_diags[0].severity, "warning");
        assert_eq!(cpp_diags[1].severity, "error");
        assert_eq!(cpp_diags[1].line, 18);

        let py_out = "app.py:4:8: F401 `os` imported but unused\napp.py:9:1: E999 SyntaxError: invalid syntax";
        let py_diags = parse_static_diagnostics("python", "ruff", py_out, &root, "app.py");
        assert_eq!(py_diags.len(), 2);
        assert_eq!(py_diags[0].code.as_deref(), Some("F401"));
        assert_eq!(py_diags[0].severity, "error");

        let java_out = "Main.java:7: warning: [unchecked] unchecked call\nMain.java:14: error: cannot find symbol";
        let java_diags = parse_static_diagnostics("java", "javac", java_out, &root, "Main.java");
        assert_eq!(java_diags.len(), 2);
        assert_eq!(java_diags[0].severity, "warning");
        assert_eq!(java_diags[1].line, 14);

        let r_out = "analysis.R:5:3: warning[object_usage_linter]: no visible binding";
        let r_diags = parse_static_diagnostics("r", "lintr", r_out, &root, "analysis.R");
        assert_eq!(r_diags.len(), 1);
        assert_eq!(r_diags[0].code.as_deref(), Some("object_usage_linter"));

        let rust_out = "src/lib.rs:22:9: warning: unused variable: `tmp`\nsrc/lib.rs:30:1: error[E0308]: mismatched types";
        let rust_diags = parse_static_diagnostics("rust", "cargo clippy", rust_out, &root, "src/lib.rs");
        assert_eq!(rust_diags.len(), 2);
        assert_eq!(rust_diags[1].code.as_deref(), Some("E0308"));
    }

    #[test]
    fn parses_dynamic_test_cases_for_pytest_cargo_gtest_and_testthat() {
        let py = "test_math.py::test_add PASSED\ntest_math.py::test_div FAILED\ntest_math.py::test_skip SKIPPED";
        let py_cases = parse_dynamic_test_cases("python", py);
        assert_eq!(py_cases.len(), 3);
        assert_eq!(py_cases[0].status, "passed");
        assert_eq!(py_cases[1].status, "failed");
        assert_eq!(py_cases[2].status, "skipped");

        let rs = "test algebra::dot_product ... ok\ntest algebra::inverse ... FAILED\ntest algebra::slow ... ignored";
        let rs_cases = parse_dynamic_test_cases("rust", rs);
        assert_eq!(rs_cases.len(), 3);
        assert_eq!(rs_cases[0].status, "passed");
        assert_eq!(rs_cases[1].status, "failed");
        assert_eq!(rs_cases[2].status, "skipped");

        let cpp = "[       OK ] MatrixTest.Multiply (4 ms)\n[  FAILED  ] MatrixTest.Singular (1 ms)";
        let cpp_cases = parse_dynamic_test_cases("cpp", cpp);
        assert_eq!(cpp_cases.len(), 2);
        assert_eq!(cpp_cases[0].duration_ms, Some(4.0));
        assert_eq!(cpp_cases[1].status, "failed");

        let r_out = "SEAMIND_R_TEST|passed|linear regression fit|passed:3 failed:0\nSEAMIND_R_TEST|failed|missing value guard|passed:0 failed:1";
        let r_cases = parse_dynamic_test_cases("r", r_out);
        assert_eq!(r_cases.len(), 2);
        assert_eq!(r_cases[0].name, "linear regression fit");
        assert_eq!(r_cases[1].status, "failed");
    }
}
