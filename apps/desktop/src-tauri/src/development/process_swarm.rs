use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::State;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SwarmProcessNode {
    pub pid: u32,
    pub ppid: u32,
    pub name: String,
    pub exe_path: Option<String>,
    pub memory_bytes: u64,
    pub cpu_percent: f32,
    pub io_read_bps: u64,
    pub io_write_bps: u64,
    pub listen_ports: Vec<u16>,
    pub remote_count: usize,
    pub local_peer_count: usize,
    pub is_seamind_tree: bool,
    pub is_project_match: bool,
    pub is_foreground: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SwarmChannelEdge {
    pub source_pid: u32,
    pub target_pid: u32,
    pub kind: String,     // "loopback"
    pub protocol: String, // "tcp"
    pub port: u16,
    pub count: usize,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SwarmRemoteEndpoint {
    pub pid: u32,
    pub remote_ip: String,
    pub remote_port: u16,
    pub local_port: u16,
    pub protocol: String,
    pub state: String,
    pub count: usize,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProcessSwarmSnapshot {
    pub timestamp_ms: u64,
    pub logical_cores: u32,
    pub total_memory_bytes: u64,
    pub seamind_pid: u32,
    pub foreground_pid: Option<u32>,
    pub processes: Vec<SwarmProcessNode>,
    pub channels: Vec<SwarmChannelEdge>,
    pub remotes: Vec<SwarmRemoteEndpoint>,
}

#[derive(Clone)]
struct PrevProcSample {
    create_100ns: u64,
    cpu_100ns: u64,
    io_read: u64,
    io_write: u64,
    exe_path: Option<String>,
    sampled_at: Instant,
}

#[derive(Default)]
pub struct ProcessSwarmState {
    prev: Arc<Mutex<HashMap<u32, PrevProcSample>>>,
}

#[derive(Clone, Debug)]
struct RawSocketRow {
    pid: u32,
    local_ip: IpAddr,
    local_port: u16,
    remote_ip: IpAddr,
    remote_port: u16,
    protocol: &'static str,
    state: &'static str,
}

fn compute_cpu_percent(prev_100ns: u64, cur_100ns: u64, elapsed_secs: f64) -> f32 {
    if elapsed_secs <= 0.05 || cur_100ns < prev_100ns {
        return 0.0;
    }
    let delta_secs = (cur_100ns - prev_100ns) as f64 / 10_000_000.0;
    ((delta_secs / elapsed_secs) * 100.0).clamp(0.0, 6400.0) as f32
}

fn is_loopback_or_unspecified(ip: IpAddr) -> bool {
    ip.is_loopback() || ip.is_unspecified()
}

/// Pairs local loopback TCP endpoints into deduplicated PID-to-PID communication channels.
fn pair_loopback_tcp_channels(rows: &[RawSocketRow]) -> Vec<SwarmChannelEdge> {
    // Map (local_ip, local_port, remote_ip, remote_port) -> pid for ESTABLISHED sockets
    let mut by_tuple: HashMap<(IpAddr, u16, IpAddr, u16), u32> = HashMap::new();
    let mut listen_by_port: HashMap<u16, u32> = HashMap::new();

    for r in rows {
        if r.protocol != "tcp" {
            continue;
        }
        if r.state == "LISTEN" {
            listen_by_port.entry(r.local_port).or_insert(r.pid);
        } else if r.state == "ESTABLISHED" {
            by_tuple.insert((r.local_ip, r.local_port, r.remote_ip, r.remote_port), r.pid);
        }
    }

    let mut edge_counts: HashMap<(u32, u32, u16), usize> = HashMap::new();
    let mut seen_pair_sockets: HashSet<(u32, u16, u32, u16)> = HashSet::new();

    for r in rows {
        if r.protocol != "tcp" || r.state != "ESTABLISHED" {
            continue;
        }
        if !r.remote_ip.is_loopback() && r.local_ip != r.remote_ip {
            continue;
        }
        let reverse_key = (r.remote_ip, r.remote_port, r.local_ip, r.local_port);
        let peer_pid = by_tuple
            .get(&reverse_key)
            .copied()
            .or_else(|| listen_by_port.get(&r.remote_port).copied());

        let Some(other_pid) = peer_pid else {
            continue;
        };
        if other_pid == r.pid || other_pid == 0 || r.pid == 0 {
            continue;
        }

        // Canonical socket-pair deduplication so A->B and B->A count once as client -> server
        let norm_pair = if r.pid < other_pid {
            (r.pid, r.local_port, other_pid, r.remote_port)
        } else {
            (other_pid, r.remote_port, r.pid, r.local_port)
        };
        if !seen_pair_sockets.insert(norm_pair) {
            continue;
        }

        // Orient arrow toward whichever side holds the listening server port
        let (src, dst, svc_port) = if listen_by_port.get(&r.remote_port) == Some(&other_pid) {
            (r.pid, other_pid, r.remote_port)
        } else if listen_by_port.get(&r.local_port) == Some(&r.pid) {
            (other_pid, r.pid, r.local_port)
        } else if r.local_port > r.remote_port {
            (r.pid, other_pid, r.remote_port)
        } else {
            (other_pid, r.pid, r.local_port)
        };

        *edge_counts.entry((src, dst, svc_port)).or_insert(0) += 1;
    }

    let mut edges: Vec<SwarmChannelEdge> = edge_counts
        .into_iter()
        .map(|((source_pid, target_pid, port), count)| SwarmChannelEdge {
            source_pid,
            target_pid,
            kind: "loopback".to_string(),
            protocol: "tcp".to_string(),
            port,
            count,
        })
        .collect();
    edges.sort_by(|a, b| {
        b.count
            .cmp(&a.count)
            .then_with(|| a.source_pid.cmp(&b.source_pid))
            .then_with(|| a.target_pid.cmp(&b.target_pid))
    });
    edges
}

fn mark_descendants(root_pid: u32, ppid_map: &HashMap<u32, u32>) -> HashSet<u32> {
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for (&pid, &ppid) in ppid_map {
        if pid != ppid {
            children.entry(ppid).or_default().push(pid);
        }
    }
    let mut visited = HashSet::new();
    let mut stack = vec![root_pid];
    while let Some(cur) = stack.pop() {
        if visited.insert(cur) {
            if let Some(kids) = children.get(&cur) {
                stack.extend(kids.iter().copied());
            }
        }
    }
    visited
}

fn is_dev_runtime_name(name_lower: &str) -> bool {
    matches!(
        name_lower,
        "python.exe"
            | "python3.exe"
            | "python"
            | "python3"
            | "node.exe"
            | "node"
            | "bun.exe"
            | "deno.exe"
            | "cargo.exe"
            | "rustc.exe"
            | "rust-analyzer.exe"
            | "clangd.exe"
            | "ruff.exe"
            | "ty.exe"
            | "pylsp.exe"
            | "uv.exe"
            | "postgres.exe"
            | "redis-server.exe"
            | "mongod.exe"
            | "git.exe"
            | "powershell.exe"
            | "pwsh.exe"
            | "cmd.exe"
    )
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::ffi::OsString;
    use std::mem::size_of;
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        GetExtendedTcpTable, GetExtendedUdpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCP6TABLE_OWNER_PID,
        MIB_TCPROW_OWNER_PID, MIB_TCPTABLE_OWNER_PID, MIB_UDP6ROW_OWNER_PID,
        MIB_UDP6TABLE_OWNER_PID, MIB_UDPROW_OWNER_PID, MIB_UDPTABLE_OWNER_PID,
        TCP_TABLE_OWNER_PID_ALL, UDP_TABLE_OWNER_PID,
    };
    use windows_sys::Win32::Networking::WinSock::{AF_INET, AF_INET6};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::ProcessStatus::{
        GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
    };
    use windows_sys::Win32::System::SystemInformation::{
        GetSystemInfo, GlobalMemoryStatusEx, MEMORYSTATUSEX, SYSTEM_INFO,
    };
    use windows_sys::Win32::System::Threading::{
        GetProcessIoCounters, GetProcessTimes, OpenProcess, QueryFullProcessImageNameW,
        TerminateProcess, IO_COUNTERS, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowThreadProcessId,
    };

    pub struct RawProc {
        pub pid: u32,
        pub ppid: u32,
        pub name: String,
        pub create_100ns: u64,
        pub exe_path: Option<String>,
        pub memory_bytes: u64,
        pub cpu_100ns: u64,
        pub io_read: u64,
        pub io_write: u64,
    }

    fn filetime_to_u64(ft: FILETIME) -> u64 {
        ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
    }

    fn tcp_state_label(state: u32) -> &'static str {
        match state {
            1 => "CLOSED",
            2 => "LISTEN",
            3 => "SYN_SENT",
            4 => "SYN_RCVD",
            5 => "ESTABLISHED",
            6 => "FIN_WAIT1",
            7 => "FIN_WAIT2",
            8 => "CLOSE_WAIT",
            9 => "CLOSING",
            10 => "LAST_ACK",
            11 => "TIME_WAIT",
            12 => "DELETE_TCB",
            _ => "UNKNOWN",
        }
    }

    pub fn system_totals() -> (u32, u64) {
        let mut sys_info: SYSTEM_INFO = unsafe { std::mem::zeroed() };
        unsafe { GetSystemInfo(&mut sys_info) };
        let cores = sys_info.dwNumberOfProcessors.max(1);

        let mut mem: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
        mem.dwLength = size_of::<MEMORYSTATUSEX>() as u32;
        let total_mem = if unsafe { GlobalMemoryStatusEx(&mut mem) } != 0 {
            mem.ullTotalPhys
        } else {
            0
        };
        (cores, total_mem)
    }

    pub fn foreground_pid() -> Option<u32> {
        let hwnd = unsafe { GetForegroundWindow() };
        if hwnd.is_null() {
            return None;
        }
        let mut pid: u32 = 0;
        unsafe {
            GetWindowThreadProcessId(hwnd, &mut pid);
        }
        (pid > 0).then_some(pid)
    }

    pub fn collect_processes(
        cached_paths: &HashMap<u32, (u64, Option<String>)>,
    ) -> Vec<RawProc> {
        let snap = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
        if snap == INVALID_HANDLE_VALUE {
            return Vec::new();
        }

        let mut entry: PROCESSENTRY32W = unsafe { std::mem::zeroed() };
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut out = Vec::with_capacity(256);

        let mut ok = unsafe { Process32FirstW(snap, &mut entry) };
        while ok != 0 {
            let pid = entry.th32ProcessID;
            let ppid = entry.th32ParentProcessID;
            let nul_pos = entry
                .szExeFile
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(entry.szExeFile.len());
            let name = OsString::from_wide(&entry.szExeFile[..nul_pos])
                .to_string_lossy()
                .into_owned();

            let mut create_100ns = 0u64;
            let mut exe_path: Option<String> = None;
            let mut memory_bytes = 0u64;
            let mut cpu_100ns = 0u64;
            let mut io_read = 0u64;
            let mut io_write = 0u64;

            if pid > 0 {
                let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
                if !handle.is_null() {
                    let mut create_ft: FILETIME = unsafe { std::mem::zeroed() };
                    let mut exit_ft: FILETIME = unsafe { std::mem::zeroed() };
                    let mut kernel_ft: FILETIME = unsafe { std::mem::zeroed() };
                    let mut user_ft: FILETIME = unsafe { std::mem::zeroed() };
                    if unsafe {
                        GetProcessTimes(
                            handle,
                            &mut create_ft,
                            &mut exit_ft,
                            &mut kernel_ft,
                            &mut user_ft,
                        )
                    } != 0
                    {
                        create_100ns = filetime_to_u64(create_ft);
                        cpu_100ns = filetime_to_u64(kernel_ft) + filetime_to_u64(user_ft);
                    }

                    // Reuse cached full executable path when (pid, create_time) matches (saves ~500 Win32 calls/poll!)
                    if let Some((cached_create, cached_exe)) = cached_paths.get(&pid) {
                        if *cached_create == create_100ns && create_100ns != 0 {
                            exe_path = cached_exe.clone();
                        }
                    }
                    if exe_path.is_none() {
                        let mut path_buf = [0u16; 520];
                        let mut path_len = path_buf.len() as u32;
                        if unsafe {
                            QueryFullProcessImageNameW(
                                handle,
                                0,
                                path_buf.as_mut_ptr(),
                                &mut path_len,
                            )
                        } != 0
                            && path_len > 0
                        {
                            exe_path = Some(
                                OsString::from_wide(&path_buf[..path_len as usize])
                                    .to_string_lossy()
                                    .into_owned(),
                            );
                        }
                    }

                    let mut pmc: PROCESS_MEMORY_COUNTERS = unsafe { std::mem::zeroed() };
                    pmc.cb = size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
                    if unsafe {
                        GetProcessMemoryInfo(
                            handle,
                            &mut pmc,
                            size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
                        )
                    } != 0
                    {
                        memory_bytes = pmc.WorkingSetSize as u64;
                    }

                    let mut io: IO_COUNTERS = unsafe { std::mem::zeroed() };
                    if unsafe { GetProcessIoCounters(handle, &mut io) } != 0 {
                        io_read = io.ReadTransferCount;
                        io_write = io.WriteTransferCount;
                    }

                    unsafe { CloseHandle(handle) };
                }
            }

            if pid > 0 {
                out.push(RawProc {
                    pid,
                    ppid,
                    name,
                    create_100ns,
                    exe_path,
                    memory_bytes,
                    cpu_100ns,
                    io_read,
                    io_write,
                });
            }

            ok = unsafe { Process32NextW(snap, &mut entry) };
        }

        unsafe { CloseHandle(snap) };
        out
    }

    pub fn collect_sockets() -> Vec<RawSocketRow> {
        let mut out = Vec::with_capacity(256);

        // 1) TCP IPv4
        let mut size: u32 = 0;
        unsafe {
            GetExtendedTcpTable(
                std::ptr::null_mut(),
                &mut size,
                0,
                AF_INET as u32,
                TCP_TABLE_OWNER_PID_ALL,
                0,
            );
        }
        if size > 0 {
            let mut buf = vec![0u8; (size as usize) + 64];
            let mut sz = buf.len() as u32;
            let status = unsafe {
                GetExtendedTcpTable(
                    buf.as_mut_ptr().cast(),
                    &mut sz,
                    0,
                    AF_INET as u32,
                    TCP_TABLE_OWNER_PID_ALL,
                    0,
                )
            };
            if status == 0 {
                let table = unsafe { &*(buf.as_ptr() as *const MIB_TCPTABLE_OWNER_PID) };
                let count = table.dwNumEntries as usize;
                let base_ptr = std::ptr::addr_of!(table.table) as *const MIB_TCPROW_OWNER_PID;
                for i in 0..count {
                    let row = unsafe { &*base_ptr.add(i) };
                    let local_ip = IpAddr::V4(Ipv4Addr::from(u32::from_be(row.dwLocalAddr)));
                    let remote_ip = IpAddr::V4(Ipv4Addr::from(u32::from_be(row.dwRemoteAddr)));
                    let local_port = u16::from_be(row.dwLocalPort as u16);
                    let remote_port = u16::from_be(row.dwRemotePort as u16);
                    out.push(RawSocketRow {
                        pid: row.dwOwningPid,
                        local_ip,
                        local_port,
                        remote_ip,
                        remote_port,
                        protocol: "tcp",
                        state: tcp_state_label(row.dwState),
                    });
                }
            }
        }

        // 2) TCP IPv6
        let mut size6: u32 = 0;
        unsafe {
            GetExtendedTcpTable(
                std::ptr::null_mut(),
                &mut size6,
                0,
                AF_INET6 as u32,
                TCP_TABLE_OWNER_PID_ALL,
                0,
            );
        }
        if size6 > 0 {
            let mut buf = vec![0u8; (size6 as usize) + 64];
            let mut sz = buf.len() as u32;
            let status = unsafe {
                GetExtendedTcpTable(
                    buf.as_mut_ptr().cast(),
                    &mut sz,
                    0,
                    AF_INET6 as u32,
                    TCP_TABLE_OWNER_PID_ALL,
                    0,
                )
            };
            if status == 0 {
                let table = unsafe { &*(buf.as_ptr() as *const MIB_TCP6TABLE_OWNER_PID) };
                let count = table.dwNumEntries as usize;
                let base_ptr = std::ptr::addr_of!(table.table) as *const MIB_TCP6ROW_OWNER_PID;
                for i in 0..count {
                    let row = unsafe { &*base_ptr.add(i) };
                    let local_ip = IpAddr::V6(Ipv6Addr::from(row.ucLocalAddr));
                    let remote_ip = IpAddr::V6(Ipv6Addr::from(row.ucRemoteAddr));
                    let local_port = u16::from_be(row.dwLocalPort as u16);
                    let remote_port = u16::from_be(row.dwRemotePort as u16);
                    out.push(RawSocketRow {
                        pid: row.dwOwningPid,
                        local_ip,
                        local_port,
                        remote_ip,
                        remote_port,
                        protocol: "tcp",
                        state: tcp_state_label(row.dwState),
                    });
                }
            }
        }

        // 3) UDP IPv4 listening ports
        let mut usize4: u32 = 0;
        unsafe {
            GetExtendedUdpTable(
                std::ptr::null_mut(),
                &mut usize4,
                0,
                AF_INET as u32,
                UDP_TABLE_OWNER_PID,
                0,
            );
        }
        if usize4 > 0 {
            let mut buf = vec![0u8; (usize4 as usize) + 64];
            let mut sz = buf.len() as u32;
            let status = unsafe {
                GetExtendedUdpTable(
                    buf.as_mut_ptr().cast(),
                    &mut sz,
                    0,
                    AF_INET as u32,
                    UDP_TABLE_OWNER_PID,
                    0,
                )
            };
            if status == 0 {
                let table = unsafe { &*(buf.as_ptr() as *const MIB_UDPTABLE_OWNER_PID) };
                let count = table.dwNumEntries as usize;
                let base_ptr = std::ptr::addr_of!(table.table) as *const MIB_UDPROW_OWNER_PID;
                for i in 0..count {
                    let row = unsafe { &*base_ptr.add(i) };
                    let local_ip = IpAddr::V4(Ipv4Addr::from(u32::from_be(row.dwLocalAddr)));
                    let local_port = u16::from_be(row.dwLocalPort as u16);
                    out.push(RawSocketRow {
                        pid: row.dwOwningPid,
                        local_ip,
                        local_port,
                        remote_ip: IpAddr::V4(Ipv4Addr::UNSPECIFIED),
                        remote_port: 0,
                        protocol: "udp",
                        state: "LISTEN",
                    });
                }
            }
        }

        // 4) UDP IPv6 listening ports
        let mut usize6: u32 = 0;
        unsafe {
            GetExtendedUdpTable(
                std::ptr::null_mut(),
                &mut usize6,
                0,
                AF_INET6 as u32,
                UDP_TABLE_OWNER_PID,
                0,
            );
        }
        if usize6 > 0 {
            let mut buf = vec![0u8; (usize6 as usize) + 64];
            let mut sz = buf.len() as u32;
            let status = unsafe {
                GetExtendedUdpTable(
                    buf.as_mut_ptr().cast(),
                    &mut sz,
                    0,
                    AF_INET6 as u32,
                    UDP_TABLE_OWNER_PID,
                    0,
                )
            };
            if status == 0 {
                let table = unsafe { &*(buf.as_ptr() as *const MIB_UDP6TABLE_OWNER_PID) };
                let count = table.dwNumEntries as usize;
                let base_ptr = std::ptr::addr_of!(table.table) as *const MIB_UDP6ROW_OWNER_PID;
                for i in 0..count {
                    let row = unsafe { &*base_ptr.add(i) };
                    let local_ip = IpAddr::V6(Ipv6Addr::from(row.ucLocalAddr));
                    let local_port = u16::from_be(row.dwLocalPort as u16);
                    out.push(RawSocketRow {
                        pid: row.dwOwningPid,
                        local_ip,
                        local_port,
                        remote_ip: IpAddr::V6(Ipv6Addr::UNSPECIFIED),
                        remote_port: 0,
                        protocol: "udp",
                        state: "LISTEN",
                    });
                }
            }
        }

        out
    }

    pub fn terminate_process(pid: u32) -> Result<(), String> {
        let handle = unsafe { OpenProcess(PROCESS_TERMINATE, 0, pid) };
        if handle.is_null() {
            return Err(format!("无法打开进程 PID {pid}（可能权限不足或进程已退出）"));
        }
        let ok = unsafe { TerminateProcess(handle, 1) };
        unsafe { CloseHandle(handle) };
        if ok == 0 {
            Err(format!("终止进程 PID {pid} 失败"))
        } else {
            Ok(())
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    pub struct RawProc {
        pub pid: u32,
        pub ppid: u32,
        pub name: String,
        pub create_100ns: u64,
        pub exe_path: Option<String>,
        pub memory_bytes: u64,
        pub cpu_100ns: u64,
        pub io_read: u64,
        pub io_write: u64,
    }

    pub fn system_totals() -> (u32, u64) {
        let cores = std::thread::available_parallelism()
            .map(|n| n.get() as u32)
            .unwrap_or(1);
        (cores, 0)
    }

    pub fn foreground_pid() -> Option<u32> {
        None
    }

    pub fn collect_processes(
        _cached_paths: &HashMap<u32, (u64, Option<String>)>,
    ) -> Vec<RawProc> {
        Vec::new()
    }

    pub fn collect_sockets() -> Vec<RawSocketRow> {
        Vec::new()
    }

    pub fn terminate_process(_pid: u32) -> Result<(), String> {
        Err("当前平台暂未启用原生进程终止".into())
    }
}

fn collect_snapshot_sync(
    prev_arc: &Arc<Mutex<HashMap<u32, PrevProcSample>>>,
    project_root: Option<String>,
) -> ProcessSwarmSnapshot {
    let now = Instant::now();
    let timestamp_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let seamind_pid = std::process::id();
    let (logical_cores, total_memory_bytes) = platform::system_totals();
    let foreground_pid = platform::foreground_pid();

    // Snapshot cached exe paths briefly under microsecond lock before Win32 enumeration
    let cached_paths: HashMap<u32, (u64, Option<String>)> = prev_arc
        .lock()
        .map(|map| {
            map.iter()
                .map(|(&pid, s)| (pid, (s.create_100ns, s.exe_path.clone())))
                .collect()
        })
        .unwrap_or_default();

    let raw_procs = platform::collect_processes(&cached_paths);
    let raw_sockets = platform::collect_sockets();

    let ppid_map: HashMap<u32, u32> = raw_procs.iter().map(|p| (p.pid, p.ppid)).collect();
    let seamind_descendants = mark_descendants(seamind_pid, &ppid_map);

    let norm_root = project_root
        .as_deref()
        .map(|s| s.trim().replace('\\', "/").to_lowercase())
        .filter(|s| !s.is_empty());

    // Build listening ports & deduplicated remote endpoints per PID
    let mut listen_ports_by_pid: HashMap<u32, HashSet<u16>> = HashMap::new();
    let mut remote_agg: HashMap<(u32, String, u16, &'static str, &'static str), (u16, usize)> =
        HashMap::new();

    for s in &raw_sockets {
        if s.pid == 0 {
            continue;
        }
        if s.state == "LISTEN" && s.local_port > 0 {
            listen_ports_by_pid
                .entry(s.pid)
                .or_default()
                .insert(s.local_port);
        } else if s.remote_port > 0 && !is_loopback_or_unspecified(s.remote_ip) {
            let key = (
                s.pid,
                s.remote_ip.to_string(),
                s.remote_port,
                s.protocol,
                s.state,
            );
            remote_agg
                .entry(key)
                .and_modify(|e| e.1 += 1)
                .or_insert((s.local_port, 1));
        }
    }

    let channels = pair_loopback_tcp_channels(&raw_sockets);
    let mut local_peer_count_by_pid: HashMap<u32, usize> = HashMap::new();
    for ch in &channels {
        *local_peer_count_by_pid.entry(ch.source_pid).or_insert(0) += 1;
        *local_peer_count_by_pid.entry(ch.target_pid).or_insert(0) += 1;
    }

    let mut remotes: Vec<SwarmRemoteEndpoint> = remote_agg
        .into_iter()
        .map(
            |((pid, remote_ip, remote_port, protocol, state), (local_port, count))| {
                SwarmRemoteEndpoint {
                    pid,
                    remote_ip,
                    remote_port,
                    local_port,
                    protocol: protocol.to_string(),
                    state: state.to_string(),
                    count,
                }
            },
        )
        .collect();
    remotes.sort_by(|a, b| {
        a.pid
            .cmp(&b.pid)
            .then_with(|| b.count.cmp(&a.count))
            .then_with(|| a.remote_ip.cmp(&b.remote_ip))
    });

    let mut remote_count_by_pid: HashMap<u32, usize> = HashMap::new();
    for r in &remotes {
        *remote_count_by_pid.entry(r.pid).or_insert(0) += r.count;
    }

    // Compute CPU% and I/O byte-rate deltas against previous snapshot
    let mut prev_guard = prev_arc.lock().ok();
    let mut next_prev: HashMap<u32, PrevProcSample> = HashMap::with_capacity(raw_procs.len());
    let mut processes: Vec<SwarmProcessNode> = Vec::with_capacity(raw_procs.len());

    for p in raw_procs {
        let mut cpu_percent = 0.0f32;
        let mut io_read_bps = 0u64;
        let mut io_write_bps = 0u64;

        if let Some(ref map) = prev_guard {
            if let Some(old) = map.get(&p.pid) {
                let dt = now.duration_since(old.sampled_at).as_secs_f64();
                if dt > 0.05 {
                    cpu_percent = compute_cpu_percent(old.cpu_100ns, p.cpu_100ns, dt);
                    if p.io_read >= old.io_read {
                        io_read_bps = ((p.io_read - old.io_read) as f64 / dt) as u64;
                    }
                    if p.io_write >= old.io_write {
                        io_write_bps = ((p.io_write - old.io_write) as f64 / dt) as u64;
                    }
                }
            }
        }

        next_prev.insert(
            p.pid,
            PrevProcSample {
                create_100ns: p.create_100ns,
                cpu_100ns: p.cpu_100ns,
                io_read: p.io_read,
                io_write: p.io_write,
                exe_path: p.exe_path.clone(),
                sampled_at: now,
            },
        );

        let mut listen_ports: Vec<u16> = listen_ports_by_pid
            .remove(&p.pid)
            .map(|set| set.into_iter().collect())
            .unwrap_or_default();
        listen_ports.sort_unstable();

        let is_seamind_tree = seamind_descendants.contains(&p.pid);
        let exe_lower = p
            .exe_path
            .as_deref()
            .map(|s| s.replace('\\', "/").to_lowercase());
        let name_lower = p.name.to_lowercase();
        let path_matches_project = match (&norm_root, &exe_lower) {
            (Some(root), Some(exe)) => exe.starts_with(root.as_str()),
            _ => false,
        };
        let is_project_match = path_matches_project
            || is_dev_runtime_name(&name_lower)
            || (!listen_ports.is_empty() && !is_seamind_tree && p.pid > 4);

        processes.push(SwarmProcessNode {
            pid: p.pid,
            ppid: p.ppid,
            name: p.name,
            exe_path: p.exe_path,
            memory_bytes: p.memory_bytes,
            cpu_percent: (cpu_percent * 10.0).round() / 10.0,
            io_read_bps,
            io_write_bps,
            listen_ports,
            remote_count: remote_count_by_pid.get(&p.pid).copied().unwrap_or(0),
            local_peer_count: local_peer_count_by_pid.get(&p.pid).copied().unwrap_or(0),
            is_seamind_tree,
            is_project_match,
            is_foreground: foreground_pid == Some(p.pid),
        });
    }

    if let Some(ref mut map) = prev_guard {
        **map = next_prev;
    }

    ProcessSwarmSnapshot {
        timestamp_ms,
        logical_cores,
        total_memory_bytes,
        seamind_pid,
        foreground_pid,
        processes,
        channels,
        remotes,
    }
}

#[tauri::command]
pub async fn dev_process_swarm_snapshot(
    state: State<'_, ProcessSwarmState>,
    project_root: Option<String>,
) -> Result<ProcessSwarmSnapshot, String> {
    let prev = Arc::clone(&state.prev);
    tauri::async_runtime::spawn_blocking(move || collect_snapshot_sync(&prev, project_root))
        .await
        .map_err(|e| format!("采集进程星图失败：{e}"))
}

#[tauri::command]
pub async fn dev_process_swarm_kill(pid: u32) -> Result<String, String> {
    if pid == 0 || pid == 4 {
        return Err("拒绝终止系统核心进程。".into());
    }
    if pid == std::process::id() {
        return Err("不能终止 Seamind 主进程自身。".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        platform::terminate_process(pid)?;
        Ok(format!("已终止进程 PID {pid}"))
    })
    .await
    .map_err(|e| format!("终止进程任务失败：{e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pairs_loopback_tcp_client_and_server_once_toward_listener() {
        let lo = IpAddr::V4(Ipv4Addr::LOCALHOST);
        let rows = vec![
            RawSocketRow {
                pid: 200,
                local_ip: lo,
                local_port: 8000,
                remote_ip: IpAddr::V4(Ipv4Addr::UNSPECIFIED),
                remote_port: 0,
                protocol: "tcp",
                state: "LISTEN",
            },
            RawSocketRow {
                pid: 100,
                local_ip: lo,
                local_port: 54321,
                remote_ip: lo,
                remote_port: 8000,
                protocol: "tcp",
                state: "ESTABLISHED",
            },
            RawSocketRow {
                pid: 200,
                local_ip: lo,
                local_port: 8000,
                remote_ip: lo,
                remote_port: 54321,
                protocol: "tcp",
                state: "ESTABLISHED",
            },
        ];

        let edges = pair_loopback_tcp_channels(&rows);
        assert_eq!(edges.len(), 1);
        assert_eq!(edges[0].source_pid, 100);
        assert_eq!(edges[0].target_pid, 200);
        assert_eq!(edges[0].port, 8000);
        assert_eq!(edges[0].count, 1);
    }

    #[test]
    fn marks_full_seamind_descendant_tree() {
        let mut ppids = HashMap::new();
        ppids.insert(10, 1);
        ppids.insert(20, 10);
        ppids.insert(30, 20);
        ppids.insert(99, 1);

        let desc = mark_descendants(10, &ppids);
        assert!(desc.contains(&10));
        assert!(desc.contains(&20));
        assert!(desc.contains(&30));
        assert!(!desc.contains(&99));
    }

    #[test]
    fn computes_cpu_percent_across_cores() {
        // 1.5 seconds of CPU time over 1.0 wall second => 150.0%
        let pct = compute_cpu_percent(10_000_000, 25_000_000, 1.0);
        assert!((pct - 150.0).abs() < 0.01);
    }
}
