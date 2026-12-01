use serde::{Deserialize, Serialize};
use tauri::{plugin::{Builder, PluginHandle, TauriPlugin}, Manager, Runtime, State};

pub struct MobileMedia<R: Runtime>(PluginHandle<R>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PlayRequest {
    url: String,
    title: String,
    start_seconds: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SyncRequest {
    url: String,
    title: String,
    position_seconds: f64,
    playing: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeMediaStatus {
    active: bool,
    playing: bool,
    position_seconds: f64,
    duration_seconds: Option<f64>,
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("mobile-media")
        .setup(|app, api| {
            let handle = api.register_android_plugin("com.markmap.seamind", "MobileMediaPlugin")?;
            app.manage(MobileMedia(handle));
            Ok(())
        })
        .build()
}

#[tauri::command(async)]
pub fn mobile_media_play(
    state: State<'_, MobileMedia<tauri::Wry>>,
    url: String,
    title: String,
    start_seconds: f64,
) -> Result<(), String> {
    let parsed = url::Url::parse(&url).map_err(|error| error.to_string())?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        return Err("后台播放地址必须是 HTTPS。".into());
    }
    if !start_seconds.is_finite() || start_seconds < 0.0 {
        return Err("后台播放位置无效。".into());
    }
    state.0.run_mobile_plugin::<serde_json::Value>("play", PlayRequest {
        url, title: title.chars().take(200).collect(), start_seconds,
    }).map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn mobile_media_sync(
    state: State<'_, MobileMedia<tauri::Wry>>,
    url: String,
    title: String,
    position_seconds: f64,
    playing: bool,
) -> Result<(), String> {
    let parsed = url::Url::parse(&url).map_err(|error| error.to_string())?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() || !position_seconds.is_finite() || position_seconds < 0.0 {
        return Err("Invalid DASH playback state".into());
    }
    state.0.run_mobile_plugin::<serde_json::Value>("sync", SyncRequest {
        url, title: title.chars().take(200).collect(), position_seconds, playing,
    }).map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn mobile_media_pause(state: State<'_, MobileMedia<tauri::Wry>>) -> Result<(), String> {
    state.0.run_mobile_plugin::<serde_json::Value>("pause", ())
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command(async)]
pub fn mobile_media_status(state: State<'_, MobileMedia<tauri::Wry>>) -> Result<NativeMediaStatus, String> {
    state.0.run_mobile_plugin("status", ())
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn mobile_media_stop(state: State<'_, MobileMedia<tauri::Wry>>) -> Result<(), String> {
    state.0.run_mobile_plugin::<serde_json::Value>("stop", ())
        .map_err(|error| error.to_string())?;
    Ok(())
}
