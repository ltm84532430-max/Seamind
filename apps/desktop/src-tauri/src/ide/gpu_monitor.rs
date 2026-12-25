use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::ffi::{c_char, c_uint, c_void, CStr};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

const NVML_SUCCESS: c_uint = 0;
const NVML_ERROR_INSUFFICIENT_SIZE: c_uint = 7;
const NVML_TEMPERATURE_GPU: c_uint = 0;
const NVML_CLOCK_GRAPHICS: c_uint = 0;
const NVML_CLOCK_MEM: c_uint = 2;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGpuHostMetrics {
    pub cpu_percent: f64,
    pub logical_cores: u32,
    pub memory_total_bytes: u64,
    pub memory_used_bytes: u64,
    pub memory_percent: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGpuDeviceMetrics {
    pub index: u32,
    pub name: String,
    pub uuid: String,
    pub pci_bus_id: String,
    pub memory_total_bytes: u64,
    pub memory_used_bytes: u64,
    pub memory_free_bytes: u64,
    pub memory_percent: f64,
    pub gpu_util_percent: Option<u32>,
    pub mem_util_percent: Option<u32>,
    pub temperature_c: Option<u32>,
    pub fan_speed_percent: Option<u32>,
    pub power_draw_w: Option<f64>,
    pub power_limit_w: Option<f64>,
    pub pstate: Option<String>,
    pub graphics_clock_mhz: Option<u32>,
    pub mem_clock_mhz: Option<u32>,
    pub compute_process_count: usize,
    pub graphics_process_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGpuProcessItem {
    pub gpu_index: u32,
    pub pid: u32,
    pub ppid: u32,
    pub name: String,
    pub parent_name: Option<String>,
    pub exe_path: Option<String>,
    /// "C" (compute), "G" (graphics), or "C+G"
    pub context_type: String,
    /// None when Windows WDDM reports NVML_VALUE_NOT_AVAILABLE
    pub gpu_memory_bytes: Option<u64>,
    pub gpu_sm_percent: Option<u32>,
    pub gpu_mem_percent: Option<u32>,
    pub host_memory_bytes: u64,
    pub is_seamind_tree: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeGpuSnapshot {
    pub timestamp_ms: u64,
    pub nvml_available: bool,
    pub nvml_error: Option<String>,
    pub driver_version: Option<String>,
    pub cuda_version: Option<String>,
    pub seamind_pid: u32,
    pub host: IdeGpuHostMetrics,
    pub devices: Vec<IdeGpuDeviceMetrics>,
    pub processes: Vec<IdeGpuProcessItem>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn format_cuda_version(raw: i32) -> Option<String> {
    if raw <= 0 {
        return None;
    }
    let major = raw / 1000;
    let minor = (raw % 1000) / 10;
    Some(format!("{major}.{minor}"))
}

fn normalize_nvml_vram(raw: u64) -> Option<u64> {
    // NVML returns u64::MAX (or >= 0xFFFF_FFFF_FFFF_0000) when per-process VRAM is N/A on Windows WDDM
    if raw == 0 || raw >= (u64::MAX - 4096) {
        None
    } else {
        Some(raw)
    }
}

fn c_buf_to_string(buf: &[c_char]) -> String {
    let bytes: Vec<u8> = buf
        .iter()
        .take_while(|&&c| c != 0)
        .map(|&c| c as u8)
        .collect();
    String::from_utf8_lossy(&bytes).trim().to_string()
}

// ── Native NVML Dynamic Loader (Zero extra crates, <1ms per poll) ───────────

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct NvmlMemory {
    total: u64,
    free: u64,
    used: u64,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct NvmlUtilization {
    gpu: c_uint,
    memory: c_uint,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct NvmlPciInfo {
    bus_id_legacy: [c_char; 16],
    domain: c_uint,
    bus: c_uint,
    device: c_uint,
    pci_device_id: c_uint,
    pci_sub_system_id: c_uint,
    bus_id: [c_char; 32],
}

impl Default for NvmlPciInfo {
    fn default() -> Self {
        Self {
            bus_id_legacy: [0; 16],
            domain: 0,
            bus: 0,
            device: 0,
            pci_device_id: 0,
            pci_sub_system_id: 0,
            bus_id: [0; 32],
        }
    }
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct NvmlProcessInfoV2 {
    pid: c_uint,
    used_gpu_memory: u64,
    gpu_instance_id: c_uint,
    compute_instance_id: c_uint,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct NvmlProcessInfoV1 {
    pid: c_uint,
    used_gpu_memory: u64,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct NvmlProcessUtilizationSample {
    pid: c_uint,
    time_stamp: u64,
    sm_util: c_uint,
    mem_util: c_uint,
    enc_util: c_uint,
    dec_util: c_uint,
}

type NvmlDeviceHandle = *mut c_void;

type FnInit = unsafe extern "C" fn() -> c_uint;
type FnSystemGetDriverVersion = unsafe extern "C" fn(*mut c_char, c_uint) -> c_uint;
type FnSystemGetCudaDriverVersion = unsafe extern "C" fn(*mut i32) -> c_uint;
type FnDeviceGetCount = unsafe extern "C" fn(*mut c_uint) -> c_uint;
type FnDeviceGetHandleByIndex = unsafe extern "C" fn(c_uint, *mut NvmlDeviceHandle) -> c_uint;
type FnDeviceGetStr = unsafe extern "C" fn(NvmlDeviceHandle, *mut c_char, c_uint) -> c_uint;
type FnDeviceGetPciInfo = unsafe extern "C" fn(NvmlDeviceHandle, *mut NvmlPciInfo) -> c_uint;
type FnDeviceGetMemoryInfo = unsafe extern "C" fn(NvmlDeviceHandle, *mut NvmlMemory) -> c_uint;
type FnDeviceGetUtilizationRates =
    unsafe extern "C" fn(NvmlDeviceHandle, *mut NvmlUtilization) -> c_uint;
type FnDeviceGetTemperature =
    unsafe extern "C" fn(NvmlDeviceHandle, c_uint, *mut c_uint) -> c_uint;
type FnDeviceGetU32 = unsafe extern "C" fn(NvmlDeviceHandle, *mut c_uint) -> c_uint;
type FnDeviceGetClockInfo =
    unsafe extern "C" fn(NvmlDeviceHandle, c_uint, *mut c_uint) -> c_uint;
type FnDeviceGetProcessesV2 =
    unsafe extern "C" fn(NvmlDeviceHandle, *mut c_uint, *mut NvmlProcessInfoV2) -> c_uint;
type FnDeviceGetProcessesV1 =
    unsafe extern "C" fn(NvmlDeviceHandle, *mut c_uint, *mut NvmlProcessInfoV1) -> c_uint;
type FnDeviceGetProcessUtilization = unsafe extern "C" fn(
    NvmlDeviceHandle,
    *mut NvmlProcessUtilizationSample,
    *mut c_uint,
    u64,
) -> c_uint;

struct NvmlApi {
    driver_version: Option<FnSystemGetDriverVersion>,
    cuda_version: Option<FnSystemGetCudaDriverVersion>,
    device_count: FnDeviceGetCount,
    device_handle: FnDeviceGetHandleByIndex,
    device_name: Option<FnDeviceGetStr>,
    device_uuid: Option<FnDeviceGetStr>,
    device_pci_info: Option<FnDeviceGetPciInfo>,
    device_memory: Option<FnDeviceGetMemoryInfo>,
    device_util: Option<FnDeviceGetUtilizationRates>,
    device_temp: Option<FnDeviceGetTemperature>,
    device_fan: Option<FnDeviceGetU32>,
    device_power: Option<FnDeviceGetU32>,
    device_power_limit: Option<FnDeviceGetU32>,
    device_pstate: Option<FnDeviceGetU32>,
    device_clock: Option<FnDeviceGetClockInfo>,
    compute_procs_v2: Option<FnDeviceGetProcessesV2>,
    compute_procs_v1: Option<FnDeviceGetProcessesV1>,
    graphics_procs_v2: Option<FnDeviceGetProcessesV2>,
    graphics_procs_v1: Option<FnDeviceGetProcessesV1>,
    process_util: Option<FnDeviceGetProcessUtilization>,
}

// Function pointers loaded from a permanently-loaded OS shared library are thread-safe to share.
unsafe impl Send for NvmlApi {}
unsafe impl Sync for NvmlApi {}

static NVML_STATE: OnceLock<Result<NvmlApi, String>> = OnceLock::new();
static LAST_PROC_UTIL_TS: OnceLock<Mutex<HashMap<u32, u64>>> = OnceLock::new();

#[cfg(windows)]
fn load_nvml_api() -> Result<NvmlApi, String> {
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

    unsafe fn sym<T: Copy>(
        module: windows_sys::Win32::Foundation::HMODULE,
        name: &[u8],
    ) -> Option<T> {
        let ptr = GetProcAddress(module, name.as_ptr())?;
        Some(std::mem::transmute_copy(&ptr))
    }

    let candidates: [&str; 2] = ["C:\\Windows\\System32\\nvml.dll", "nvml.dll"];
    let mut handle = std::ptr::null_mut();
    for path in candidates {
        let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
        handle = unsafe { LoadLibraryW(wide.as_ptr()) };
        if !handle.is_null() {
            break;
        }
    }
    if handle.is_null() {
        return Err("未检测到 NVIDIA NVML 驱动库（无 NVIDIA GPU 或未安装驱动）。".to_string());
    }

    unsafe {
        let init: FnInit = sym(handle, b"nvmlInit_v2\0")
            .or_else(|| sym(handle, b"nvmlInit\0"))
            .ok_or_else(|| "nvml.dll 缺少 nvmlInit 入口。".to_string())?;
        let rc = init();
        if rc != NVML_SUCCESS {
            return Err(format!("NVML 初始化失败（状态码 {rc}）。"));
        }

        let device_count: FnDeviceGetCount = sym(handle, b"nvmlDeviceGetCount_v2\0")
            .or_else(|| sym(handle, b"nvmlDeviceGetCount\0"))
            .ok_or_else(|| "nvml.dll 缺少 nvmlDeviceGetCount。".to_string())?;
        let device_handle: FnDeviceGetHandleByIndex =
            sym(handle, b"nvmlDeviceGetHandleByIndex_v2\0")
                .or_else(|| sym(handle, b"nvmlDeviceGetHandleByIndex\0"))
                .ok_or_else(|| "nvml.dll 缺少 nvmlDeviceGetHandleByIndex。".to_string())?;

        Ok(NvmlApi {
            driver_version: sym(handle, b"nvmlSystemGetDriverVersion\0"),
            cuda_version: sym(handle, b"nvmlSystemGetCudaDriverVersion_v2\0")
                .or_else(|| sym(handle, b"nvmlSystemGetCudaDriverVersion\0")),
            device_count,
            device_handle,
            device_name: sym(handle, b"nvmlDeviceGetName\0"),
            device_uuid: sym(handle, b"nvmlDeviceGetUUID\0"),
            device_pci_info: sym(handle, b"nvmlDeviceGetPciInfo_v3\0")
                .or_else(|| sym(handle, b"nvmlDeviceGetPciInfo_v2\0")),
            device_memory: sym(handle, b"nvmlDeviceGetMemoryInfo\0"),
            device_util: sym(handle, b"nvmlDeviceGetUtilizationRates\0"),
            device_temp: sym(handle, b"nvmlDeviceGetTemperature\0"),
            device_fan: sym(handle, b"nvmlDeviceGetFanSpeed\0"),
            device_power: sym(handle, b"nvmlDeviceGetPowerUsage\0"),
            device_power_limit: sym(handle, b"nvmlDeviceGetEnforcedPowerLimit\0")
                .or_else(|| sym(handle, b"nvmlDeviceGetPowerManagementLimit\0")),
            device_pstate: sym(handle, b"nvmlDeviceGetPerformanceState\0"),
            device_clock: sym(handle, b"nvmlDeviceGetClockInfo\0"),
            compute_procs_v2: sym(handle, b"nvmlDeviceGetComputeRunningProcesses_v3\0")
                .or_else(|| sym(handle, b"nvmlDeviceGetComputeRunningProcesses_v2\0")),
            compute_procs_v1: sym(handle, b"nvmlDeviceGetComputeRunningProcesses\0"),
            graphics_procs_v2: sym(handle, b"nvmlDeviceGetGraphicsRunningProcesses_v3\0")
                .or_else(|| sym(handle, b"nvmlDeviceGetGraphicsRunningProcesses_v2\0")),
            graphics_procs_v1: sym(handle, b"nvmlDeviceGetGraphicsRunningProcesses\0"),
            process_util: sym(handle, b"nvmlDeviceGetProcessUtilization\0"),
        })
    }
}

#[cfg(not(windows))]
fn load_nvml_api() -> Result<NvmlApi, String> {
    Err("当前平台暂未启用直连 NVML 采集。".to_string())
}

fn query_nvml_proc_list(
    dev: NvmlDeviceHandle,
    v2: Option<FnDeviceGetProcessesV2>,
    v1: Option<FnDeviceGetProcessesV1>,
) -> Vec<(u32, Option<u64>)> {
    if let Some(f) = v2 {
        let mut count: c_uint = 0;
        let rc = unsafe { f(dev, &mut count, std::ptr::null_mut()) };
        if rc == NVML_ERROR_INSUFFICIENT_SIZE && count > 0 {
            let mut cap = count.saturating_add(16).min(512);
            let mut buf = vec![NvmlProcessInfoV2::default(); cap as usize];
            let rc2 = unsafe { f(dev, &mut cap, buf.as_mut_ptr()) };
            if rc2 == NVML_SUCCESS {
                buf.truncate(cap as usize);
                return buf
                    .into_iter()
                    .map(|p| (p.pid, normalize_nvml_vram(p.used_gpu_memory)))
                    .collect();
            }
        }
        return Vec::new();
    }
    if let Some(f) = v1 {
        let mut count: c_uint = 0;
        let rc = unsafe { f(dev, &mut count, std::ptr::null_mut()) };
        if rc == NVML_ERROR_INSUFFICIENT_SIZE && count > 0 {
            let mut cap = count.saturating_add(16).min(512);
            let mut buf = vec![NvmlProcessInfoV1::default(); cap as usize];
            let rc2 = unsafe { f(dev, &mut cap, buf.as_mut_ptr()) };
            if rc2 == NVML_SUCCESS {
                buf.truncate(cap as usize);
                return buf
                    .into_iter()
                    .map(|p| (p.pid, normalize_nvml_vram(p.used_gpu_memory)))
                    .collect();
            }
        }
    }
    Vec::new()
}

fn query_nvml_proc_util(
    gpu_idx: u32,
    dev: NvmlDeviceHandle,
    f: Option<FnDeviceGetProcessUtilization>,
) -> HashMap<u32, (u32, u32)> {
    let Some(func) = f else {
        return HashMap::new();
    };
    let ts_store = LAST_PROC_UTIL_TS.get_or_init(|| Mutex::new(HashMap::new()));
    let last_ts = ts_store
        .lock()
        .ok()
        .and_then(|m| m.get(&gpu_idx).copied())
        .unwrap_or(0);

    let mut count: c_uint = 0;
    let rc = unsafe { func(dev, std::ptr::null_mut(), &mut count, last_ts) };
    if (rc != NVML_ERROR_INSUFFICIENT_SIZE && rc != NVML_SUCCESS) || count == 0 {
        return HashMap::new();
    }
    let mut cap = count.saturating_add(16).min(512);
    let mut samples = vec![NvmlProcessUtilizationSample::default(); cap as usize];
    let rc2 = unsafe { func(dev, samples.as_mut_ptr(), &mut cap, last_ts) };
    if rc2 != NVML_SUCCESS {
        return HashMap::new();
    }
    samples.truncate(cap as usize);

    let mut newest_ts = last_ts;
    let mut out: HashMap<u32, (u32, u32)> = HashMap::new();
    for s in samples {
        if s.time_stamp > newest_ts {
            newest_ts = s.time_stamp;
        }
        let sm = if s.sm_util <= 100 { s.sm_util } else { 0 };
        let mem = if s.mem_util <= 100 { s.mem_util } else { 0 };
        out.entry(s.pid)
            .and_modify(|cur| {
                cur.0 = cur.0.max(sm);
                cur.1 = cur.1.max(mem);
            })
            .or_insert((sm, mem));
    }
    if newest_ts > last_ts {
        if let Ok(mut guard) = ts_store.lock() {
            guard.insert(gpu_idx, newest_ts);
        }
    }
    out
}

// ── Host CPU, RAM & Process Enrichment (Win32) ──────────────────────────────

#[derive(Default)]
struct PrevHostCpu {
    idle: u64,
    kernel: u64,
    user: u64,
}

static PREV_HOST_CPU: OnceLock<Mutex<PrevHostCpu>> = OnceLock::new();

#[derive(Default, Clone)]
struct HostProcMeta {
    ppid: u32,
    name: String,
    exe_path: Option<String>,
    host_memory_bytes: u64,
}

#[cfg(windows)]
fn collect_host_metrics() -> IdeGpuHostMetrics {
    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::System::SystemInformation::{
        GlobalMemoryStatusEx, MEMORYSTATUSEX,
    };
    use windows_sys::Win32::System::Threading::GetSystemTimes;

    let logical_cores = std::thread::available_parallelism()
        .map(|n| n.get() as u32)
        .unwrap_or(1);

    let mut mem_total = 0u64;
    let mut mem_used = 0u64;
    let mut mem_pct = 0.0f64;
    unsafe {
        let mut status: MEMORYSTATUSEX = std::mem::zeroed();
        status.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        if GlobalMemoryStatusEx(&mut status) != 0 {
            mem_total = status.ullTotalPhys;
            mem_used = status.ullTotalPhys.saturating_sub(status.ullAvailPhys);
            if mem_total > 0 {
                mem_pct = ((mem_used as f64 / mem_total as f64) * 1000.0).round() / 10.0;
            }
        }
    }

    let mut cpu_pct = 0.0f64;
    let ft_to_u64 = |ft: FILETIME| -> u64 { ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64) };
    unsafe {
        let mut idle: FILETIME = std::mem::zeroed();
        let mut kernel: FILETIME = std::mem::zeroed();
        let mut user: FILETIME = std::mem::zeroed();
        if GetSystemTimes(&mut idle, &mut kernel, &mut user) != 0 {
            let cur_idle = ft_to_u64(idle);
            let cur_kernel = ft_to_u64(kernel);
            let cur_user = ft_to_u64(user);
            let store = PREV_HOST_CPU.get_or_init(|| Mutex::new(PrevHostCpu::default()));
            if let Ok(mut prev) = store.lock() {
                if prev.kernel > 0 || prev.user > 0 {
                    let d_idle = cur_idle.saturating_sub(prev.idle);
                    let d_kernel = cur_kernel.saturating_sub(prev.kernel);
                    let d_user = cur_user.saturating_sub(prev.user);
                    let total = d_kernel.saturating_add(d_user);
                    if total > 0 {
                        let busy = total.saturating_sub(d_idle);
                        cpu_pct = ((busy as f64 / total as f64) * 1000.0).round() / 10.0;
                    }
                }
                prev.idle = cur_idle;
                prev.kernel = cur_kernel;
                prev.user = cur_user;
            }
        }
    }

    IdeGpuHostMetrics {
        cpu_percent: cpu_pct.clamp(0.0, 100.0),
        logical_cores,
        memory_total_bytes: mem_total,
        memory_used_bytes: mem_used,
        memory_percent: mem_pct.clamp(0.0, 100.0),
    }
}

#[cfg(not(windows))]
fn collect_host_metrics() -> IdeGpuHostMetrics {
    IdeGpuHostMetrics {
        cpu_percent: 0.0,
        logical_cores: std::thread::available_parallelism()
            .map(|n| n.get() as u32)
            .unwrap_or(1),
        memory_total_bytes: 0,
        memory_used_bytes: 0,
        memory_percent: 0.0,
    }
}

#[cfg(windows)]
fn collect_host_process_table(target_pids: &HashSet<u32>) -> HashMap<u32, HostProcMeta> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::ProcessStatus::{
        K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    let mut table: HashMap<u32, HostProcMeta> = HashMap::new();
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return table;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        if Process32FirstW(snap, &mut entry) != 0 {
            loop {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                table.insert(
                    entry.th32ProcessID,
                    HostProcMeta {
                        ppid: entry.th32ParentProcessID,
                        name,
                        exe_path: None,
                        host_memory_bytes: 0,
                    },
                );
                if Process32NextW(snap, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snap);

        for &pid in target_pids {
            if pid <= 4 {
                continue;
            }
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                continue;
            }
            if let Some(meta) = table.get_mut(&pid) {
                let mut pmc: PROCESS_MEMORY_COUNTERS = std::mem::zeroed();
                pmc.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
                if K32GetProcessMemoryInfo(h, &mut pmc, pmc.cb) != 0 {
                    meta.host_memory_bytes = pmc.WorkingSetSize as u64;
                }
                let mut buf = [0u16; 1024];
                let mut size = buf.len() as u32;
                if QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut size) != 0 && size > 0 {
                    meta.exe_path = Some(String::from_utf16_lossy(&buf[..size as usize]));
                }
            }
            CloseHandle(h);
        }
    }
    table
}

#[cfg(not(windows))]
fn collect_host_process_table(_target_pids: &HashSet<u32>) -> HashMap<u32, HostProcMeta> {
    HashMap::new()
}

fn compute_seamind_descendants(seamind_pid: u32, table: &HashMap<u32, HostProcMeta>) -> HashSet<u32> {
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for (&pid, meta) in table {
        if meta.ppid != pid {
            children.entry(meta.ppid).or_default().push(pid);
        }
    }
    let mut tree = HashSet::new();
    let mut stack = vec![seamind_pid];
    while let Some(cur) = stack.pop() {
        if !tree.insert(cur) {
            continue;
        }
        if let Some(kids) = children.get(&cur) {
            for &kid in kids {
                stack.push(kid);
            }
        }
    }
    tree
}

pub fn collect_gpu_snapshot() -> IdeGpuSnapshot {
    let seamind_pid = std::process::id();
    let host = collect_host_metrics();
    let nvml = NVML_STATE.get_or_init(load_nvml_api);

    let api = match nvml {
        Ok(api) => api,
        Err(err) => {
            return IdeGpuSnapshot {
                timestamp_ms: now_ms(),
                nvml_available: false,
                nvml_error: Some(err.clone()),
                driver_version: None,
                cuda_version: None,
                seamind_pid,
                host,
                devices: Vec::new(),
                processes: Vec::new(),
            };
        }
    };

    let driver_version = api.driver_version.and_then(|f| {
        let mut buf = [0 as c_char; 96];
        if unsafe { f(buf.as_mut_ptr(), buf.len() as c_uint) } == NVML_SUCCESS {
            let s = c_buf_to_string(&buf);
            if !s.is_empty() {
                return Some(s);
            }
        }
        None
    });

    let cuda_version = api.cuda_version.and_then(|f| {
        let mut raw: i32 = 0;
        if unsafe { f(&mut raw) } == NVML_SUCCESS {
            format_cuda_version(raw)
        } else {
            None
        }
    });

    let mut count: c_uint = 0;
    let rc_count = unsafe { (api.device_count)(&mut count) };
    if rc_count != NVML_SUCCESS || count == 0 {
        return IdeGpuSnapshot {
            timestamp_ms: now_ms(),
            nvml_available: true,
            nvml_error: Some("未发现可用的 NVIDIA GPU 设备。".to_string()),
            driver_version,
            cuda_version,
            seamind_pid,
            host,
            devices: Vec::new(),
            processes: Vec::new(),
        };
    }

    let mut devices = Vec::with_capacity(count as usize);
    // Raw collected per-GPU process tuples: (gpu_index, pid, context_type, vram_opt, sm_opt, mem_opt)
    let mut raw_procs: Vec<(u32, u32, String, Option<u64>, Option<u32>, Option<u32>)> = Vec::new();
    let mut target_pids: HashSet<u32> = HashSet::new();

    for idx in 0..count {
        let mut dev: NvmlDeviceHandle = std::ptr::null_mut();
        if unsafe { (api.device_handle)(idx, &mut dev) } != NVML_SUCCESS || dev.is_null() {
            continue;
        }

        let name = api
            .device_name
            .and_then(|f| {
                let mut buf = [0 as c_char; 128];
                if unsafe { f(dev, buf.as_mut_ptr(), buf.len() as c_uint) } == NVML_SUCCESS {
                    let s = c_buf_to_string(&buf);
                    if !s.is_empty() {
                        return Some(s);
                    }
                }
                None
            })
            .unwrap_or_else(|| format!("NVIDIA GPU {idx}"));

        let uuid = api
            .device_uuid
            .and_then(|f| {
                let mut buf = [0 as c_char; 96];
                if unsafe { f(dev, buf.as_mut_ptr(), buf.len() as c_uint) } == NVML_SUCCESS {
                    let s = c_buf_to_string(&buf);
                    if !s.is_empty() {
                        return Some(s);
                    }
                }
                None
            })
            .unwrap_or_default();

        let pci_bus_id = api
            .device_pci_info
            .and_then(|f| {
                let mut info = NvmlPciInfo::default();
                if unsafe { f(dev, &mut info) } == NVML_SUCCESS {
                    let s = unsafe { CStr::from_ptr(info.bus_id.as_ptr()) }
                        .to_string_lossy()
                        .trim()
                        .to_string();
                    if !s.is_empty() {
                        return Some(s);
                    }
                }
                None
            })
            .unwrap_or_default();

        let mem = api
            .device_memory
            .and_then(|f| {
                let mut m = NvmlMemory::default();
                if unsafe { f(dev, &mut m) } == NVML_SUCCESS {
                    Some(m)
                } else {
                    None
                }
            })
            .unwrap_or_default();

        let util = api.device_util.and_then(|f| {
            let mut u = NvmlUtilization::default();
            if unsafe { f(dev, &mut u) } == NVML_SUCCESS {
                Some(u)
            } else {
                None
            }
        });

        let temperature_c = api.device_temp.and_then(|f| {
            let mut t: c_uint = 0;
            if unsafe { f(dev, NVML_TEMPERATURE_GPU, &mut t) } == NVML_SUCCESS {
                Some(t)
            } else {
                None
            }
        });

        let fan_speed_percent = api.device_fan.and_then(|f| {
            let mut fan: c_uint = 0;
            if unsafe { f(dev, &mut fan) } == NVML_SUCCESS {
                Some(fan)
            } else {
                None
            }
        });

        let power_draw_w = api.device_power.and_then(|f| {
            let mut mw: c_uint = 0;
            if unsafe { f(dev, &mut mw) } == NVML_SUCCESS {
                Some((mw as f64 / 100.0).round() / 10.0)
            } else {
                None
            }
        });

        let power_limit_w = api.device_power_limit.and_then(|f| {
            let mut mw: c_uint = 0;
            if unsafe { f(dev, &mut mw) } == NVML_SUCCESS && mw > 0 {
                Some((mw as f64 / 100.0).round() / 10.0)
            } else {
                None
            }
        });

        let pstate = api.device_pstate.and_then(|f| {
            let mut p: c_uint = 32;
            if unsafe { f(dev, &mut p) } == NVML_SUCCESS && p <= 15 {
                Some(format!("P{p}"))
            } else {
                None
            }
        });

        let graphics_clock_mhz = api.device_clock.and_then(|f| {
            let mut clk: c_uint = 0;
            if unsafe { f(dev, NVML_CLOCK_GRAPHICS, &mut clk) } == NVML_SUCCESS {
                Some(clk)
            } else {
                None
            }
        });

        let mem_clock_mhz = api.device_clock.and_then(|f| {
            let mut clk: c_uint = 0;
            if unsafe { f(dev, NVML_CLOCK_MEM, &mut clk) } == NVML_SUCCESS {
                Some(clk)
            } else {
                None
            }
        });

        // Merge Compute + Graphics process lists per GPU
        let compute_list = query_nvml_proc_list(dev, api.compute_procs_v2, api.compute_procs_v1);
        let graphics_list = query_nvml_proc_list(dev, api.graphics_procs_v2, api.graphics_procs_v1);
        let util_by_pid = query_nvml_proc_util(idx, dev, api.process_util);

        let mut merged: HashMap<u32, (bool, bool, Option<u64>)> = HashMap::new();
        for (pid, vram) in &compute_list {
            merged
                .entry(*pid)
                .and_modify(|e| {
                    e.0 = true;
                    if vram.is_some() {
                        e.2 = *vram;
                    }
                })
                .or_insert((true, false, *vram));
        }
        for (pid, vram) in &graphics_list {
            merged
                .entry(*pid)
                .and_modify(|e| {
                    e.1 = true;
                    if e.2.is_none() && vram.is_some() {
                        e.2 = *vram;
                    }
                })
                .or_insert((false, true, *vram));
        }

        let memory_percent = if mem.total > 0 {
            ((mem.used as f64 / mem.total as f64) * 1000.0).round() / 10.0
        } else {
            0.0
        };

        devices.push(IdeGpuDeviceMetrics {
            index: idx,
            name,
            uuid,
            pci_bus_id,
            memory_total_bytes: mem.total,
            memory_used_bytes: mem.used,
            memory_free_bytes: mem.free,
            memory_percent,
            gpu_util_percent: util.map(|u| u.gpu.min(100)),
            mem_util_percent: util.map(|u| u.memory.min(100)),
            temperature_c,
            fan_speed_percent,
            power_draw_w,
            power_limit_w,
            pstate,
            graphics_clock_mhz,
            mem_clock_mhz,
            compute_process_count: compute_list.len(),
            graphics_process_count: graphics_list.len(),
        });

        for (pid, (is_c, is_g, vram)) in merged {
            target_pids.insert(pid);
            let ctx = match (is_c, is_g) {
                (true, true) => "C+G",
                (true, false) => "C",
                _ => "G",
            }
            .to_string();
            let (sm_opt, mem_opt) = match util_by_pid.get(&pid) {
                Some(&(sm, mu)) => (Some(sm), Some(mu)),
                None => (None, None),
            };
            raw_procs.push((idx, pid, ctx, vram, sm_opt, mem_opt));
        }
    }

    let host_table = collect_host_process_table(&target_pids);
    let seamind_tree = compute_seamind_descendants(seamind_pid, &host_table);

    let mut processes: Vec<IdeGpuProcessItem> = raw_procs
        .into_iter()
        .map(|(gpu_index, pid, context_type, gpu_memory_bytes, gpu_sm_percent, gpu_mem_percent)| {
            let meta = host_table.get(&pid);
            let ppid = meta.map(|m| m.ppid).unwrap_or(0);
            let parent_name = if ppid > 0 {
                host_table.get(&ppid).map(|p| p.name.clone())
            } else {
                None
            };
            IdeGpuProcessItem {
                gpu_index,
                pid,
                ppid,
                name: meta
                    .map(|m| m.name.clone())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| format!("PID {pid}")),
                parent_name,
                exe_path: meta.and_then(|m| m.exe_path.clone()),
                context_type,
                gpu_memory_bytes,
                gpu_sm_percent,
                gpu_mem_percent,
                host_memory_bytes: meta.map(|m| m.host_memory_bytes).unwrap_or(0),
                is_seamind_tree: seamind_tree.contains(&pid),
            }
        })
        .collect();

    // Sort: Compute ('C') first, then highest VRAM, then highest SM%, then highest host RAM
    processes.sort_by(|a, b| {
        let a_comp = a.context_type == "C";
        let b_comp = b.context_type == "C";
        b_comp
            .cmp(&a_comp)
            .then_with(|| b.gpu_memory_bytes.unwrap_or(0).cmp(&a.gpu_memory_bytes.unwrap_or(0)))
            .then_with(|| b.gpu_sm_percent.unwrap_or(0).cmp(&a.gpu_sm_percent.unwrap_or(0)))
            .then_with(|| b.host_memory_bytes.cmp(&a.host_memory_bytes))
            .then_with(|| a.pid.cmp(&b.pid))
    });

    IdeGpuSnapshot {
        timestamp_ms: now_ms(),
        nvml_available: true,
        nvml_error: None,
        driver_version,
        cuda_version,
        seamind_pid,
        host,
        devices,
        processes,
    }
}

#[tauri::command]
pub async fn ide_gpu_snapshot() -> Result<IdeGpuSnapshot, String> {
    tokio::task::spawn_blocking(collect_gpu_snapshot)
        .await
        .map_err(|e| format!("GPU 监测采集失败：{e}"))
}

#[tauri::command]
pub async fn ide_gpu_kill_process(pid: u32) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        if pid <= 4 {
            return Err("拒绝终止系统关键进程。".to_string());
        }
        if pid == std::process::id() {
            return Err("拒绝终止 Seamind 自身进程。".to_string());
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let out = std::process::Command::new("taskkill")
                .args(["/PID", &pid.to_string(), "/F"])
                .creation_flags(0x08000000)
                .output()
                .map_err(|e| format!("调用 taskkill 失败：{e}"))?;
            if out.status.success() {
                Ok(format!("已释放 GPU 进程 PID {pid}"))
            } else {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                Err(if err.is_empty() {
                    format!("终止 PID {pid} 失败（可能权限不足或进程已退出）。")
                } else {
                    err
                })
            }
        }
        #[cfg(not(windows))]
        {
            let out = std::process::Command::new("kill")
                .args(["-TERM", &pid.to_string()])
                .output()
                .map_err(|e| format!("调用 kill 失败：{e}"))?;
            if out.status.success() {
                Ok(format!("已向 PID {pid} 发送终止信号"))
            } else {
                Err(format!("终止 PID {pid} 失败"))
            }
        }
    })
    .await
    .map_err(|e| format!("终止 GPU 进程任务失败：{e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_cuda_version_and_normalizes_wddm_na_vram() {
        assert_eq!(format_cuda_version(12060).as_deref(), Some("12.6"));
        assert_eq!(format_cuda_version(13000).as_deref(), Some("13.0"));
        assert_eq!(format_cuda_version(0), None);

        assert_eq!(normalize_nvml_vram(u64::MAX), None);
        assert_eq!(normalize_nvml_vram(0), None);
        assert_eq!(normalize_nvml_vram(1024 * 1024 * 512), Some(536_870_912));
    }

    #[test]
    fn collects_live_gpu_and_host_snapshot_without_panicking() {
        let snap = collect_gpu_snapshot();
        assert!(snap.host.logical_cores >= 1);
        assert!(snap.seamind_pid > 0);
        if snap.nvml_available && !snap.devices.is_empty() {
            assert!(!snap.devices[0].name.is_empty());
            assert!(snap.devices[0].memory_total_bytes > 0);
        }
    }
}
