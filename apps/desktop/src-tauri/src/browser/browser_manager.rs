use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::window::Color;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, State, WebviewBuilder,
    WebviewUrl,
};
use url::Url;

const MAX_LIVE_WEBVIEWS: usize = 6;

/// Returns true for standard OAuth / SSO sign-in popup endpoints that rely on `window.opener`
/// communication back to the initiating page (e.g. "Sign in with Google / GitHub / Microsoft").
fn is_oauth_popup_url(url: &Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    let path = url.path().to_ascii_lowercase();
    let is_auth_host = host == "accounts.google.com"
        || host == "login.microsoftonline.com"
        || host == "login.live.com"
        || host == "appleid.apple.com"
        || host == "open.weixin.qq.com"
        || host == "graph.qq.com"
        || host == "auth0.com"
        || host.ends_with(".auth0.com")
        || host == "github.com" && (path.starts_with("/login") || path.starts_with("/sessions"));
    if is_auth_host {
        return true;
    }
    path.contains("/oauth")
        || path.contains("/oidc/")
        || path.contains("/authorize")
        || path.contains("/sso/")
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserViewportBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserProxyStatus {
    pub active_proxy: Option<String>,
    pub detected_system_proxy: Option<String>,
    pub custom_proxy: Option<String>,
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
    /// Serializes child WebView2 creation so concurrent openTab calls never collide on a label.
    create_lock: tokio::sync::Mutex<()>,
}

#[derive(Default)]
struct BrowserInner {
    tabs: HashMap<String, LiveTabEntry>,
    active_tab_id: Option<String>,
    visible: bool,
    last_bounds: Option<BrowserViewportBounds>,
    /// Proxy URL locked into the active WebView2 browser-profile environment.
    env_proxy: Option<String>,
    env_proxy_initialized: bool,
    /// Active page color scheme ("light" | "warm" | "dark").
    color_scheme: String,
}

fn normalize_color_scheme(raw: Option<&str>) -> &'static str {
    match raw.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
        Some("dark") => "dark",
        Some("warm") => "warm",
        _ => "light",
    }
}

fn background_color_for_scheme(scheme: &str) -> Color {
    match scheme {
        "dark" => Color(15, 20, 29, 255),
        "warm" => Color(248, 244, 236, 255),
        _ => Color(255, 255, 255, 255),
    }
}

fn page_theme_eval_script(scheme: &str) -> &'static str {
    match scheme {
        "warm" => {
            "(function(){try{var id='__seamind_page_theme__';var el=document.getElementById(id);if(!el){el=document.createElement('style');el.id=id;(document.head||document.documentElement).appendChild(el);}el.textContent='html{color-scheme:light !important;background-color:#f8f4ec !important;filter:sepia(0.075) brightness(0.985) !important;}body{background-color:#f8f4ec;}';}catch(_){}})();"
        }
        "light" => {
            "(function(){try{var el=document.getElementById('__seamind_page_theme__');if(el)el.remove();document.documentElement.style.colorScheme='light';}catch(_){}})();"
        }
        _ => {
            "(function(){try{var el=document.getElementById('__seamind_page_theme__');if(el)el.remove();document.documentElement.style.colorScheme='';}catch(_){}})();"
        }
    }
}

#[cfg(target_os = "windows")]
fn apply_native_preferred_color_scheme(wv: &tauri::Webview, scheme: &str) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_13, COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK,
        COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT,
    };
    use windows_core::Interface;

    let target = if scheme == "dark" {
        COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK
    } else {
        COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT
    };
    let _ = wv.with_webview(move |platform_wv| unsafe {
        if let Ok(core) = platform_wv.controller().CoreWebView2() {
            if let Ok(core13) = core.cast::<ICoreWebView2_13>() {
                if let Ok(profile) = core13.Profile() {
                    let _ = profile.SetPreferredColorScheme(target);
                }
            }
        }
    });
}

#[cfg(not(target_os = "windows"))]
fn apply_native_preferred_color_scheme(_wv: &tauri::Webview, _scheme: &str) {}

fn apply_webview_color_scheme(wv: &tauri::Webview, scheme: &str) {
    let _ = wv.set_background_color(Some(background_color_for_scheme(scheme)));
    apply_native_preferred_color_scheme(wv, scheme);
    let _ = wv.eval(page_theme_eval_script(scheme));
}

pub fn webview_label_for_tab(tab_id: &str) -> String {
    let clean: String = tab_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(36)
        .collect();
    format!("seamind-browser-{clean}")
}

/// Resolves the effective proxy URL from Seamind custom proxy settings, Windows system proxy
/// registry (`ProxyEnable` + `ProxyServer`), or standard proxy environment variables.
pub fn resolve_effective_browser_proxy() -> Option<String> {
    crate::youtube_net::load_settings()
        .proxy_url
        .or_else(crate::youtube_net::detected_system_proxy)
        .or_else(|| {
            [
                "HTTPS_PROXY",
                "https_proxy",
                "HTTP_PROXY",
                "http_proxy",
                "ALL_PROXY",
                "all_proxy",
            ]
            .into_iter()
            .find_map(|key| {
                std::env::var(key).ok().and_then(|val| {
                    crate::youtube_net::normalize_proxy_url(&val)
                        .ok()
                        .flatten()
                })
            })
        })
}

/// Normalizes a proxy URL into the `http://host:port` or `socks5://host:port` form accepted by
/// `tauri-runtime-wry`'s `WebviewBuilder::proxy_url`.
fn proxy_url_for_webview(raw: &str) -> Option<Url> {
    let parsed = Url::parse(raw.trim()).ok()?;
    let host = parsed.host_str()?;
    let port = parsed.port_or_known_default()?;
    let scheme = match parsed.scheme() {
        "http" | "https" => "http",
        "socks5" | "socks5h" => "socks5",
        _ => return None,
    };
    Url::parse(&format!("{scheme}://{host}:{port}")).ok()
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

/// Ensures Windows sibling clipping (`WS_CLIPSIBLINGS`) on both the main shell WebView2 and the
/// embedded browser child WebView2, and explicitly raises the child HWND to `HWND_TOP` so the
/// main window's GPU/CSS repaints never paint over the embedded browser page.
#[cfg(target_os = "windows")]
fn ensure_child_z_order(app: &AppHandle, child: &tauri::Webview) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_STYLE, HWND_TOP, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, WS_CLIPSIBLINGS,
    };

    if let Some(main_wv) = app.get_webview("main") {
        let _ = main_wv.with_webview(|platform_wv| unsafe {
            let mut hwnd = Default::default();
            if platform_wv.controller().ParentWindow(&mut hwnd).is_ok() && !hwnd.0.is_null() {
                let raw_hwnd = hwnd.0;
                let style = GetWindowLongPtrW(raw_hwnd, GWL_STYLE);
                if (style & WS_CLIPSIBLINGS as isize) == 0 {
                    SetWindowLongPtrW(raw_hwnd, GWL_STYLE, style | WS_CLIPSIBLINGS as isize);
                }
            }
        });
    }

    let _ = child.with_webview(|platform_wv| unsafe {
        let mut hwnd = Default::default();
        if platform_wv.controller().ParentWindow(&mut hwnd).is_ok() && !hwnd.0.is_null() {
            let raw_hwnd = hwnd.0;
            let style = GetWindowLongPtrW(raw_hwnd, GWL_STYLE);
            if (style & WS_CLIPSIBLINGS as isize) == 0 {
                SetWindowLongPtrW(raw_hwnd, GWL_STYLE, style | WS_CLIPSIBLINGS as isize);
            }
            SetWindowPos(
                raw_hwnd,
                HWND_TOP,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
    });
}

#[cfg(not(target_os = "windows"))]
fn ensure_child_z_order(_app: &AppHandle, _child: &tauri::Webview) {}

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
pub fn browser_get_proxy_status(
    state: State<'_, BrowserManagerState>,
) -> Result<BrowserProxyStatus, String> {
    let custom_proxy = crate::youtube_net::load_settings().proxy_url;
    let detected_system_proxy = crate::youtube_net::detected_system_proxy();
    let effective = resolve_effective_browser_proxy();
    let active_proxy = state
        .inner
        .lock()
        .ok()
        .and_then(|inner| {
            if inner.env_proxy_initialized {
                inner.env_proxy.clone()
            } else {
                effective.clone()
            }
        })
        .or(effective);
    Ok(BrowserProxyStatus {
        active_proxy,
        detected_system_proxy,
        custom_proxy,
    })
}

#[tauri::command]
pub async fn browser_reload_proxy(
    app: AppHandle,
    state: State<'_, BrowserManagerState>,
) -> Result<BrowserProxyStatus, String> {
    let _guard = state.create_lock.lock().await;
    let labels: Vec<String> = {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "浏览器状态锁异常".to_string())?;
        inner.active_tab_id = None;
        inner.env_proxy_initialized = false;
        inner.env_proxy = None;
        inner.tabs.drain().map(|(_, e)| e.label).collect()
    };
    for label in labels {
        if let Some(wv) = app.get_webview(&label) {
            let _ = wv.close();
        }
    }
    let custom_proxy = crate::youtube_net::load_settings().proxy_url;
    let detected_system_proxy = crate::youtube_net::detected_system_proxy();
    let active_proxy = resolve_effective_browser_proxy();
    Ok(BrowserProxyStatus {
        active_proxy,
        detected_system_proxy,
        custom_proxy,
    })
}

/// Async command so `Window::add_child` never runs synchronously on the Windows UI message thread.
#[tauri::command]
pub async fn browser_open_tab(
    app: AppHandle,
    state: State<'_, BrowserManagerState>,
    tab_id: String,
    url: String,
    bounds: BrowserViewportBounds,
    visible: bool,
    incognito: Option<bool>,
    color_scheme: Option<String>,
) -> Result<(), String> {
    let _create_guard = state.create_lock.lock().await;
    let parsed_url = validate_navigable_url(&url)?;
    let label = webview_label_for_tab(&tab_id);
    let main_win = app
        .get_window("main")
        .ok_or_else(|| "无法定位 Seamind 主窗口".to_string())?;

    // Hide all other live browser tabs first and resolve environment proxy consistently
    let (env_proxy, active_scheme): (Option<String>, &'static str) = {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "浏览器状态锁异常".to_string())?;
        let scheme = if let Some(req) = color_scheme.as_deref() {
            let norm = normalize_color_scheme(Some(req));
            inner.color_scheme = norm.to_string();
            norm
        } else if inner.color_scheme.is_empty() {
            inner.color_scheme = "light".to_string();
            "light"
        } else {
            normalize_color_scheme(Some(inner.color_scheme.as_str()))
        };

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
            apply_webview_color_scheme(&existing, scheme);
            let _ = existing.navigate(parsed_url);
            if visible && bounds.width >= 40.0 && bounds.height >= 40.0 {
                let _ = existing.show();
                ensure_child_z_order(&app, &existing);
            } else {
                let _ = existing.hide();
            }
            if let Some(entry) = inner.tabs.get_mut(&tab_id) {
                entry.last_used_ms = now_ms();
            }
            return Ok(());
        }

        evict_lru_tabs_if_needed(&app, &mut inner, &tab_id);

        if !inner.env_proxy_initialized || inner.tabs.is_empty() {
            inner.env_proxy = resolve_effective_browser_proxy();
            inner.env_proxy_initialized = true;
        }
        (inner.env_proxy.clone(), scheme)
    };

    let tab_id_nav = tab_id.clone();
    let app_nav = app.clone();
    let tab_id_load = tab_id.clone();
    let app_load = app.clone();
    let tab_id_new = tab_id.clone();
    let app_new = app.clone();

    // Keep WebView2's native Edge/Chromium User-Agent intact so Sec-CH-UA client hints match the
    // actual runtime version (improves Google / GitHub / WebAuthn sign-in compatibility).
    let mut builder = WebviewBuilder::new(&label, WebviewUrl::External(parsed_url))
        .background_color(background_color_for_scheme(active_scheme))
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
        .on_page_load(move |wv, payload| {
            let stage = match payload.event() {
                PageLoadEvent::Started => "started",
                PageLoadEvent::Finished => {
                    if let Some(mgr) = app_load.try_state::<BrowserManagerState>() {
                        if let Ok(inner) = mgr.inner.lock() {
                            let scheme = normalize_color_scheme(Some(inner.color_scheme.as_str()));
                            let _ = wv.eval(page_theme_eval_script(scheme));
                        }
                    }
                    "finished"
                }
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
                if is_oauth_popup_url(&target_url) {
                    return NewWindowResponse::Allow;
                }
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

    // Always isolate browser child WebView2 into browser-profile so its proxy args never clash
    // with the main shell WebView2's default data directory (even in incognito mode).
    if let Ok(profile_dir) = browser_profile_dir(&app) {
        builder = builder.data_directory(profile_dir);
    }
    if incognito.unwrap_or(false) {
        builder = builder.incognito(true);
    }
    if let Some(proxy_url) = env_proxy.as_deref().and_then(proxy_url_for_webview) {
        builder = builder.proxy_url(proxy_url);
    }

    let pos = LogicalPosition::new(bounds.x.max(0.0), bounds.y.max(0.0));
    let size = LogicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0));
    let child = tokio::task::spawn_blocking(move || {
        main_win
            .add_child(builder, pos, size)
            .map_err(|e| format!("创建嵌入式浏览器视图失败：{e}"))
    })
    .await
    .map_err(|e| format!("浏览器视图初始化任务异常：{e}"))??;

    apply_webview_color_scheme(&child, active_scheme);

    if visible && bounds.width >= 40.0 && bounds.height >= 40.0 {
        let _ = child.set_bounds(to_tauri_rect(bounds));
        let _ = child.show();
        ensure_child_z_order(&app, &child);
    } else {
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
                ensure_child_z_order(&app, &wv);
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
                ensure_child_z_order(&app, &wv);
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
                    ensure_child_z_order(&app, &wv);
                } else {
                    let _ = wv.hide();
                }
            } else {
                let _ = wv.show();
                ensure_child_z_order(&app, &wv);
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
        use std::ptr::null;
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let target = target.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let operation = [b'o' as u16, b'p' as u16, b'e' as u16, b'n' as u16, 0];
        // ShellExecuteW hands the URL directly to the registered handler.
        let result = unsafe {
            ShellExecuteW(std::ptr::null_mut(), operation.as_ptr(), target.as_ptr(), null(), null(), SW_SHOWNORMAL)
        };
        if (result as isize) <= 32 {
            return Err(format!("无法拉起系统浏览器（错误码 {}）", result as isize));
        }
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
pub fn browser_set_color_scheme(
    app: AppHandle,
    state: State<'_, BrowserManagerState>,
    scheme: String,
) -> Result<(), String> {
    let normalized = normalize_color_scheme(Some(scheme.as_str()));
    let labels: Vec<String> = {
        let mut inner = state
            .inner
            .lock()
            .map_err(|_| "浏览器状态锁异常".to_string())?;
        inner.color_scheme = normalized.to_string();
        inner.tabs.values().map(|e| e.label.clone()).collect()
    };
    for label in labels {
        if let Some(wv) = app.get_webview(&label) {
            apply_webview_color_scheme(&wv, normalized);
        }
    }
    Ok(())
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
        inner.env_proxy_initialized = false;
        inner.env_proxy = None;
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
