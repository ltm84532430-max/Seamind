use super::apply_no_window;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::thread;
use std::time::{Duration, Instant};
use tauri::ipc::Channel;

pub(super) fn run_cli_with_timeout(
    program: &Path,
    args: &[String],
    timeout: Duration,
) -> Result<Output, String> {
    let mut command = Command::new(program);
    command.args(args);
    run_piped(command, timeout, None, None)
}

fn read_all(mut pipe: impl Read) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    pipe.read_to_end(&mut bytes)?;
    Ok(bytes)
}

#[derive(serde::Serialize, serde::Deserialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum AnswerUpdate {
    Partial(String),
    Delta(String),
}

fn read_events(pipe: impl Read, mut send: impl FnMut(AnswerUpdate)) -> io::Result<Vec<u8>> {
    let mut last = Vec::new();
    for line in BufReader::new(pipe).split(b'\n') {
        let line = line?;
        if let Ok(update) = serde_json::from_slice::<AnswerUpdate>(&line) {
            send(update);
        } else if !line.is_empty() {
            last = line;
        }
    }
    Ok(last)
}

// Read both streams immediately. Waiting for process exit first deadlocks as
// soon as either OS pipe fills (common for long answers with references).
pub(super) fn run_piped(
    mut cmd: Command,
    timeout: Duration,
    input: Option<Vec<u8>>,
    channel: Option<Channel<AnswerUpdate>>,
) -> Result<Output, String> {
    cmd.stdin(if input.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    })
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .env("PYTHONIOENCODING", "utf-8")
    .env("NO_COLOR", "1");
    apply_no_window(&mut cmd);
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动 NotebookLM 命令：{e}"))?;
    let stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");
    let out = thread::spawn(move || match channel {
        Some(ch) => read_events(stdout, |update| {
            let _ = ch.send(update);
        }),
        None => read_all(stdout),
    });
    let err = thread::spawn(move || read_all(stderr));
    let writer = input.map(|bytes| {
        let mut stdin = child.stdin.take().expect("piped stdin");
        thread::spawn(move || stdin.write_all(&bytes))
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if start.elapsed() < timeout => thread::sleep(Duration::from_millis(20)),
            result => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(match result {
                    Err(e) => format!("监控 nlm 进程失败：{e}"),
                    _ => format!(
                        "NotebookLM 超过 {} 秒未返回，请重试或减少选中的来源。",
                        timeout.as_secs()
                    ),
                });
            }
        }
    };
    if let Some(writer) = writer {
        if status.success() && !matches!(writer.join(), Ok(Ok(()))) {
            return Err("发送 NotebookLM 请求失败。".into());
        }
    }
    let collect = |handle: thread::JoinHandle<io::Result<Vec<u8>>>| {
        handle
            .join()
            .map_err(|_| "读取 nlm 输出的线程异常退出。".to_string())?
            .map_err(|e| format!("读取 nlm 输出失败：{e}"))
    };
    Ok(Output {
        status,
        stdout: collect(out)?,
        stderr: collect(err)?,
    })
}

// uv installs the launcher on PATH and keeps its own isolated interpreter.
// Do not run an unrelated system Python or install packages at runtime.
fn tool_python(nlm: &Path) -> Option<PathBuf> {
    let bin = if cfg!(windows) { "Scripts" } else { "bin" };
    let exe = if cfg!(windows) {
        "python.exe"
    } else {
        "python"
    };
    let direct = nlm.canonicalize().ok()?;
    let folder = direct.parent()?;
    if folder.parent()?.join("pyvenv.cfg").is_file() && folder.join(exe).is_file() {
        return Some(folder.join(exe));
    }
    let mut roots = Vec::new();
    if let Some(root) = std::env::var_os("UV_TOOL_DIR") {
        roots.push(PathBuf::from(root));
    }
    for key in ["APPDATA", "LOCALAPPDATA", "XDG_DATA_HOME"] {
        if let Some(root) = std::env::var_os(key) {
            roots.push(PathBuf::from(root).join("uv/tools"));
        }
    }
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        roots.push(PathBuf::from(home).join(".local/share/uv/tools"));
    }
    roots
        .into_iter()
        .map(|root| root.join("notebooklm-mcp-cli").join(bin).join(exe))
        .find(|path| path.is_file())
}

pub(super) fn query_stream(
    nlm: &Path,
    request: serde_json::Value,
    channel: Channel<AnswerUpdate>,
    timeout: Duration,
) -> Result<Option<serde_json::Value>, String> {
    let Some(python) = tool_python(nlm) else {
        return Ok(None);
    };
    let mut command = Command::new(python);
    command.args([
        "-I",
        "-u",
        "-X",
        "utf8",
        "-c",
        include_str!("query_stream.py"),
    ]);
    let input = serde_json::to_vec(&request).map_err(|e| e.to_string())?;
    let output = run_piped(command, timeout, Some(input), Some(channel))?;
    if !output.status.success() {
        return Err(super::cli_error(&output));
    }
    let frame: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|_| "NotebookLM 回答传输中断，请重试。".to_string())?;
    if frame.get("unsupported").and_then(|v| v.as_bool()) == Some(true) {
        return Ok(None);
    }
    if let Some(error) = frame.get("error").and_then(|v| v.as_str()) {
        return Err(error.to_string());
    }
    Ok(Some(frame))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn streams_edits_in_order_and_returns_final_envelope_separately() {
        let input = r#"{"partial":"首段"}
{"delta":"\n下一段"}
{"partial":"修订稿"}
{"result":{"answer":"修订稿","references":[]}}
"#;
        let mut updates = Vec::new();
        let result = read_events(input.as_bytes(), |update| updates.push(update)).unwrap();
        assert_eq!(
            updates,
            [
                AnswerUpdate::Partial("首段".into()),
                AnswerUpdate::Delta("\n下一段".into()),
                AnswerUpdate::Partial("修订稿".into()),
            ]
        );
        assert_eq!(
            String::from_utf8(result).unwrap(),
            input.lines().last().unwrap()
        );
    }

    #[test]
    fn drains_large_replies_and_diagnostics_before_waiting() {
        const CHILD: &str = "SEAMIND_NLM_PIPE_TEST";
        if std::env::var_os(CHILD).is_some() {
            print!("{}", "a".repeat(256 * 1024));
            eprint!("{}", "b".repeat(256 * 1024));
            return;
        }
        let mut cmd = Command::new(std::env::current_exe().unwrap());
        cmd.env(CHILD, "1").args([
            "drains_large_replies_and_diagnostics_before_waiting",
            "--nocapture",
        ]);
        let output = run_piped(cmd, Duration::from_secs(10), None, None).unwrap();
        assert!(output.status.success());
        assert!(output.stdout.len() >= 256 * 1024);
        assert!(output.stderr.len() >= 256 * 1024);
    }
}
