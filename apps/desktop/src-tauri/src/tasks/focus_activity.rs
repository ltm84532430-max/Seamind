//! Zero-admin Option B Focus Lock guard and ActivityWatch/Tai-inspired Windows
//! foreground application & browser website usage sampler.
use chrono::{Local, Timelike};
use rusqlite::Connection;
use seamind_core::focus_activity::{
    self as core_focus, ActivityAppDelta, ActivityHourlyDelta, ActivityTrackerSettings,
    ActivityUsageSummary, ActivityWebDelta, FocusHeatmapSummary, FocusSessionInput,
    FocusSessionRecord, FocusWhitelistItem,
};
use seamind_core::learning_tasks;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

const DATABASE_FILE: &str = "learning-tasks.sqlite3";
const SAMPLE_INTERVAL_SECS: u64 = 2;
const FLUSH_INTERVAL_TICKS: u64 = 8; // Flush every 16 seconds
const STRICT_REFOCUS_COOLDOWN_MS: u128 = 1_200;

/// Critical Windows system processes that must NEVER be blocked or yanked back from
/// (Lock Screen, UAC, Task Manager, Start/Shell overlays) so Option B stays 100% safe.
const SYSTEM_SAFE_PROCESSES: &[&str] = &[
    "lockapp.exe",
    "logonui.exe",
    "taskmgr.exe",
    "consent.exe",
    "credentialuibroker.exe",
    "shellexperiencehost.exe",
    "searchhost.exe",
    "startmenuexperiencehost.exe",
    "securityhealthsystray.exe",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusLockStatus {
    pub active: bool,
    pub mode: String,
    pub distraction_count: u32,
    pub last_distraction_app: Option<String>,
    pub last_distraction_title: Option<String>,
    pub whitelist_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusDistractionEvent {
    pub app_name: String,
    pub process_name: String,
    pub window_title: String,
    pub distraction_count: u32,
    pub mode: String,
    pub refocused: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityTrackerStatus {
    pub settings: ActivityTrackerSettings,
    pub is_running: bool,
    pub is_idle: bool,
    pub current_app: Option<String>,
    pub current_process: Option<String>,
    pub current_domain: Option<String>,
    pub current_title: Option<String>,
    pub sample_interval_seconds: u64,
}

#[derive(Default)]
struct ActivityBuffer {
    apps: HashMap<(String, String), ActivityAppDelta>,
    webs: HashMap<(String, String), ActivityWebDelta>,
    hours: HashMap<(String, i64), ActivityHourlyDelta>,
}

impl ActivityBuffer {
    fn is_empty(&self) -> bool {
        self.apps.is_empty() && self.webs.is_empty() && self.hours.is_empty()
    }

    fn drain_all(
        &mut self,
    ) -> (
        Vec<ActivityAppDelta>,
        Vec<ActivityWebDelta>,
        Vec<ActivityHourlyDelta>,
    ) {
        (
            self.apps.drain().map(|(_, v)| v).collect(),
            self.webs.drain().map(|(_, v)| v).collect(),
            self.hours.drain().map(|(_, v)| v).collect(),
        )
    }
}

struct LockRuntime {
    active: bool,
    mode: String,
    whitelist: HashSet<String>,
    distraction_count: u32,
    last_distraction_app: Option<String>,
    last_distraction_title: Option<String>,
    last_distraction_process: Option<String>,
    last_refocus_at: Option<Instant>,
    saved_window_state: Option<(bool, bool)>, // (was_fullscreen, was_always_on_top)
}

impl Default for LockRuntime {
    fn default() -> Self {
        Self {
            active: false,
            mode: "off".to_string(),
            whitelist: HashSet::new(),
            distraction_count: 0,
            last_distraction_app: None,
            last_distraction_title: None,
            last_distraction_process: None,
            last_refocus_at: None,
            saved_window_state: None,
        }
    }
}

struct LiveSampleSnapshot {
    is_idle: bool,
    current_app: Option<String>,
    current_process: Option<String>,
    current_domain: Option<String>,
    current_title: Option<String>,
}

impl Default for LiveSampleSnapshot {
    fn default() -> Self {
        Self {
            is_idle: false,
            current_app: None,
            current_process: None,
            current_domain: None,
            current_title: None,
        }
    }
}

struct FocusActivityInner {
    own_pid: u32,
    started: AtomicBool,
    stop_flag: AtomicBool,
    focus_session_active: AtomicBool,
    settings: Mutex<ActivityTrackerSettings>,
    lock: Mutex<LockRuntime>,
    buffer: Mutex<ActivityBuffer>,
    live: Mutex<LiveSampleSnapshot>,
}

#[derive(Clone)]
pub struct FocusActivityState {
    inner: Arc<FocusActivityInner>,
}

impl Default for FocusActivityState {
    fn default() -> Self {
        Self {
            inner: Arc::new(FocusActivityInner {
                own_pid: std::process::id(),
                started: AtomicBool::new(false),
                stop_flag: AtomicBool::new(false),
                focus_session_active: AtomicBool::new(false),
                settings: Mutex::new(ActivityTrackerSettings::default()),
                lock: Mutex::new(LockRuntime::default()),
                buffer: Mutex::new(ActivityBuffer::default()),
                live: Mutex::new(LiveSampleSnapshot::default()),
            }),
        }
    }
}

fn db_error(error: impl std::fmt::Display) -> String {
    format!("专注与活动数据库打开失败：{error}")
}

fn open_db(app: &AppHandle) -> Result<Connection, String> {
    let dir = app.path().app_local_data_dir().map_err(db_error)?;
    std::fs::create_dir_all(&dir).map_err(db_error)?;
    learning_tasks::open_path(&dir.join(DATABASE_FILE))
}

impl FocusActivityState {
    pub fn start(&self, app: AppHandle) {
        if self.inner.started.swap(true, Ordering::SeqCst) {
            return;
        }
        // Load persisted settings and whitelist from SQLite before starting loop
        if let Ok(conn) = open_db(&app) {
            if let Ok(saved_settings) = core_focus::get_activity_settings(&conn) {
                if let Ok(mut guard) = self.inner.settings.lock() {
                    *guard = saved_settings;
                }
            }
            if let Ok(items) = core_focus::list_focus_whitelist(&conn) {
                if let Ok(mut guard) = self.inner.lock.lock() {
                    guard.whitelist = items.into_iter().map(|i| i.process_name).collect();
                }
            }
        }

        let state = self.clone();
        let _ = std::thread::Builder::new()
            .name("seamind-focus-activity-watcher".to_string())
            .spawn(move || {
                run_sampler_loop(app, state);
            });
    }

    pub fn flush_now(&self, app: &AppHandle) -> Result<(), String> {
        let drained = {
            let mut buf = self
                .inner
                .buffer
                .lock()
                .map_err(|_| "活动缓存锁异常。".to_string())?;
            if buf.is_empty() {
                return Ok(());
            }
            buf.drain_all()
        };
        let conn = open_db(app)?;
        core_focus::flush_activity_batch(
            &conn,
            &drained.0,
            &drained.1,
            &drained.2,
            learning_tasks::now(),
        )
    }

    pub fn restore_window_if_locked(&self, app: &AppHandle) {
        let saved_state = {
            let Ok(mut guard) = self.inner.lock.lock() else {
                return;
            };
            guard.active = false;
            guard.mode = "off".to_string();
            guard.last_distraction_process = None;
            guard.saved_window_state.take()
        };
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.set_closable(true);
            if let Some((was_fullscreen, was_always_on_top)) = saved_state {
                let _ = window.set_always_on_top(was_always_on_top);
                let _ = window.set_fullscreen(was_fullscreen);
            } else {
                let _ = window.set_always_on_top(false);
            }
        }
    }

    pub fn shutdown(&self, app: &AppHandle) {
        self.inner.stop_flag.store(true, Ordering::SeqCst);
        self.restore_window_if_locked(app);
        let _ = self.flush_now(app);
    }

    fn current_lock_status(&self) -> FocusLockStatus {
        let Ok(guard) = self.inner.lock.lock() else {
            return FocusLockStatus {
                active: false,
                mode: "off".to_string(),
                distraction_count: 0,
                last_distraction_app: None,
                last_distraction_title: None,
                whitelist_count: 0,
            };
        };
        FocusLockStatus {
            active: guard.active,
            mode: guard.mode.clone(),
            distraction_count: guard.distraction_count,
            last_distraction_app: guard.last_distraction_app.clone(),
            last_distraction_title: guard.last_distraction_title.clone(),
            whitelist_count: guard.whitelist.len(),
        }
    }
}

#[derive(Debug, Clone)]
struct ForegroundWindowSample {
    hwnd_raw: usize,
    pid: u32,
    process_name: String,
    window_title: String,
}

#[cfg(windows)]
mod win_probe {
    use super::ForegroundWindowSample;
    use seamind_core::focus_activity::{extract_domain_from_url, normalize_process_name};
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    };
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationValuePattern, TreeScope_Descendants,
        UIA_ControlTypePropertyId, UIA_EditControlTypeId, UIA_ValuePatternId,
    };
    use windows::Win32::System::Variant::VARIANT;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
    };

    pub struct UiaUrlExtractor {
        com_initialized: bool,
        automation: Option<IUIAutomation>,
    }

    impl UiaUrlExtractor {
        pub fn new() -> Self {
            unsafe {
                let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
                let com_initialized = hr.is_ok();
                let automation =
                    CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok();
                Self {
                    com_initialized,
                    automation,
                }
            }
        }

        pub fn try_extract_url(&self, hwnd_raw: usize) -> Option<String> {
            let automation = self.automation.as_ref()?;
            unsafe {
                let element = automation
                    .ElementFromHandle(HWND(hwnd_raw as *mut std::ffi::c_void))
                    .ok()?;
                let cond = automation
                    .CreatePropertyCondition(
                        UIA_ControlTypePropertyId,
                        &VARIANT::from(UIA_EditControlTypeId.0),
                    )
                    .ok()?;
                let found = element.FindAll(TreeScope_Descendants, &cond).ok()?;
                let count = found.Length().unwrap_or(0).min(8);
                for index in 0..count {
                    let Ok(item) = found.GetElement(index) else {
                        continue;
                    };
                    let Ok(pattern) =
                        item.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                    else {
                        continue;
                    };
                    let Ok(value) = pattern.CurrentValue() else {
                        continue;
                    };
                    let text = value.to_string();
                    if extract_domain_from_url(&text).is_some() {
                        return Some(text);
                    }
                }
            }
            None
        }
    }

    impl Drop for UiaUrlExtractor {
        fn drop(&mut self) {
            self.automation = None;
            if self.com_initialized {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    pub fn idle_seconds() -> u64 {
        unsafe {
            let mut info = LASTINPUTINFO {
                cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
                dwTime: 0,
            };
            if GetLastInputInfo(&mut info) == 0 {
                return 0;
            }
            let now_tick = GetTickCount();
            now_tick.wrapping_sub(info.dwTime) as u64 / 1000
        }
    }

    pub fn sample_foreground_window() -> Option<ForegroundWindowSample> {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                return None;
            }
            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == 0 {
                return None;
            }

            let mut title_buf = [0u16; 512];
            let title_len = GetWindowTextW(hwnd, title_buf.as_mut_ptr(), title_buf.len() as i32);
            let window_title = if title_len > 0 {
                OsString::from_wide(&title_buf[..title_len as usize])
                    .to_string_lossy()
                    .trim()
                    .to_string()
            } else {
                String::new()
            };

            let mut process_name = String::new();
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if !handle.is_null() {
                let mut path_buf = [0u16; 1024];
                let mut path_len = path_buf.len() as u32;
                if QueryFullProcessImageNameW(handle, 0, path_buf.as_mut_ptr(), &mut path_len) != 0
                    && path_len > 0
                {
                    let full = OsString::from_wide(&path_buf[..path_len as usize])
                        .to_string_lossy()
                        .to_string();
                    process_name = normalize_process_name(&full);
                }
                CloseHandle(handle);
            }

            if process_name.is_empty() {
                if window_title.is_empty() {
                    return None;
                }
                process_name = "elevated-or-system.exe".to_string();
            }

            Some(ForegroundWindowSample {
                hwnd_raw: hwnd as usize,
                pid,
                process_name,
                window_title,
            })
        }
    }
}

#[cfg(not(windows))]
mod win_probe {
    use super::ForegroundWindowSample;

    pub struct UiaUrlExtractor;
    impl UiaUrlExtractor {
        pub fn new() -> Self {
            Self
        }
        pub fn try_extract_url(&self, _hwnd_raw: usize) -> Option<String> {
            None
        }
    }
    pub fn idle_seconds() -> u64 {
        0
    }
    pub fn sample_foreground_window() -> Option<ForegroundWindowSample> {
        None
    }
}

fn run_sampler_loop(app: AppHandle, state: FocusActivityState) {
    let uia = win_probe::UiaUrlExtractor::new();
    let mut url_cache: HashMap<(usize, String), Option<String>> = HashMap::new();
    let mut prev_process: Option<String> = None;
    let mut prev_domain: Option<String> = None;
    let mut ticks: u64 = 0;

    while !state.inner.stop_flag.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_secs(SAMPLE_INTERVAL_SECS));
        if state.inner.stop_flag.load(Ordering::Relaxed) {
            break;
        }
        ticks += 1;

        let settings = state
            .inner
            .settings
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();

        let idle_sec = win_probe::idle_seconds();
        let is_idle = idle_sec >= settings.idle_threshold_seconds.max(30) as u64;

        let sample = win_probe::sample_foreground_window();
        let Some(sample) = sample else {
            if let Ok(mut live) = state.inner.live.lock() {
                live.is_idle = is_idle;
            }
            if ticks % FLUSH_INTERVAL_TICKS == 0 {
                let _ = state.flush_now(&app);
            }
            continue;
        };

        let is_own_app = sample.pid == state.inner.own_pid
            || sample.process_name == "markmap-desktop.exe"
            || sample.process_name == "seamind.exe";

        let (app_name, category) = if is_own_app {
            ("Seamind".to_string(), "study")
        } else {
            core_focus::classify_process(&sample.process_name)
        };

        // Resolve browser website/domain (UIA cached on window/title change + smart title fallback)
        let mut domain_info: Option<(String, String)> = None;
        if core_focus::is_browser_process(&sample.process_name) {
            let raw_url = if settings.track_browser_urls {
                let cache_key = (sample.hwnd_raw, sample.window_title.clone());
                if let Some(cached) = url_cache.get(&cache_key) {
                    cached.clone()
                } else {
                    if url_cache.len() > 256 {
                        url_cache.clear();
                    }
                    let extracted = uia.try_extract_url(sample.hwnd_raw);
                    url_cache.insert(cache_key, extracted.clone());
                    extracted
                }
            } else {
                None
            };
            domain_info = core_focus::parse_browser_site(
                &sample.process_name,
                &sample.window_title,
                raw_url.as_deref(),
            );
        }

        // Update live status snapshot
        if let Ok(mut live) = state.inner.live.lock() {
            live.is_idle = is_idle;
            live.current_app = Some(app_name.clone());
            live.current_process = Some(sample.process_name.clone());
            live.current_domain = domain_info.as_ref().map(|(d, _)| d.clone());
            live.current_title = if sample.window_title.is_empty() {
                None
            } else {
                Some(sample.window_title.chars().take(160).collect())
            };
        }

        // 1. Option B Zero-Admin Focus Lock Guard
        let mut distraction_to_emit: Option<FocusDistractionEvent> = None;
        let mut should_refocus_main = false;
        if let Ok(mut lock) = state.inner.lock.lock() {
            if lock.active && lock.mode != "off" {
                let allowed = is_own_app
                    || SYSTEM_SAFE_PROCESSES.contains(&sample.process_name.as_str())
                    || lock.whitelist.contains(&sample.process_name);
                if allowed {
                    lock.last_distraction_process = None;
                } else {
                    let is_new_switch = lock.last_distraction_process.as_deref()
                        != Some(sample.process_name.as_str());
                    if is_new_switch {
                        lock.distraction_count = lock.distraction_count.saturating_add(1);
                        lock.last_distraction_process = Some(sample.process_name.clone());
                        lock.last_distraction_app = Some(app_name.clone());
                        lock.last_distraction_title = if sample.window_title.is_empty() {
                            None
                        } else {
                            Some(sample.window_title.chars().take(120).collect())
                        };
                    }

                    let strict = lock.mode == "strict";
                    let cooldown_ok = lock
                        .last_refocus_at
                        .map(|t| t.elapsed().as_millis() >= STRICT_REFOCUS_COOLDOWN_MS)
                        .unwrap_or(true);

                    if strict && cooldown_ok {
                        lock.last_refocus_at = Some(Instant::now());
                        should_refocus_main = true;
                    }

                    if is_new_switch || should_refocus_main {
                        distraction_to_emit = Some(FocusDistractionEvent {
                            app_name: app_name.clone(),
                            process_name: sample.process_name.clone(),
                            window_title: sample.window_title.chars().take(120).collect(),
                            distraction_count: lock.distraction_count,
                            mode: lock.mode.clone(),
                            refocused: should_refocus_main,
                        });
                    }
                }
            }
        }

        if should_refocus_main {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_always_on_top(true);
                let _ = window.set_focus();
            }
        }
        if let Some(payload) = distraction_to_emit {
            let _ = app.emit("seamind:focus-distraction", payload);
        }

        // 2. Local PC Screen Time & Website Activity Accumulator
        if settings.tracking_enabled && !is_idle {
            let now_local = Local::now();
            let date_key = now_local.format("%Y-%m-%d").to_string();
            let hour = now_local.hour() as i64;
            let is_focus = state.inner.focus_session_active.load(Ordering::Relaxed);
            let delta = SAMPLE_INTERVAL_SECS as i64;
            let focus_delta = if is_focus { delta } else { 0 };
            let switched_app = prev_process.as_deref() != Some(sample.process_name.as_str());
            prev_process = Some(sample.process_name.clone());

            let switched_domain = match domain_info.as_ref() {
                Some((dom, _)) => {
                    let changed = prev_domain.as_deref() != Some(dom.as_str());
                    prev_domain = Some(dom.clone());
                    changed
                }
                None => {
                    prev_domain = None;
                    false
                }
            };

            if let Ok(mut buf) = state.inner.buffer.lock() {
                let app_entry = buf
                    .apps
                    .entry((date_key.clone(), sample.process_name.clone()))
                    .or_insert_with(|| ActivityAppDelta {
                        date_key: date_key.clone(),
                        process_name: sample.process_name.clone(),
                        app_name: app_name.clone(),
                        category: category.to_string(),
                        duration_seconds: 0,
                        focus_duration_seconds: 0,
                        switch_count: 0,
                        last_title: None,
                    });
                app_entry.duration_seconds += delta;
                app_entry.focus_duration_seconds += focus_delta;
                if switched_app {
                    app_entry.switch_count += 1;
                }
                if !sample.window_title.is_empty() {
                    app_entry.last_title = Some(sample.window_title.chars().take(200).collect());
                }

                if let Some((domain, page_title)) = domain_info {
                    let web_entry = buf
                        .webs
                        .entry((date_key.clone(), domain.clone()))
                        .or_insert_with(|| ActivityWebDelta {
                            date_key: date_key.clone(),
                            domain,
                            site_title: None,
                            browser: app_name.clone(),
                            duration_seconds: 0,
                            focus_duration_seconds: 0,
                            visit_count: 0,
                        });
                    web_entry.duration_seconds += delta;
                    web_entry.focus_duration_seconds += focus_delta;
                    if switched_domain {
                        web_entry.visit_count += 1;
                    }
                    if !page_title.is_empty() {
                        web_entry.site_title = Some(page_title.chars().take(200).collect());
                    }
                }

                let hour_entry = buf
                    .hours
                    .entry((date_key.clone(), hour))
                    .or_insert_with(|| ActivityHourlyDelta {
                        date_key,
                        hour,
                        active_seconds: 0,
                        focus_seconds: 0,
                    });
                hour_entry.active_seconds += delta;
                hour_entry.focus_seconds += focus_delta;
            }
        }

        if ticks % FLUSH_INTERVAL_TICKS == 0 {
            let _ = state.flush_now(&app);
        }
    }
}

#[tauri::command(async)]
pub fn focus_record_session(
    app: AppHandle,
    input: FocusSessionInput,
) -> Result<FocusSessionRecord, String> {
    core_focus::record_focus_session(&open_db(&app)?, &input)
}

#[tauri::command(async)]
pub fn focus_heatmap(
    app: AppHandle,
    from_date: String,
    to_date: String,
) -> Result<FocusHeatmapSummary, String> {
    core_focus::query_focus_heatmap(&open_db(&app)?, &from_date, &to_date)
}

#[tauri::command(async)]
pub fn focus_lock_start(
    app: AppHandle,
    state: State<'_, FocusActivityState>,
    mode: String,
) -> Result<FocusLockStatus, String> {
    let normalized_mode = match mode.trim() {
        "strict" => "strict",
        "gentle" => "gentle",
        _ => "off",
    };

    if normalized_mode == "off" {
        state.restore_window_if_locked(&app);
        return Ok(state.current_lock_status());
    }

    // Refresh whitelist from SQLite
    let whitelist: HashSet<String> = open_db(&app)
        .and_then(|conn| core_focus::list_focus_whitelist(&conn))
        .map(|items| items.into_iter().map(|i| i.process_name).collect())
        .unwrap_or_default();

    let window = app.get_webview_window("main");
    let current_window_state = window.as_ref().map(|w| {
        (
            w.is_fullscreen().unwrap_or(false),
            w.is_always_on_top().unwrap_or(false),
        )
    });

    {
        let mut guard = state
            .inner
            .lock
            .lock()
            .map_err(|_| "专注锁定状态异常。".to_string())?;
        if guard.saved_window_state.is_none() {
            guard.saved_window_state = current_window_state;
        }
        let was_active = guard.active;
        guard.active = true;
        guard.mode = normalized_mode.to_string();
        guard.whitelist = whitelist;
        guard.last_distraction_process = None;
        if !was_active {
            guard.distraction_count = 0;
            guard.last_distraction_app = None;
            guard.last_distraction_title = None;
        }
    }

    state
        .inner
        .focus_session_active
        .store(true, Ordering::Relaxed);

    if let Some(w) = window {
        let _ = w.unminimize();
        let _ = w.set_fullscreen(true);
        if normalized_mode == "strict" {
            let _ = w.set_always_on_top(true);
            let _ = w.set_closable(false);
            let _ = w.set_focus();
        } else {
            let _ = w.set_always_on_top(false);
            let _ = w.set_closable(true);
        }
    }

    Ok(state.current_lock_status())
}

#[tauri::command(async)]
pub fn focus_lock_stop(
    app: AppHandle,
    state: State<'_, FocusActivityState>,
) -> Result<FocusLockStatus, String> {
    let before = state.current_lock_status();
    state.restore_window_if_locked(&app);
    Ok(FocusLockStatus {
        active: false,
        mode: "off".to_string(),
        distraction_count: before.distraction_count,
        last_distraction_app: before.last_distraction_app,
        last_distraction_title: before.last_distraction_title,
        whitelist_count: before.whitelist_count,
    })
}

#[tauri::command(async)]
pub fn focus_lock_status(state: State<'_, FocusActivityState>) -> Result<FocusLockStatus, String> {
    Ok(state.current_lock_status())
}

#[tauri::command(async)]
pub fn focus_set_session_active(
    state: State<'_, FocusActivityState>,
    active: bool,
) -> Result<(), String> {
    state
        .inner
        .focus_session_active
        .store(active, Ordering::Relaxed);
    Ok(())
}

#[tauri::command(async)]
pub fn focus_whitelist_list(app: AppHandle) -> Result<Vec<FocusWhitelistItem>, String> {
    core_focus::list_focus_whitelist(&open_db(&app)?)
}

#[tauri::command(async)]
pub fn focus_whitelist_save(
    app: AppHandle,
    state: State<'_, FocusActivityState>,
    process_name: String,
    display_name: Option<String>,
) -> Result<FocusWhitelistItem, String> {
    let item = core_focus::save_focus_whitelist_item(
        &open_db(&app)?,
        &process_name,
        display_name.as_deref(),
        learning_tasks::now(),
    )?;
    if let Ok(mut guard) = state.inner.lock.lock() {
        guard.whitelist.insert(item.process_name.clone());
    }
    Ok(item)
}

#[tauri::command(async)]
pub fn focus_whitelist_delete(
    app: AppHandle,
    state: State<'_, FocusActivityState>,
    process_name: String,
) -> Result<(), String> {
    let norm = core_focus::normalize_process_name(&process_name);
    core_focus::delete_focus_whitelist_item(&open_db(&app)?, &norm)?;
    if let Ok(mut guard) = state.inner.lock.lock() {
        guard.whitelist.remove(&norm);
    }
    Ok(())
}

#[tauri::command(async)]
pub fn activity_usage_summary(
    app: AppHandle,
    state: State<'_, FocusActivityState>,
    from_date: String,
    to_date: String,
) -> Result<ActivityUsageSummary, String> {
    // Flush pending in-memory deltas first so the UI always sees up-to-the-second totals
    let _ = state.flush_now(&app);
    core_focus::query_activity_usage(&open_db(&app)?, &from_date, &to_date)
}

#[tauri::command(async)]
pub fn activity_tracker_status(
    app: AppHandle,
    state: State<'_, FocusActivityState>,
) -> Result<ActivityTrackerStatus, String> {
    let settings = state
        .inner
        .settings
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| {
            open_db(&app)
                .and_then(|c| core_focus::get_activity_settings(&c))
                .unwrap_or_default()
        });
    let live = state.inner.live.lock();
    let (is_idle, current_app, current_process, current_domain, current_title) = match live {
        Ok(g) => (
            g.is_idle,
            g.current_app.clone(),
            g.current_process.clone(),
            g.current_domain.clone(),
            g.current_title.clone(),
        ),
        Err(_) => (false, None, None, None, None),
    };
    Ok(ActivityTrackerStatus {
        is_running: settings.tracking_enabled
            && state.inner.started.load(Ordering::Relaxed)
            && !state.inner.stop_flag.load(Ordering::Relaxed),
        settings,
        is_idle,
        current_app,
        current_process,
        current_domain,
        current_title,
        sample_interval_seconds: SAMPLE_INTERVAL_SECS,
    })
}

#[tauri::command(async)]
pub fn activity_tracker_save_settings(
    app: AppHandle,
    state: State<'_, FocusActivityState>,
    settings: ActivityTrackerSettings,
) -> Result<ActivityTrackerSettings, String> {
    let _ = state.flush_now(&app);
    let saved = core_focus::save_activity_settings(&open_db(&app)?, &settings)?;
    if let Ok(mut guard) = state.inner.settings.lock() {
        *guard = saved.clone();
    }
    Ok(saved)
}

#[tauri::command(async)]
pub fn activity_usage_clear(
    app: AppHandle,
    state: State<'_, FocusActivityState>,
    before_date: Option<String>,
) -> Result<usize, String> {
    if let Ok(mut buf) = state.inner.buffer.lock() {
        let _ = buf.drain_all();
    }
    core_focus::clear_activity_usage(&open_db(&app)?, before_date.as_deref())
}
