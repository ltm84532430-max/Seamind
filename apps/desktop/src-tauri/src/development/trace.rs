use super::files::{read_bounded, resolve_source, DevelopmentSource, MAX_SOURCE_BYTES};
use super::{data_dir, path_text};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::AppHandle;
use uuid::Uuid;

const MAX_REPORT: u64 = 24 * 1024 * 1024;
const MAX_LOG: u64 = 1024 * 1024;
const RECORD_LIMIT: Duration = Duration::from_secs(90);

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DevelopmentTraceTool {
    VizTracer,
    AppMap,
    Notebook,
    Jaeger,
    Otlp,
}

impl DevelopmentTraceTool {
    fn package(self) -> &'static str {
        match self {
            Self::VizTracer => "viztracer",
            Self::AppMap => "appmap",
            Self::Notebook => "notebook",
            Self::Jaeger => "jaeger",
            Self::Otlp => "otlp",
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevelopmentRun {
    id: String,
    title: String,
    tool: DevelopmentTraceTool,
    tool_version: Option<String>,
    started_at: i64,
    duration_ms: Option<u128>,
    exit_code: Option<i32>,
    status: String,
    has_report: bool,
    source_path: Option<String>,
    source_root: Option<String>,
    source_hash: Option<String>,
    note: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevelopmentRunDetails {
    report: Option<Value>,
    source: Option<String>,
    stdout: String,
    stderr: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevelopmentRecordRequest {
    tool: DevelopmentTraceTool,
    source: DevelopmentSource,
    python: Option<String>,
    args: Vec<String>,
    appmap_packages: Vec<String>,
}

fn runs_root(app: &AppHandle) -> Result<PathBuf, String> {
    let root = data_dir(app)?.join("runs");
    fs::create_dir_all(&root).map_err(|err| err.to_string())?;
    Ok(root)
}

fn save_run(directory: &Path, run: &DevelopmentRun) -> Result<(), String> {
    let data = serde_json::to_vec_pretty(run).map_err(|err| err.to_string())?;
    let temp = directory.join("metadata.tmp");
    fs::write(&temp, data).map_err(|err| err.to_string())?;
    fs::rename(temp, directory.join("metadata.json")).map_err(|err| err.to_string())
}

fn parse_report(raw: &str) -> Result<(DevelopmentTraceTool, Value), String> {
    let report: Value = serde_json::from_str(raw.trim_start_matches('\u{feff}'))
        .map_err(|err| format!("报告 JSON 无效：{err}"))?;
    if report.get("notebookProfileVersion").and_then(Value::as_u64) == Some(1)
        && report.get("cells").is_some_and(Value::is_array)
    {
        return Ok((DevelopmentTraceTool::Notebook, report));
    }
    if report.get("traceEvents").is_some_and(Value::is_array) || report.is_array() {
        return Ok((DevelopmentTraceTool::VizTracer, report));
    }
    if report.get("classMap").is_some_and(Value::is_array)
        && report.get("events").is_some_and(Value::is_array)
    {
        return Ok((DevelopmentTraceTool::AppMap, report));
    }
    if report.get("resourceSpans").is_some_and(Value::is_array) {
        return Ok((DevelopmentTraceTool::Otlp, report));
    }
    if report.get("spans").is_some_and(Value::is_array)
        || report.get("data").and_then(Value::as_array).is_some_and(|items| {
            items.iter().any(|item| item.get("spans").is_some_and(Value::is_array))
        })
    {
        return Ok((DevelopmentTraceTool::Jaeger, report));
    }
    Err("未识别的报告。支持 VizTracer、AppMap、Jaeger 和 OTLP JSON。".into())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NotebookReportHeader {
    notebook_profile_version: u32,
    title: String,
    started_at: i64,
    duration_ms: f64,
    status: String,
}

#[tauri::command]
pub async fn development_save_notebook_run(app: AppHandle, report: Value) -> Result<DevelopmentRun, String> {
    let root = runs_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || save_notebook_run(&root, report))
        .await
        .map_err(|err| err.to_string())?
}

fn save_notebook_run(root: &Path, report: Value) -> Result<DevelopmentRun, String> {
    let header: NotebookReportHeader = serde_json::from_value(report.clone())
        .map_err(|err| format!("实验本录制格式无效：{err}"))?;
    if header.notebook_profile_version != 1
        || !matches!(header.status.as_str(), "success" | "failed" | "interrupted")
        || header.duration_ms < 0.0
        || !report.get("cells").is_some_and(Value::is_array)
    {
        return Err("实验本录制格式无效。".into());
    }
    let data = serde_json::to_vec(&report).map_err(|err| err.to_string())?;
    if data.len() as u64 > MAX_REPORT {
        return Err("实验本录制超过报告大小上限。".into());
    }
    let run = DevelopmentRun {
        id: Uuid::new_v4().to_string(),
        title: header.title.chars().take(240).collect(),
        tool: DevelopmentTraceTool::Notebook,
        tool_version: None,
        started_at: header.started_at,
        duration_ms: Some(header.duration_ms.round() as u128),
        exit_code: None,
        status: header.status,
        has_report: true,
        source_path: None,
        source_root: None,
        source_hash: None,
        note: None,
    };
    let directory = root.join(&run.id);
    fs::create_dir(&directory).map_err(|err| err.to_string())?;
    fs::write(directory.join("report.json"), data).map_err(|err| err.to_string())?;
    save_run(&directory, &run)?;
    Ok(run)
}

#[tauri::command]
pub async fn development_list_runs(app: AppHandle) -> Result<Vec<DevelopmentRun>, String> {
    let root = runs_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut runs: Vec<DevelopmentRun> = fs::read_dir(root)
            .map_err(|err| err.to_string())?
            .flatten()
            .filter_map(|entry| fs::read(entry.path().join("metadata.json")).ok())
            .filter_map(|data| serde_json::from_slice(&data).ok())
            .collect();
        runs.sort_by(|left, right| right.started_at.cmp(&left.started_at));
        Ok(runs)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn development_import_report(
    app: AppHandle,
    path: String,
) -> Result<DevelopmentRun, String> {
    let root = runs_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let file = Path::new(&path);
        let title = file
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or("报告文件名无效。")?
            .to_owned();
        let raw = read_bounded(file, MAX_REPORT)?;
        let (tool, _) = parse_report(&raw)?;
        let id = Uuid::new_v4().to_string();
        let directory = root.join(&id);
        fs::create_dir(&directory).map_err(|err| err.to_string())?;
        fs::write(directory.join("report.json"), raw).map_err(|err| err.to_string())?;
        let run = DevelopmentRun {
            id,
            title,
            tool,
            tool_version: None,
            started_at: chrono::Utc::now().timestamp_millis(),
            duration_ms: None,
            status: "imported".into(),
            exit_code: None,
            has_report: true,
            source_path: None,
            source_root: None,
            source_hash: None,
            note: None,
        };
        save_run(&directory, &run)?;
        Ok(run)
    })
    .await
    .map_err(|err| err.to_string())?
}

fn log_excerpt(path: &Path) -> String {
    let mut data = Vec::new();
    if let Ok(file) = fs::File::open(path) {
        let _ = file.take(32 * 1024).read_to_end(&mut data);
    }
    let text = String::from_utf8_lossy(&data);
    if data.len() == 32 * 1024 {
        format!("{text}\n…（这里只显示前 32 KiB）")
    } else {
        text.into_owned()
    }
}

#[tauri::command]
pub async fn development_read_run(
    app: AppHandle,
    id: String,
) -> Result<DevelopmentRunDetails, String> {
    let id = Uuid::parse_str(&id).map_err(|_| "运行 ID 无效。")?;
    let directory = runs_root(&app)?.join(id.to_string());
    tauri::async_runtime::spawn_blocking(move || {
        let metadata = fs::read(directory.join("metadata.json")).map_err(|err| err.to_string())?;
        let run: DevelopmentRun =
            serde_json::from_slice(&metadata).map_err(|err| err.to_string())?;
        Ok(DevelopmentRunDetails {
            report: if run.has_report {
                Some(parse_report(&read_bounded(&directory.join("report.json"), MAX_REPORT)?)?.1)
            } else {
                None
            },
            source: read_bounded(&directory.join("entry-source.py"), MAX_SOURCE_BYTES).ok(),
            stdout: log_excerpt(&directory.join("stdout.txt")),
            stderr: log_excerpt(&directory.join("stderr.txt")),
        })
    })
    .await
    .map_err(|err| err.to_string())?
}

fn prepare_source(
    source: DevelopmentSource,
    directory: &Path,
) -> Result<(PathBuf, PathBuf, String, Option<String>), String> {
    match source {
        DevelopmentSource::File { root, path } => {
            let entry = resolve_source(&root, &path)?;
            if !entry
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("py"))
            {
                return Err("本地录制请选择 .py 文件。".into());
            }
            let code = read_bounded(&entry, MAX_SOURCE_BYTES)?;
            let cwd = resolve_source(&root, "")?;
            Ok((entry, cwd, code, Some(path)))
        }
        DevelopmentSource::Editor { name, text, cwd } => {
            if !name.ends_with(".py") || text.len() as u64 > MAX_SOURCE_BYTES {
                return Err("本地录制需要不超过 2 MiB 的 Python 单元格。".into());
            }
            let entry = directory.join("editor-cell.py");
            fs::write(&entry, &text).map_err(|err| err.to_string())?;
            let cwd = match cwd {
                Some(cwd) if !cwd.is_empty() => resolve_source(&cwd, "")?,
                _ => directory.to_owned(),
            };
            Ok((entry, cwd, text, None))
        }
    }
}

fn configured_packages(cwd: &Path, entry: &Path, input: &[String]) -> Result<Vec<Value>, String> {
    let valid = |name: &str| {
        name.split('.').all(|part| {
            let mut chars = part.chars();
            chars.next().is_some_and(|c| c == '_' || c.is_alphabetic())
                && chars.all(|c| c == '_' || c.is_alphanumeric())
        })
    };
    if !input.is_empty() {
        if input.len() > 40 || input.iter().any(|name| name.len() > 160 || !valid(name)) {
            return Err("AppMap 范围请输入 Python 模块名，例如 pipeline 或 project.data。".into());
        }
        return Ok(input.iter().map(|name| json!({"path": name})).collect());
    }
    let mut packages = std::collections::BTreeSet::new();
    for base in [
        Some(cwd.to_owned()),
        entry.parent().map(Path::to_owned),
        Some(cwd.join("src")),
    ]
    .into_iter()
    .flatten()
    {
        let Ok(entries) = fs::read_dir(base) else {
            continue;
        };
        for item in entries.flatten().take(500) {
            let path = item.path();
            let name = if path.is_dir() && path.join("__init__.py").is_file() {
                path.file_name()
            } else if path.extension().is_some_and(|ext| ext == "py") {
                path.file_stem()
            } else {
                None
            };
            if let Some(name) = name
                .and_then(|name| name.to_str())
                .filter(|name| valid(name))
            {
                packages.insert(name.to_owned());
            }
        }
    }
    Ok(packages
        .into_iter()
        .take(100)
        .map(|name| json!({"path": name}))
        .collect())
}

fn file_len(path: &Path) -> u64 {
    fs::metadata(path)
        .map(|meta| meta.len())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn development_record(
    app: AppHandle,
    request: DevelopmentRecordRequest,
) -> Result<DevelopmentRun, String> {
    let root = runs_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || record(&root, request))
        .await
        .map_err(|err| err.to_string())?
}

fn record(root: &Path, request: DevelopmentRecordRequest) -> Result<DevelopmentRun, String> {
    if !matches!(request.tool, DevelopmentTraceTool::VizTracer | DevelopmentTraceTool::AppMap) {
        return Err("脚本录制支持 VizTracer 和 AppMap。".into());
    }
    if request.args.len() > 80
        || request
            .args
            .iter()
            .any(|arg| arg.len() > 4096 || arg.contains('\0'))
    {
        return Err("运行参数过多或包含无效字符。".into());
    }
    let id = Uuid::new_v4().to_string();
    let directory = root.join(&id);
    fs::create_dir(&directory).map_err(|err| err.to_string())?;
    let title = match &request.source {
        DevelopmentSource::File { path, .. } => path.to_owned(),
        DevelopmentSource::Editor { name, .. } => name.to_owned(),
    };
    let (entry, cwd, code, source_path) = prepare_source(request.source, &directory)?;
    fs::write(directory.join("entry-source.py"), &code).map_err(|err| err.to_string())?;
    let source_hash = Some(format!("{:x}", Sha256::digest(code.as_bytes())));
    let report = directory.join("report.json");
    let config = directory.join("appmap.yml");
    if matches!(request.tool, DevelopmentTraceTool::AppMap) {
        let packages = configured_packages(&cwd, &entry, &request.appmap_packages)?;
        fs::write(
            &config,
            json!({ "name": "Seamind", "packages": packages, "appmap_dir": path_text(&directory) })
                .to_string(),
        )
        .map_err(|err| err.to_string())?;
    }

    let python = request
        .python
        .as_deref()
        .filter(|path| !path.trim().is_empty())
        .unwrap_or("python");
    let stdout = directory.join("stdout.txt");
    let stderr = directory.join("stderr.txt");
    let started_at = chrono::Utc::now().timestamp_millis();
    let start = Instant::now();
    let mut command = Command::new(python);
    command
        .current_dir(path_text(&cwd))
        .args(["-c", include_str!("record.py"), request.tool.package()])
        .arg(path_text(&entry))
        .arg(path_text(&report))
        .args(request.args)
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUTF8", "1")
        .env(
            "APPMAP",
            if matches!(request.tool, DevelopmentTraceTool::AppMap) {
                "true"
            } else {
                "false"
            },
        )
        .env_remove("_APPMAP")
        .env_remove("_APPMAP_DISPLAY_PARAMS")
        .env("APPMAP_CONFIG", path_text(&config))
        .env("APPMAP_DISPLAY_PARAMS", "false")
        .env("APPMAP_RECORD_PROCESS", "false")
        .env("APPMAP_RECORD_REQUESTS", "false")
        .env("APPMAP_RECORD_REMOTE", "false")
        .env("APPMAP_MAX_EVENTS", "80000")
        .stdin(Stdio::null())
        .stdout(fs::File::create(&stdout).map_err(|err| err.to_string())?)
        .stderr(fs::File::create(&stderr).map_err(|err| err.to_string())?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let mut note = None;
    let (status, exit_code) = match command.spawn() {
        Ok(mut child) => loop {
            match child.try_wait() {
                Ok(Some(exit)) => {
                    break (
                        if exit.success() { "success" } else { "failed" },
                        exit.code(),
                    )
                }
                Ok(None)
                    if start.elapsed() < RECORD_LIMIT
                        && file_len(&stdout) + file_len(&stderr) <= MAX_LOG
                        && file_len(&report) <= MAX_REPORT =>
                {
                    std::thread::sleep(Duration::from_millis(60));
                }
                result => {
                    note = Some(if let Err(err) = result {
                        err.to_string()
                    } else if start.elapsed() >= RECORD_LIMIT {
                        "录制超过 90 秒，已终止。".into()
                    } else {
                        "录制输出超过大小上限，已终止。".into()
                    });
                    #[cfg(windows)]
                    {
                        use std::os::windows::process::CommandExt;
                        let _ = Command::new("taskkill")
                            .args(["/PID", &child.id().to_string(), "/T", "/F"])
                            .creation_flags(0x0800_0000)
                            .output();
                    }
                    let _ = child.kill();
                    let _ = child.wait();
                    break ("interrupted", None);
                }
            }
        },
        Err(err) => {
            note = Some(format!("无法启动所选的 Python：{err}"));
            ("failed", None)
        }
    };
    let has_report = read_bounded(&report, MAX_REPORT)
        .ok()
        .and_then(|raw| parse_report(&raw).ok())
        .is_some();
    if !has_report && note.is_none() {
        note = Some("录制未生成可读取的报告。请查看运行输出。".into());
    }
    let run = DevelopmentRun {
        id,
        title,
        tool: request.tool,
        tool_version: fs::read_to_string(directory.join("tool-version.txt")).ok(),
        started_at,
        duration_ms: Some(start.elapsed().as_millis()),
        exit_code,
        status: if status == "success" && !has_report {
            "failed"
        } else {
            status
        }
        .into(),
        has_report,
        source_hash,
        source_path,
        source_root: Some(path_text(&cwd)),
        note,
    };
    save_run(&directory, &run)?;
    Ok(run)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("seamind-development-{}", Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn identifies_supported_reports() {
        assert!(matches!(
            parse_report(r#"{"traceEvents":[]}"#),
            Ok((DevelopmentTraceTool::VizTracer, _))
        ));
        assert!(matches!(
            parse_report(r#"{"classMap":[],"events":[]}"#),
            Ok((DevelopmentTraceTool::AppMap, _))
        ));
        assert!(parse_report(r#"{"events":[]}"#).is_err());
        assert!(matches!(parse_report(r#"{"data":[{"spans":[]}]}"#), Ok((DevelopmentTraceTool::Jaeger, _))));
        assert!(matches!(parse_report(r#"{"resourceSpans":[]}"#), Ok((DevelopmentTraceTool::Otlp, _))));
    }

    #[test]
    fn notebook_timing_report_round_trips_in_run_history() {
        let fixture = Fixture::new();
        let report = json!({ "notebookProfileVersion": 1, "title": "实验本", "startedAt": 42,
            "durationMs": 29.7, "status": "failed", "cells": [{ "index": 1, "durationMs": 28.0 }] });
        let run = save_notebook_run(&fixture.0, report.clone()).unwrap();
        let dir = fixture.0.join(&run.id);
        let read: DevelopmentRun = serde_json::from_slice(&fs::read(dir.join("metadata.json")).unwrap()).unwrap();
        assert!(matches!(read.tool, DevelopmentTraceTool::Notebook));
        assert_eq!(read.status, "failed");
        assert_eq!(read.duration_ms, Some(30));
        assert_eq!(parse_report(&fs::read_to_string(dir.join("report.json")).unwrap()).unwrap().1, report);
    }

    #[test]
    #[ignore = "requires VizTracer and AppMap in SEAMIND_DEV_TEST_PYTHON"]
    fn records_real_python_calls_and_keeps_failed_run_reports() {
        let python = std::env::var("SEAMIND_DEV_TEST_PYTHON").unwrap();
        let fixture = Fixture::new();
        let project = fixture.0.join("project");
        let runs = fixture.0.join("runs");
        fs::create_dir(&project).unwrap();
        fs::create_dir(&runs).unwrap();
        fs::write(
            project.join("pipeline.py"),
            "def calculate():\n    return 42\n",
        )
        .unwrap();
        fs::write(project.join("main.py"), "import sys\nfrom pipeline import calculate\nfor _ in range(int(sys.argv[1])):\n    print(calculate())\nif len(sys.argv) > 2:\n    raise ValueError('fixture failure')\n").unwrap();

        let launch = |tool, args: &[&str]| {
            let run = record(
                &runs,
                DevelopmentRecordRequest {
                    tool,
                    source: DevelopmentSource::File {
                        root: path_text(&project),
                        path: "main.py".into(),
                    },
                    python: Some(python.clone()),
                    args: args.iter().map(|arg| arg.to_string()).collect(),
                    appmap_packages: vec![],
                },
            )
            .unwrap();
            let dir = runs.join(&run.id);
            assert!(
                run.has_report,
                "{:?}: {}",
                run.note,
                log_excerpt(&dir.join("stderr.txt"))
            );
            let (_, report) =
                parse_report(&read_bounded(&dir.join("report.json"), MAX_REPORT).unwrap()).unwrap();
            (run, report, dir)
        };

        let (viz, report, dir) = launch(DevelopmentTraceTool::VizTracer, &["1", "fail"]);
        assert_eq!(viz.status, "failed");
        assert!(log_excerpt(&dir.join("stderr.txt")).contains("fixture failure"));
        assert!(report["traceEvents"]
            .as_array()
            .unwrap()
            .iter()
            .any(|event| event["name"]
                .as_str()
                .is_some_and(|value| value.contains("calculate"))));

        for count in [1, 3] {
            let (appmap, report, _) = launch(DevelopmentTraceTool::AppMap, &[&count.to_string()]);
            assert_eq!(appmap.status, "success");
            assert_eq!(
                report["events"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter(|event| event["event"] == "call" && event["method_id"] == "calculate")
                    .count(),
                count
            );
        }
        assert!(!project.join("appmap.yml").exists());
    }
}
