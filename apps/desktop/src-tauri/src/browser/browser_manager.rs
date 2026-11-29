use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, State, WebviewBuilder,
    WebviewUrl,
};
use url::Url;

const CHROME_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 Edg/134.0.0.0";
const MAX_LIVE_WEBVIEWS: usize = 6;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserViewportBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BrowserNavEventPayload {
    tab_id: String,
    url: String,
    stage: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BrowserOpenTabEventPayload {
    source_tab_id: String,
    url: String,
}

#[derive(Debug, Clone)]
struct LiveTabEntry {
    label: String,
    last_used_ms: u64,
}

#[derive(Default)]
pub struct BrowserManagerState {
    inner: Mutex<BrowserInner>,
}

#[derive(Default)]
struct BrowserInner {
    tabs: HashMap<String, LiveTabEntry>,
    active_tab_id: Option<String>,
    visible: bool,
    last_bounds: Option<BrowserViewportBounds>,
}

pub fn webview_label_for_tab(tab_id: &str) -> String {
    let clean: String = tab_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(36)
        .collect();
    format!("seamind-browser-{clean}")
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn browser_profile_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("无法获取浏览器配置目录：{e}"))?
        .join("browser-profile");
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建浏览器配置目录：{e}"))?;
    Ok(dir)
}

fn validate_navigable_url(raw: &str) -> Result<Url, String> {
    let trimmed = raw.trim();
    let parsed = Url::parse(trimmed).map_err(|e| format!("无效的网址：{e}"))?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        other => Err(format!("安全限制：不支持直接导航到 {other}:// 协议")),
    }
}

fn to_tauri_rect(bounds: BrowserViewportBounds) -> Rect {
    Rect {
        position: LogicalPosition::new(bounds.x.max(0.0), bounds.y.max(0.0)).into(),
        size: LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0)).into(),
    }
}

fn evict_lru_tabs_if_needed(app: &AppHandle, inner: &mut BrowserInner, keep_tab_id: &str) {
    while inner.tabs.len() >= MAX_LIVE_WEBVIEWS {
        let oldest = inner
            .tabs
            .iter()
            .filter(|(id, _)| id.as_str() != keep_tab_id)
            .min_by_key(|(_, entry)| entry.last_used_ms)
            .map(|(id, entry)| (id.clone(), entry.label.clone()));
        let Some((evict_id, evict_label)) = oldest else {
            break;
        };
        inner.tabs.remove(&evict_id);
        if let Some(wv) = app.get_webview(&evict_label) {
            let _ = wv.close();
        }
    }
}

#[tauri::command]
pub fn browser_open_tab(
    app: AppHandle,
    state: State<'_, BrowserManagerState>,
    tab_id: String,
    url: String,
    bounds: BrowserViewportBounds,
    visible: bool,
    incognito: Option<bool>,
) -> Result<(), String> {
    let parsed_url = validate_navigable_url(&url)?;
    let label = webview_label_for_tab(&tab_id);
    let main_win = app
        .get_window("main")
        .ok_or_else(|| "无法定位 Seamind 主窗口".to_string())?;

    // Hide all other live browser tabs first
    {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "浏览器状态锁异常".to_string())?;
        for (other_id, entry) in &inner.tabs {
            if other_id != &tab_id {
                if let Some(wv) = app.get_webview(&entry.label) {
                    let _ = wv.hide();
                }
            }
        }
        inner.active_tab_id = Some(tab_id.clone());
        inner.visible = visible;
        inner.last_bounds = Some(bounds);

        if let Some(existing) = app.get_webview(&label) {
            let _ = existing.set_bounds(to_tauri_rect(bounds));
            let _ = existing.navigate(parsed_url);
            if visible && bounds.width >= 40.0 && bounds.height >= 40.0 {
                let _ = existing.show();
            } else {
                let _ = existing.hide();
            }
            if let Some(entry) = inner.tabs.get_mut(&tab_id) {
                entry.last_used_ms = now_ms();
            }
            return Ok(());
        }

        evict_lru_tabs_if_needed(&app, &mut inner, &tab_id);
    }

    let tab_id_nav = tab_id.clone();
    let app_nav = app.clone();
    let tab_id_load = tab_id.clone();
    let app_load = app.clone();
    let tab_id_new = tab_id.clone();
    let app_new = app.clone();

    let mut builder = WebviewBuilder::new(&label, WebviewUrl::External(parsed_url))
        .user_agent(CHROME_UA)
        .on_navigation(move |target_url| {
            let scheme = target_url.scheme();
            if scheme == "http" || scheme == "https" || scheme == "about" {
                if scheme == "http" || scheme == "https" {
                    let _ = app_nav.emit(
                        "browser://nav-state",
                        BrowserNavEventPayload {
                            tab_id: tab_id_nav.clone(),
                            url: target_url.to_string(),
                            stage: "navigate".to_string(),
                        },
                    );
                }
                true
            } else {
                false
            }
        })
        .on_page_load(move |_wv, payload| {
            let stage = match payload.event() {
                PageLoadEvent::Started => "started",
                PageLoadEvent::Finished => "finished",
            };
            let _ = app_load.emit(
                "browser://nav-state",
                BrowserNavEventPayload {
                    tab_id: tab_id_load.clone(),
                    url: payload.url().to_string(),
                    stage: stage.to_string(),
                },
            );
        })
        .on_new_window(move |target_url, _features| {
            let s = target_url.scheme();
            if s == "http" || s == "https" {
                let _ = app_new.emit(
                    "browser://open-tab",
                    BrowserOpenTabEventPayload {
                        source_tab_id: tab_id_new.clone(),
                        url: target_url.to_string(),
                    },
                );
            }
            NewWindowResponse::Deny
        });

    if incognito.unwrap_or(false) {
        builder = builder.incognito(true);
    } else if let Ok(profile_dir) = browser_profile_dir(&app) {
        builder = builder.data_directory(profile_dir);
    }

    let pos = LogicalPosition::new(bounds.x.max(0.0), bounds.y.max(0.0));
    let size = LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0));
    let child = main_win
        .add_child(builder, pos, size)
        .map_err(|e| format!("创建嵌入式浏览器视图失败：{e}"))?;

    if !visible || bounds.width < 40.0 || bounds.height < 40.0 {
        let _ = child.hide();
    }

    if let Ok(mut inner) = state.inner.lock() {
        inner.tabs.insert(
            tab_id,
            LiveTabEntry {
                label,
                last_used_ms: now_ms(),
            },
        );
    }
    Ok(())
}

#[tauri::command]
pub fn browser_navigate(app: AppHandle, tab_id: String, url: String) -> Result<(), String> {
    let parsed_url = validate_navigable_url(&url)?;
    let label = webview_label_for_tab(&tab_id);
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| "浏览器标签页未创建".to_string())?;
    wv.navigate(parsed_url)
        .map_err(|e| format!("页面跳转失败：{e}"))
}

#[tauri::command]
pub fn browser_go_back(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = webview_label_for_tab(&tab_id);
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| "浏览器标签页未创建".to_string())?;
    wv.eval("window.history.back();")
        .map_err(|e| format!("后退失败：{e}"))
}

#[tauri::command]
pub fn browser_go_forward(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = webview_label_for_tab(&tab_id);
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| "浏览器标签页未创建".to_string())?;
    wv.eval("window.history.forward();")
        .map_err(|e| format!("前进失败：{e}"))
}

#[tauri::command]
pub fn browser_reload(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = webview_label_for_tab(&tab_id);
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| "浏览器标签页未创建".to_string())?;
    wv.eval("window.location.reload();")
        .map_err(|e| format!("刷新页面失败：{e}"))
}

#[tauri::command]
pub fn browser_set_zoom(app: AppHandle, tab_id: String, zoom: f64) -> Result<(), String> {
    let label = webview_label_for_tab(&tab_id);
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| "浏览器标签页未创建".to_string())?;
    let clamped = zoom.clamp(0.5, 2.0);
    wv.set_zoom(clamped)
        .map_err(|e| format!("调整缩放比例失败：{e}"))
}

#[tauri::command]
pub fn browser_find_in_page(
    app: AppHandle,
    tab_id: String,
    query: String,
    backward: Option<bool>,
) -> Result<(), String> {
    let label = webview_label_for_tab(&tab_id);
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| "浏览器标签页未创建".to_string())?;
    let q_json = serde_json::to_string(&query).unwrap_or_else(|_| "\"\"".to_string());
    let back_flag = if backward.unwrap_or(false) {
        "true"
    } else {
        "false"
    };
    let script = format!("window.find({q_json}, false, {back_flag}, true, false, false, false);");
    wv.eval(&script).map_err(|e| format!("页内查找失败：{e}"))
}

#[tauri::command]
pub fn browser_activate_tab(
    app: AppHandle,
    state: State<'_, BrowserManagerState>,
    tab_id: String,
    bounds: BrowserViewportBounds,
    visible: bool,
) -> Result<bool, String> {
    let mut inner = state
        .inner
        .lock()
        .map_err(|_| "浏览器状态锁异常".to_string())?;
    inner.active_tab_id = Some(tab_id.clone());
    inner.visible = visible;
    inner.last_bounds = Some(bounds);

    let mut found = false;
    for (id, entry) in inner.tabs.iter_mut() {
        let Some(wv) = app.get_webview(&entry.label) else {
            continue;
        };
        if id == &tab_id {
            found = true;
            entry.last_used_ms = now_ms();
            let _ = wv.set_bounds(to_tauri_rect(bounds));
            if visible && bounds.width >= 40.0 && bounds.height >= 40.0 {
                let _ = wv.show();
            } else {
                let _ = wv.hide();
            }
        } else {
            let _ = wv.hide();
        }
    }
    Ok(found)
}

#[tauri::command]
pub fn browser_set_bounds(
    app: AppHandle,
    state: State<'_, BrowserManagerState>,
    tab_id: String,
    bounds: BrowserViewportBounds,
) -> Result<(), String> {
    let mut inner = state
        .inner
        .lock()
        .map_err(|_| "浏览器状态锁异常".to_string())?;
    inner.last_bounds = Some(bounds);
    let visible = inner.visible;
    if let Some(entry) = inner.tabs.get(&tab_id) {
        if let Some(wv) = app.get_webview(&entry.label) {
            let _ = wv.set_bounds(to_tauri_rect(bounds));
            if visible && bounds.width >= 40.0 && bounds.height >= 40.0 {
                let _ = wv.show();
            } else {
                let _ = wv.hide();
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn browser_set_visible(
    app: AppHandle,
    state: State<'_, BrowserManagerState>,
    visible: bool,
) -> Result<(), String> {
    let mut inner = state
        .inner
        .lock()
        .map_err(|_| "浏览器状态锁异常".to_string())?;
    inner.visible = visible;
    let active_id = inner.active_tab_id.clone();
    let last_bounds = inner.last_bounds;
    for (id, entry) in &inner.tabs {
        let Some(wv) = app.get_webview(&entry.label) else {
            continue;
        };
        let is_active = active_id.as_deref() == Some(id.as_str());
        if visible && is_active {
            if let Some(b) = last_bounds {
                if b.width >= 40.0 && b.height >= 40.0 {
                    let _ = wv.set_bounds(to_tauri_rect(b));
                    let _ = wv.show();
                } else {
                    let _ = wv.hide();
                }
            } else {
                let _ = wv.show();
            }
        } else {
            let _ = wv.hide();
        }
    }
    Ok(())
}

#[tauri::command]
pub fn browser_close_tab(
    app: AppHandle,
    state: State<'_, BrowserManagerState>,
    tab_id: String,
) -> Result<(), String> {
    let label = {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "浏览器状态锁异常".to_string())?;
        if inner.active_tab_id.as_deref() == Some(tab_id.as_str()) {
            inner.active_tab_id = None;
        }
        inner
            .tabs
            .remove(&tab_id)
            .map(|e| e.label)
            .unwrap_or_else(|| webview_label_for_tab(&tab_id))
    };
    if let Some(wv) = app.get_webview(&label) {
        let _ = wv.close();
    }
    Ok(())
}

#[tauri::command]
pub fn browser_open_external(url: String) -> Result<(), String> {
    let parsed = validate_navigable_url(&url)?;
    let target = parsed.to_string();
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &target])
            .spawn()
            .map_err(|e| format!("无法拉起系统浏览器：{e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("无法拉起系统浏览器：{e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("无法拉起系统浏览器：{e}"))?;
        return Ok(());
    }
}

#[tauri::command]
pub fn browser_clear_profile(
    app: AppHandle,
    state: State<'_, BrowserManagerState>,
) -> Result<(), String> {
    let labels: Vec<String> = {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "浏览器状态锁异常".to_string())?;
        inner.active_tab_id = None;
        inner.tabs.drain().map(|(_, e)| e.label).collect()
    };
    for label in labels {
        if let Some(wv) = app.get_webview(&label) {
            let _ = wv.close();
        }
    }
    if let Ok(dir) = browser_profile_dir(&app) {
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::create_dir_all(&dir);
    }
    Ok(())
}
