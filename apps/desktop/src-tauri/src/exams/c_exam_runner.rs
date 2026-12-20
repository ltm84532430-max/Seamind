use crate::epub_exam::ExamCodeCase;
use serde::Serialize;
use std::path::PathBuf;
use std::process::Stdio;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, Command};
use uuid::Uuid;

const OUTPUT_LIMIT: usize = 64 * 1024;
const C_MEMORY_LIMIT: usize = 128 * 1024 * 1024;
const INTERPRETED_MEMORY_LIMIT: usize = 512 * 1024 * 1024;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExamCodeRuntimeInfo {
    pub language: String,
    pub label: String,
    pub available: bool,
    pub executable: String,
    pub detail: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaseOutcome {
    pub visible: bool,
    pub passed: bool,
    pub stdout: String,
    pub stderr: String,
    pub expected_stdout: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeEvaluation {
    pub stage: String,
    pub error: String,
    pub passed: usize,
    pub total: usize,
    pub cases: Vec<CaseOutcome>,
}

struct Capture {
    stdout: String,
    stderr: String,
    exit_ok: bool,
    exceeded: bool,
    timed_out: bool,
}

async fn read_capped<R: AsyncRead + Unpin>(mut reader: R) -> (Vec<u8>, bool) {
    let mut saved = Vec::new();
    let mut exceeded = false;
    let mut buffer = [0u8; 4096];
    loop {
        match reader.read(&mut buffer).await {
            Ok(0) | Err(_) => break,
            Ok(size) => {
                let available = OUTPUT_LIMIT.saturating_sub(saved.len());
                saved.extend_from_slice(&buffer[..size.min(available)]);
                if size > available {
                    exceeded = true;
                }
            }
        }
    }
    (saved, exceeded)
}

#[cfg(windows)]
struct ProcessJob(windows_sys::Win32::Foundation::HANDLE);
#[cfg(windows)]
unsafe impl Send for ProcessJob {}
#[cfg(windows)]
impl Drop for ProcessJob {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.0);
        }
    }
}

#[cfg(windows)]
fn limit_process(child: &Child, memory_limit: usize) -> Result<ProcessJob, String> {
    use windows_sys::Win32::System::JobObjects::*;
    let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
    if handle.is_null() {
        return Err("无法创建编程题进程限制。".into());
    }
    let job = ProcessJob(handle);
    let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
    info.BasicLimitInformation.LimitFlags =
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_PROCESS_MEMORY;
    info.ProcessMemoryLimit = memory_limit;
    let configured = unsafe {
        SetInformationJobObject(
            handle,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const _,
            std::mem::size_of_val(&info) as u32,
        )
    };
    if configured == 0 {
        return Err("无法配置编程题内存限制。".into());
    }
    let process = child.raw_handle().ok_or("无法获取编程题进程句柄。")?;
    let assigned = unsafe {
        AssignProcessToJobObject(handle, process as windows_sys::Win32::Foundation::HANDLE)
    };
    if assigned == 0 {
        return Err("无法限制编程题运行进程。".into());
    }
    Ok(job)
}

async fn execute(
    mut command: Command,
    stdin: Option<&str>,
    seconds: u64,
    memory_limit: Option<usize>,
) -> Result<Capture, String> {
    command.stdin(if stdin.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    });
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let mut child = command
        .spawn()
        .map_err(|error| format!("无法启动编程题进程：{error}"))?;
    #[cfg(windows)]
    let _job = if let Some(limit) = memory_limit {
        Some(limit_process(&child, limit)?)
    } else {
        None
    };
    #[cfg(not(windows))]
    let _ = memory_limit;
    if let Some(input) = stdin {
        if let Some(mut pipe) = child.stdin.take() {
            let _ = tokio::time::timeout(
                std::time::Duration::from_secs(seconds),
                pipe.write_all(input.as_bytes()),
            )
            .await;
        }
    }
    let stdout = tokio::spawn(read_capped(
        child.stdout.take().ok_or("编程题标准输出不可用。")?,
    ));
    let stderr = tokio::spawn(read_capped(
        child.stderr.take().ok_or("编程题错误输出不可用。")?,
    ));
    let status = tokio::time::timeout(std::time::Duration::from_secs(seconds), child.wait()).await;
    let timed_out = status.is_err();
    if timed_out {
        let _ = child.kill().await;
    }
    let exit_ok = matches!(status, Ok(Ok(code)) if code.success());
    let (out, out_exceeded) = stdout.await.map_err(|_| "无法读取标准输出。")?;
    let (err, err_exceeded) = stderr.await.map_err(|_| "无法读取错误输出。")?;
    Ok(Capture {
        stdout: String::from_utf8_lossy(&out).into_owned(),
        stderr: String::from_utf8_lossy(&err).into_owned(),
        exit_ok,
        exceeded: out_exceeded || err_exceeded,
        timed_out,
    })
}

fn normalized_output(value: &str) -> String {
    value
        .replace("\r\n", "\n")
        .lines()
        .map(|line| line.trim_end())
        .collect::<Vec<_>>()
        .join("\n")
        .trim_end()
        .to_string()
}

fn find_cpp_compiler() -> Option<PathBuf> {
    if let Some(cc) = crate::c_runner::find_c_compiler() {
        if let Some(parent) = cc.parent() {
            for candidate in [
                if cfg!(windows) { "g++.exe" } else { "g++" },
                if cfg!(windows) { "clang++.exe" } else { "clang++" },
            ] {
                let path = parent.join(candidate);
                if path.is_file() {
                    return Some(path);
                }
            }
        }
    }
    let probe = if cfg!(windows) { "where" } else { "which" };
    if let Ok(out) = std::process::Command::new(probe).arg("g++").output() {
        if out.status.success() {
            if let Some(first) = String::from_utf8_lossy(&out.stdout).lines().next() {
                let candidate = PathBuf::from(first.trim());
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    None
}

fn resolve_exam_python(preferred_path: Option<&str>) -> Option<(PathBuf, String)> {
    if let Some(raw) = preferred_path.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(exe) = crate::python_lab::resolve_python_executable(raw) {
            return Some((exe, "编辑器当前 Python".into()));
        }
    }
    let envs = crate::python_lab::collect_candidate_envs(None, None);
    let best = envs
        .iter()
        .max_by_key(|env| {
            let mut score = 0u8;
            if env.has_numpy {
                score += 4;
            }
            if env.has_scipy {
                score += 2;
            }
            if env.has_pandas {
                score += 1;
            }
            score
        })?;
    let exe = crate::python_lab::resolve_python_executable(&best.python_path)?;
    let mut tags = Vec::new();
    if let Some(ver) = &best.version {
        tags.push(ver.clone());
    }
    if best.has_numpy {
        tags.push("NumPy".into());
    }
    if best.has_scipy {
        tags.push("SciPy".into());
    }
    let detail = if tags.is_empty() {
        best.label.clone()
    } else {
        tags.join(" · ")
    };
    Some((exe, detail))
}

fn resolve_exam_r(preferred_path: Option<&str>) -> Option<(PathBuf, String)> {
    if let Some(raw) = preferred_path.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(exe) = crate::r_lab::resolve_rscript_executable(raw) {
            return Some((exe, "编辑器当前 R".into()));
        }
    }
    let envs = crate::r_lab::collect_candidate_r_envs(None);
    let best = envs.first()?;
    let exe = crate::r_lab::resolve_rscript_executable(&best.rscript_path)?;
    let detail = best
        .version
        .clone()
        .unwrap_or_else(|| best.label.clone());
    Some((exe, detail))
}

#[tauri::command]
pub async fn exam_detect_code_runtimes(
    preferred_python_path: Option<String>,
    preferred_r_path: Option<String>,
) -> Result<Vec<ExamCodeRuntimeInfo>, String> {
    let mut runtimes = Vec::with_capacity(4);
    let py = resolve_exam_python(preferred_python_path.as_deref());
    runtimes.push(ExamCodeRuntimeInfo {
        language: "python".into(),
        label: "Python".into(),
        available: py.is_some(),
        executable: py
            .as_ref()
            .map(|(p, _)| p.to_string_lossy().into_owned())
            .unwrap_or_default(),
        detail: py
            .map(|(_, detail)| detail)
            .unwrap_or_else(|| "未检测到本地 Python 环境".into()),
    });

    let cc = crate::c_runner::find_c_compiler();
    runtimes.push(ExamCodeRuntimeInfo {
        language: "c".into(),
        label: "C (C11)".into(),
        available: cc.is_some(),
        executable: cc
            .as_ref()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default(),
        detail: cc
            .as_ref()
            .and_then(|p| p.file_name().and_then(|n| n.to_str()))
            .map(|name| format!("本地编译器 {name}"))
            .unwrap_or_else(|| "未检测到 gcc / clang".into()),
    });

    let cpp = find_cpp_compiler();
    runtimes.push(ExamCodeRuntimeInfo {
        language: "cpp".into(),
        label: "C++ (C++17)".into(),
        available: cpp.is_some(),
        executable: cpp
            .as_ref()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default(),
        detail: cpp
            .as_ref()
            .and_then(|p| p.file_name().and_then(|n| n.to_str()))
            .map(|name| format!("本地编译器 {name}"))
            .unwrap_or_else(|| "未检测到 g++ / clang++".into()),
    });

    let r_env = resolve_exam_r(preferred_r_path.as_deref());
    runtimes.push(ExamCodeRuntimeInfo {
        language: "r".into(),
        label: "R".into(),
        available: r_env.is_some(),
        executable: r_env
            .as_ref()
            .map(|(p, _)| p.to_string_lossy().into_owned())
            .unwrap_or_default(),
        detail: r_env
            .map(|(_, detail)| detail)
            .unwrap_or_else(|| "未检测到 Rscript".into()),
    });

    Ok(runtimes)
}

#[allow(dead_code)]
pub async fn evaluate_c(
    source: &str,
    cases: &[ExamCodeCase],
    include_hidden: bool,
) -> Result<CodeEvaluation, String> {
    evaluate_exam_code("c", source, cases, include_hidden, None).await
}

pub async fn evaluate_exam_code(
    language: &str,
    source: &str,
    cases: &[ExamCodeCase],
    include_hidden: bool,
    preferred_runtime_path: Option<&str>,
) -> Result<CodeEvaluation, String> {
    if source.as_bytes().len() > 120_000 {
        return Err("源码大小不能超过 120 KB。".into());
    }
    let normalized_lang = language.trim().to_ascii_lowercase();
    let directory = std::env::temp_dir().join(format!("seamind-exam-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&directory).map_err(|error| format!("无法创建临时目录：{error}"))?;
    let result = match normalized_lang.as_str() {
        "" | "c" => {
            let compiler = crate::c_runner::find_c_compiler().ok_or("未检测到本地 C 编译器。")?;
            evaluate_c_family_in_directory(source, cases, include_hidden, &compiler, false, &directory).await
        }
        "cpp" | "c++" => {
            let compiler = find_cpp_compiler().ok_or("未检测到本地 C++ 编译器（g++ / clang++）。")?;
            evaluate_c_family_in_directory(source, cases, include_hidden, &compiler, true, &directory).await
        }
        "python" | "py" => {
            let (python_exe, _) = resolve_exam_python(preferred_runtime_path)
                .ok_or("未检测到可用的 Python 编辑器环境，请先在编辑器中配置 Python。")?;
            evaluate_python_in_directory(source, cases, include_hidden, &python_exe, &directory).await
        }
        "r" => {
            let (rscript_exe, _) = resolve_exam_r(preferred_runtime_path)
                .ok_or("未检测到可用的 R 编辑器环境（Rscript）。")?;
            evaluate_r_in_directory(source, cases, include_hidden, &rscript_exe, &directory).await
        }
        other => Err(format!("暂不支持该编程题运行语言：{other}")),
    };
    let _ = std::fs::remove_dir_all(directory);
    result
}

async fn evaluate_c_family_in_directory(
    source: &str,
    cases: &[ExamCodeCase],
    include_hidden: bool,
    compiler: &PathBuf,
    is_cpp: bool,
    directory: &PathBuf,
) -> Result<CodeEvaluation, String> {
    let source_path = directory.join(if is_cpp { "answer.cpp" } else { "answer.c" });
    let executable = directory.join(if cfg!(windows) {
        "answer.exe"
    } else {
        "answer"
    });
    std::fs::write(&source_path, source).map_err(|error| format!("无法写入源码：{error}"))?;
    let mut compile = Command::new(compiler);
    compile.current_dir(directory).args([
        if is_cpp { "-std=c++17" } else { "-std=c11" },
        "-Wall",
        "-Wextra",
        "-O0",
        "-finput-charset=UTF-8",
        "-fexec-charset=UTF-8",
    ]);
    if let Some(parent) = compiler.parent() {
        if let Ok(current_path) = std::env::var("PATH") {
            compile.env(
                "PATH",
                format!(
                    "{};{}",
                    crate::c_runner::normalize_windows_path(parent).display(),
                    current_path
                ),
            );
        }
    }
    compile
        .arg(crate::c_runner::normalize_windows_path(&source_path))
        .arg("-lm")
        .arg("-o")
        .arg(crate::c_runner::normalize_windows_path(&executable));
    let built = execute(compile, None, 15, None).await?;
    if built.timed_out || built.exceeded || !built.exit_ok {
        return Ok(CodeEvaluation {
            stage: "compile".into(),
            error: if built.timed_out {
                "编译超时。".into()
            } else if built.exceeded {
                "编译输出超过 64 KB。".into()
            } else {
                built.stderr
            },
            passed: 0,
            total: cases
                .iter()
                .filter(|case| include_hidden || !case.hidden)
                .count(),
            cases: Vec::new(),
        });
    }
    let selected = cases
        .iter()
        .filter(|case| include_hidden || !case.hidden)
        .collect::<Vec<_>>();
    let mut outcomes = Vec::new();
    for case in selected {
        let mut run = Command::new(crate::c_runner::normalize_windows_path(&executable));
        run.current_dir(directory);
        if let Some(parent) = compiler.parent() {
            if let Ok(current_path) = std::env::var("PATH") {
                run.env(
                    "PATH",
                    format!(
                        "{};{}",
                        crate::c_runner::normalize_windows_path(parent).display(),
                        current_path
                    ),
                );
            }
        }
        let output = execute(run, Some(&case.stdin), 2, Some(C_MEMORY_LIMIT)).await?;
        let passed = output.exit_ok
            && !output.timed_out
            && !output.exceeded
            && normalized_output(&output.stdout) == normalized_output(&case.expected_stdout);
        outcomes.push(CaseOutcome {
            visible: !case.hidden,
            passed,
            stdout: if case.hidden {
                String::new()
            } else {
                output.stdout
            },
            stderr: if output.timed_out {
                "运行超时。".into()
            } else if output.exceeded {
                "输出超过 64 KB。".into()
            } else {
                output.stderr
            },
            expected_stdout: if case.hidden {
                None
            } else {
                Some(case.expected_stdout.clone())
            },
        });
    }
    let passed = outcomes.iter().filter(|case| case.passed).count();
    Ok(CodeEvaluation {
        stage: "execution".into(),
        error: String::new(),
        passed,
        total: outcomes.len(),
        cases: outcomes,
    })
}

async fn evaluate_python_in_directory(
    source: &str,
    cases: &[ExamCodeCase],
    include_hidden: bool,
    python_exe: &PathBuf,
    directory: &PathBuf,
) -> Result<CodeEvaluation, String> {
    let source_path = directory.join("answer.py");
    std::fs::write(&source_path, source).map_err(|error| format!("无法写入 Python 源码：{error}"))?;
    let mut syntax_check = Command::new(python_exe);
    syntax_check
        .current_dir(directory)
        .args(["-X", "utf8", "-m", "py_compile"])
        .arg(crate::c_runner::normalize_windows_path(&source_path));
    crate::python_lab::apply_python_env_activation(&mut syntax_check, python_exe);
    let checked = execute(syntax_check, None, 10, None).await?;
    if checked.timed_out || checked.exceeded || !checked.exit_ok {
        return Ok(CodeEvaluation {
            stage: "compile".into(),
            error: if checked.timed_out {
                "Python 语法检查超时。".into()
            } else {
                checked.stderr
            },
            passed: 0,
            total: cases
                .iter()
                .filter(|case| include_hidden || !case.hidden)
                .count(),
            cases: Vec::new(),
        });
    }
    let selected = cases
        .iter()
        .filter(|case| include_hidden || !case.hidden)
        .collect::<Vec<_>>();
    let mut outcomes = Vec::new();
    for case in selected {
        let mut run = Command::new(python_exe);
        run.current_dir(directory)
            .args(["-X", "utf8", "-u"])
            .arg(crate::c_runner::normalize_windows_path(&source_path))
            .env("PYTHONIOENCODING", "utf-8");
        crate::python_lab::apply_python_env_activation(&mut run, python_exe);
        let output = execute(run, Some(&case.stdin), 5, Some(INTERPRETED_MEMORY_LIMIT)).await?;
        let passed = output.exit_ok
            && !output.timed_out
            && !output.exceeded
            && normalized_output(&output.stdout) == normalized_output(&case.expected_stdout);
        outcomes.push(CaseOutcome {
            visible: !case.hidden,
            passed,
            stdout: if case.hidden {
                String::new()
            } else {
                output.stdout
            },
            stderr: if output.timed_out {
                "运行超时。".into()
            } else if output.exceeded {
                "输出超过 64 KB。".into()
            } else {
                output.stderr
            },
            expected_stdout: if case.hidden {
                None
            } else {
                Some(case.expected_stdout.clone())
            },
        });
    }
    let passed = outcomes.iter().filter(|case| case.passed).count();
    Ok(CodeEvaluation {
        stage: "execution".into(),
        error: String::new(),
        passed,
        total: outcomes.len(),
        cases: outcomes,
    })
}

async fn evaluate_r_in_directory(
    source: &str,
    cases: &[ExamCodeCase],
    include_hidden: bool,
    rscript_exe: &PathBuf,
    directory: &PathBuf,
) -> Result<CodeEvaluation, String> {
    let source_path = directory.join("answer.R");
    std::fs::write(&source_path, source).map_err(|error| format!("无法写入 R 源码：{error}"))?;
    let mut syntax_check = Command::new(rscript_exe);
    syntax_check
        .current_dir(directory)
        .args(["--vanilla", "-e", "parse(file='answer.R')"]);
    let checked = execute(syntax_check, None, 10, None).await?;
    if checked.timed_out || checked.exceeded || !checked.exit_ok {
        return Ok(CodeEvaluation {
            stage: "compile".into(),
            error: if checked.timed_out {
                "R 语法检查超时。".into()
            } else {
                checked.stderr
            },
            passed: 0,
            total: cases
                .iter()
                .filter(|case| include_hidden || !case.hidden)
                .count(),
            cases: Vec::new(),
        });
    }
    let selected = cases
        .iter()
        .filter(|case| include_hidden || !case.hidden)
        .collect::<Vec<_>>();
    let mut outcomes = Vec::new();
    for case in selected {
        let mut run = Command::new(rscript_exe);
        run.current_dir(directory)
            .args(["--vanilla"])
            .arg(crate::c_runner::normalize_windows_path(&source_path));
        let output = execute(run, Some(&case.stdin), 5, Some(INTERPRETED_MEMORY_LIMIT)).await?;
        let passed = output.exit_ok
            && !output.timed_out
            && !output.exceeded
            && normalized_output(&output.stdout) == normalized_output(&case.expected_stdout);
        outcomes.push(CaseOutcome {
            visible: !case.hidden,
            passed,
            stdout: if case.hidden {
                String::new()
            } else {
                output.stdout
            },
            stderr: if output.timed_out {
                "运行超时。".into()
            } else if output.exceeded {
                "输出超过 64 KB。".into()
            } else {
                output.stderr
            },
            expected_stdout: if case.hidden {
                None
            } else {
                Some(case.expected_stdout.clone())
            },
        });
    }
    let passed = outcomes.iter().filter(|case| case.passed).count();
    Ok(CodeEvaluation {
        stage: "execution".into(),
        error: String::new(),
        passed,
        total: outcomes.len(),
        cases: outcomes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cases() -> Vec<ExamCodeCase> {
        vec![
            ExamCodeCase {
                stdin: "2\n".into(),
                expected_stdout: "4\n".into(),
                hidden: false,
            },
            ExamCodeCase {
                stdin: "3\n".into(),
                expected_stdout: "9\n".into(),
                hidden: true,
            },
        ]
    }

    #[tokio::test]
    async fn compiles_once_and_checks_public_and_hidden_cases() {
        if crate::c_runner::find_c_compiler().is_none() {
            return;
        }
        let source = "#include <stdio.h>\nint main(void){int x; if(scanf(\"%d\",&x)!=1)return 1; printf(\"%d\\n\",x*x);return 0;}";
        let public = evaluate_c(source, &cases(), false).await.unwrap();
        let outcomes = public
            .cases
            .iter()
            .map(|case| (case.passed, &case.stdout, &case.stderr))
            .collect::<Vec<_>>();
        assert_eq!(
            (public.passed, public.total),
            (1, 1),
            "compiler={:?}, stage={}, error={:?}, outcomes={outcomes:?}",
            crate::c_runner::find_c_compiler(),
            public.stage,
            public.error
        );
        let all = evaluate_c(source, &cases(), true).await.unwrap();
        assert_eq!((all.passed, all.total), (2, 2));
        assert!(all.cases[1].expected_stdout.is_none());
    }

    #[tokio::test]
    async fn reports_compile_failure_timeout_and_output_limit() {
        if crate::c_runner::find_c_compiler().is_none() {
            return;
        }
        let invalid = evaluate_c("int main( {", &cases(), false).await.unwrap();
        assert_eq!(invalid.stage, "compile");
        let infinite = evaluate_c("int main(void){while(1){} return 0;}", &cases(), false)
            .await
            .unwrap();
        assert!(infinite.cases[0].stderr.contains("超时"));
        let flood = evaluate_c(
            "#include <stdio.h>\nint main(void){for(int i=0;i<100000;i++)putchar('x');}",
            &cases(),
            false,
        )
        .await
        .unwrap();
        assert!(flood.cases[0].stderr.contains("64 KB"));
    }
}
