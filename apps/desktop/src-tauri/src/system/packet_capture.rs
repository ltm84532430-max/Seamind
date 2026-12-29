use base64::Engine;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::process::Command;

const MAX_PCAP_BYTES: usize = 10 * 1024 * 1024; // 10 MB

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureEngineInfo {
    pub id: String,
    pub name: String,
    pub available: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureInterfaceInfo {
    pub index: String,
    pub name: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureEnvironmentReport {
    pub engines: Vec<CaptureEngineInfo>,
    pub preferred_engine: Option<String>,
    pub interfaces: Vec<CaptureInterfaceInfo>,
    pub hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PacketCaptureResult {
    pub ok: bool,
    pub engine: String,
    pub interface_name: String,
    pub pcap_base64: Option<String>,
    pub byte_length: usize,
    pub message: String,
}

#[cfg(target_os = "windows")]
fn configure_hidden(cmd: &mut Command) {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(target_os = "windows"))]
fn configure_hidden(_cmd: &mut Command) {}

fn find_executable(candidates: &[&str], extra_paths: &[&str]) -> Option<PathBuf> {
    for p in extra_paths {
        let path = Path::new(p);
        if path.is_file() {
            return Some(path.to_path_buf());
        }
    }
    let path_env = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_env) {
        for bin in candidates {
            let full = dir.join(bin);
            if full.is_file() {
                return Some(full);
            }
        }
    }
    None
}

async fn probe_version(path: &Path, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new(path);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_hidden(&mut cmd);
    let out = tokio::time::timeout(std::time::Duration::from_secs(3), cmd.output())
        .await
        .ok()?
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let first = text
        .lines()
        .find(|l| !l.trim().is_empty())
        .map(|l| l.trim().to_string());
    if first.is_some() {
        return first;
    }
    let err = String::from_utf8_lossy(&out.stderr);
    err.lines()
        .find(|l| !l.trim().is_empty())
        .map(|l| l.trim().to_string())
}

async fn list_interfaces_from_cli(path: &Path) -> Vec<CaptureInterfaceInfo> {
    let mut cmd = Command::new(path);
    cmd.arg("-D")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_hidden(&mut cmd);
    let Ok(Ok(out)) =
        tokio::time::timeout(std::time::Duration::from_secs(4), cmd.output()).await
    else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&out.stdout);
    let mut list = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        let Some((idx_raw, rest)) = trimmed.split_once('.') else {
            continue;
        };
        let idx = idx_raw.trim();
        if idx.is_empty() || !idx.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let rest = rest.trim();
        let (name, desc) = if let Some(open) = rest.find('(') {
            let n = rest[..open].trim().to_string();
            let d = rest[open + 1..]
                .trim_end_matches(')')
                .trim()
                .to_string();
            (n, d)
        } else {
            (rest.to_string(), rest.to_string())
        };
        list.push(CaptureInterfaceInfo {
            index: idx.to_string(),
            name,
            description: desc,
        });
    }
    list
}

fn sanitize_bpf_filter(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    if trimmed.len() > 160 {
        return Err("BPF 抓包过滤器过长（最多 160 字符）。".to_string());
    }
    let valid = trimmed.chars().all(|c| {
        c.is_ascii_alphanumeric()
            || matches!(
                c,
                ' ' | '.' | ':' | '-' | '_' | '/' | '(' | ')' | '!' | '=' | '<' | '>' | '&' | '|'
            )
    });
    if !valid {
        return Err("BPF 抓包过滤器包含非法字符。".to_string());
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub async fn cs408_detect_capture_tools() -> Result<CaptureEnvironmentReport, String> {
    let tshark_path = find_executable(
        &["tshark.exe", "tshark"],
        &[
            r"C:\Program Files\Wireshark\tshark.exe",
            r"C:\Program Files (x86)\Wireshark\tshark.exe",
            "/usr/bin/tshark",
            "/usr/local/bin/tshark",
            "/opt/homebrew/bin/tshark",
        ],
    );
    let dumpcap_path = find_executable(
        &["dumpcap.exe", "dumpcap"],
        &[
            r"C:\Program Files\Wireshark\dumpcap.exe",
            r"C:\Program Files (x86)\Wireshark\dumpcap.exe",
            "/usr/bin/dumpcap",
            "/usr/local/bin/dumpcap",
            "/opt/homebrew/bin/dumpcap",
        ],
    );
    let tcpdump_path = find_executable(
        &["tcpdump.exe", "tcpdump", "windump.exe"],
        &["/usr/sbin/tcpdump", "/usr/bin/tcpdump"],
    );
    let pktmon_path = find_executable(
        &["pktmon.exe"],
        &[r"C:\Windows\System32\pktmon.exe"],
    );

    let tshark_ver = match &tshark_path {
        Some(p) => probe_version(p, &["--version"]).await,
        None => None,
    };
    let dumpcap_ver = match &dumpcap_path {
        Some(p) => probe_version(p, &["--version"]).await,
        None => None,
    };
    let tcpdump_ver = match &tcpdump_path {
        Some(p) => probe_version(p, &["--version"]).await,
        None => None,
    };

    let mut interfaces = Vec::new();
    let mut preferred_engine = None;

    if let Some(p) = &dumpcap_path {
        preferred_engine = Some("dumpcap".to_string());
        interfaces = list_interfaces_from_cli(p).await;
    } else if let Some(p) = &tshark_path {
        preferred_engine = Some("tshark".to_string());
        interfaces = list_interfaces_from_cli(p).await;
    } else if tcpdump_path.is_some() {
        preferred_engine = Some("tcpdump".to_string());
    }

    let engines = vec![
        CaptureEngineInfo {
            id: "tshark".to_string(),
            name: "Wireshark tshark".to_string(),
            available: tshark_path.is_some(),
            path: tshark_path.map(|p| p.to_string_lossy().to_string()),
            version: tshark_ver,
            note: "开源 Wireshark 命令行协议分析引擎（推荐，支持 Npcap 实时抓取与全协议解析）".to_string(),
        },
        CaptureEngineInfo {
            id: "dumpcap".to_string(),
            name: "Wireshark dumpcap".to_string(),
            available: dumpcap_path.is_some(),
            path: dumpcap_path.map(|p| p.to_string_lossy().to_string()),
            version: dumpcap_ver,
            note: "Wireshark 高性能轻量抓包核心，直接输出标准 libpcap .pcap 文件".to_string(),
        },
        CaptureEngineInfo {
            id: "tcpdump".to_string(),
            name: "tcpdump / WinDump".to_string(),
            available: tcpdump_path.is_some(),
            path: tcpdump_path.map(|p| p.to_string_lossy().to_string()),
            version: tcpdump_ver,
            note: "经典 Unix/BSD 开源抓包工具，支持 BPF 过滤器输出标准 .pcap".to_string(),
        },
        CaptureEngineInfo {
            id: "pktmon".to_string(),
            name: "Windows PktMon".to_string(),
            available: pktmon_path.is_some(),
            path: pktmon_path.as_ref().map(|p| p.to_string_lossy().to_string()),
            version: pktmon_path.as_ref().map(|_| "Windows 内置网络监视器".to_string()),
            note: "系统内置抓包工具（需管理员权限，导出 .pcapng 后可在本界面直接导入解剖）".to_string(),
        },
    ];

    let hint = if preferred_engine.is_some() {
        if interfaces.is_empty() {
            "已检测到开源抓包引擎，但未枚举到网卡接口（请确认已安装 Npcap 或具备抓包权限）。".to_string()
        } else {
            format!(
                "已就绪：检测到 {} 个本机网卡接口，可直接实时抓包，或导入任意 .pcap/.pcapng 文件。",
                interfaces.len()
            )
        }
    } else {
        "未检测到本机 Wireshark (tshark/dumpcap) 或 tcpdump；可直接使用内置 408 真实二进制抓包样本与本地 .pcap/.pcapng 导入分析，安装 Wireshark + Npcap 后自动解锁实时网卡抓包。".to_string()
    };

    Ok(CaptureEnvironmentReport {
        engines,
        preferred_engine,
        interfaces,
        hint,
    })
}

#[tauri::command]
pub async fn cs408_run_packet_capture(
    interface_id: String,
    duration_secs: Option<u32>,
    max_packets: Option<u32>,
    bpf_filter: Option<String>,
) -> Result<PacketCaptureResult, String> {
    let iface = interface_id.trim();
    if iface.is_empty() || iface.len() > 120 {
        return Err("请选择有效的抓包网卡接口。".to_string());
    }
    let duration = duration_secs.unwrap_or(5).clamp(1, 15);
    let count = max_packets.unwrap_or(40).clamp(1, 200);
    let filter = sanitize_bpf_filter(bpf_filter.as_deref().unwrap_or(""))?;

    let dumpcap_path = find_executable(
        &["dumpcap.exe", "dumpcap"],
        &[
            r"C:\Program Files\Wireshark\dumpcap.exe",
            r"C:\Program Files (x86)\Wireshark\dumpcap.exe",
            "/usr/bin/dumpcap",
            "/usr/local/bin/dumpcap",
            "/opt/homebrew/bin/dumpcap",
        ],
    );
    let tshark_path = find_executable(
        &["tshark.exe", "tshark"],
        &[
            r"C:\Program Files\Wireshark\tshark.exe",
            r"C:\Program Files (x86)\Wireshark\tshark.exe",
            "/usr/bin/tshark",
            "/usr/local/bin/tshark",
            "/opt/homebrew/bin/tshark",
        ],
    );

    let (engine_name, exe_path, is_dumpcap) = if let Some(p) = dumpcap_path {
        ("dumpcap".to_string(), p, true)
    } else if let Some(p) = tshark_path {
        ("tshark".to_string(), p, false)
    } else {
        return Ok(PacketCaptureResult {
            ok: false,
            engine: "none".to_string(),
            interface_name: iface.to_string(),
            pcap_base64: None,
            byte_length: 0,
            message: "本机未安装 Wireshark (tshark/dumpcap)，请先安装 Wireshark + Npcap 或直接导入本地 .pcap 文件。".to_string(),
        });
    };

    let tmp_path = std::env::temp_dir().join(format!(
        "seamind-cs408-{}.pcap",
        uuid::Uuid::new_v4()
    ));

    let mut cmd = Command::new(&exe_path);
    cmd.arg("-i")
        .arg(iface)
        .arg("-c")
        .arg(count.to_string())
        .arg("-a")
        .arg(format!("duration:{duration}"));
    if is_dumpcap {
        cmd.arg("-P"); // standard libpcap format
    } else {
        cmd.arg("-F").arg("pcap");
    }
    if !filter.is_empty() {
        cmd.arg("-f").arg(&filter);
    }
    cmd.arg("-w")
        .arg(&tmp_path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_hidden(&mut cmd);

    let timeout_dur = std::time::Duration::from_secs(u64::from(duration) + 6);
    let output = tokio::time::timeout(timeout_dur, cmd.output())
        .await
        .map_err(|_| "抓包进程超时未退出。".to_string())?
        .map_err(|e| format!("无法启动 {engine_name}：{e}"))?;

    let bytes = std::fs::read(&tmp_path).unwrap_or_default();
    let _ = std::fs::remove_file(&tmp_path);

    if bytes.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Ok(PacketCaptureResult {
            ok: false,
            engine: engine_name,
            interface_name: iface.to_string(),
            pcap_base64: None,
            byte_length: 0,
            message: if stderr.is_empty() {
                "在指定时长内未捕获到任何数据包（可放宽 BPF 过滤器或切换活跃网卡）。".to_string()
            } else {
                format!("抓包未捕获到数据：{stderr}")
            },
        });
    }

    if bytes.len() > MAX_PCAP_BYTES {
        return Err("捕获结果超过 10 MB 限制，请减少抓包数量。".to_string());
    }

    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(PacketCaptureResult {
        ok: true,
        engine: engine_name,
        interface_name: iface.to_string(),
        pcap_base64: Some(b64),
        byte_length: bytes.len(),
        message: format!("成功捕获 {} 字节标准 libpcap 数据流。", bytes.len()),
    })
}
