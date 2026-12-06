//! Network Path Tracing & Diagnostics engine (transplanted from Whilo-Trace)
//! integrated cleanly into Seamind's Development Workspace.

pub mod alerts;
pub mod budget;
pub mod changes;
pub mod compare;
pub mod geo;
pub mod manager;
pub mod probe;
pub mod report;
pub mod sim;
pub mod stats;
pub mod store;
pub mod types;

#[cfg(test)]
mod tests;

pub use manager::NetTraceState;

use base64::Engine as _;
use tauri::{AppHandle, State};
use types::{
    CompareSnapshot, HistoryStripSnapshot, NetTraceSettings, OverviewSnapshot, ReportExportResult,
    TargetConfigRow, TraceSnapshot,
};

#[tauri::command]
pub async fn development_nettrace_overview(
    app: AppHandle,
    state: State<'_, NetTraceState>,
    window_secs: i64,
    end_ms: Option<i64>,
    range_from_ms: Option<i64>,
    range_to_ms: Option<i64>,
    buckets: Option<u32>,
) -> Result<OverviewSnapshot, String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| {
        core.get_overview(window_secs, end_ms, range_from_ms, range_to_ms, buckets)
    })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn development_nettrace_trace(
    app: AppHandle,
    state: State<'_, NetTraceState>,
    target_id: i64,
    window_secs: i64,
    end_ms: Option<i64>,
    range_from_ms: Option<i64>,
    range_to_ms: Option<i64>,
    selected_ttl: Option<u8>,
    buckets: Option<u32>,
) -> Result<TraceSnapshot, String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| {
        core.get_trace(
            target_id,
            window_secs,
            end_ms,
            range_from_ms,
            range_to_ms,
            selected_ttl,
            buckets,
        )
    })
}

#[tauri::command]
pub async fn development_nettrace_history_strip(
    app: AppHandle,
    state: State<'_, NetTraceState>,
    target_id: Option<i64>,
    days: u32,
    end_ms: Option<i64>,
) -> Result<HistoryStripSnapshot, String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| core.get_history_strip(target_id, days, end_ms))
}

#[tauri::command]
pub async fn development_nettrace_add_target(
    app: AppHandle,
    state: State<'_, NetTraceState>,
    host: String,
    interval_ms: Option<u64>,
) -> Result<TargetConfigRow, String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| {
        core.add_target(&host, interval_ms.unwrap_or(2500))
    })
}

#[tauri::command]
pub async fn development_nettrace_remove_target(
    app: AppHandle,
    state: State<'_, NetTraceState>,
    target_id: i64,
) -> Result<(), String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| core.remove_target(target_id))
}

#[tauri::command]
pub async fn development_nettrace_set_paused(
    app: AppHandle,
    state: State<'_, NetTraceState>,
    target_id: i64,
    paused: bool,
) -> Result<(), String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| core.set_paused(target_id, paused))
}

#[tauri::command]
pub async fn development_nettrace_set_interval(
    app: AppHandle,
    state: State<'_, NetTraceState>,
    target_id: i64,
    interval_ms: u64,
) -> Result<(), String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| core.set_interval(target_id, interval_ms))
}

#[tauri::command]
pub async fn development_nettrace_reorder_rows(
    app: AppHandle,
    state: State<'_, NetTraceState>,
    row_keys: Vec<String>,
) -> Result<(), String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| core.reorder_rows(&row_keys))
}

#[tauri::command]
pub async fn development_nettrace_toggle_pin(
    app: AppHandle,
    state: State<'_, NetTraceState>,
    target_id: i64,
    ttl: u8,
) -> Result<bool, String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| core.toggle_pin(target_id, ttl))
}

#[tauri::command]
pub async fn development_nettrace_compare(
    app: AppHandle,
    state: State<'_, NetTraceState>,
    target_id: i64,
    from_a_ms: i64,
    to_a_ms: i64,
    from_b_ms: i64,
    to_b_ms: i64,
) -> Result<CompareSnapshot, String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| {
        core.compare_periods(target_id, from_a_ms, to_a_ms, from_b_ms, to_b_ms)
    })
}

#[tauri::command]
pub async fn development_nettrace_update_settings(
    app: AppHandle,
    state: State<'_, NetTraceState>,
    settings: NetTraceSettings,
) -> Result<NetTraceSettings, String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| core.update_settings(settings))
}

#[tauri::command]
pub async fn development_nettrace_set_home(
    app: AppHandle,
    state: State<'_, NetTraceState>,
    lat: Option<f64>,
    lon: Option<f64>,
) -> Result<NetTraceSettings, String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| core.set_home(lat, lon))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn development_nettrace_export_report(
    app: AppHandle,
    state: State<'_, NetTraceState>,
    target_id: i64,
    window_secs: i64,
    end_ms: Option<i64>,
    range_from_ms: Option<i64>,
    range_to_ms: Option<i64>,
    format: String,
    save_path: Option<String>,
    map_png_data_url: Option<String>,
) -> Result<ReportExportResult, String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| {
        core.export_report(
            target_id,
            window_secs,
            end_ms,
            range_from_ms,
            range_to_ms,
            &format,
            save_path.as_deref(),
            map_png_data_url.as_deref(),
        )
    })
}

#[tauri::command]
pub async fn development_nettrace_save_png(
    app: AppHandle,
    save_path: Option<String>,
    file_name: String,
    png_base64: String,
) -> Result<String, String> {
    let payload = png_base64
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(&png_base64);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|e| format!("PNG Base64 解码失败: {e}"))?;
    let target_path = if let Some(p) = save_path.filter(|s| !s.trim().is_empty()) {
        std::path::PathBuf::from(p)
    } else {
        let dir = crate::development::data_dir(&app)?
            .join("nettrace")
            .join("maps");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let clean: String = file_name
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let name = if clean.ends_with(".png") {
            clean
        } else {
            format!("{clean}.png")
        };
        dir.join(name)
    };
    if let Some(parent) = target_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&target_path, &bytes).map_err(|e| format!("保存路由地图图片失败: {e}"))?;
    Ok(crate::development::path_text(&target_path))
}

#[tauri::command]
pub async fn development_nettrace_clear_history(
    app: AppHandle,
    state: State<'_, NetTraceState>,
) -> Result<(), String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| core.clear_history())
}

#[tauri::command]
pub async fn development_nettrace_seed_sim_demo(
    app: AppHandle,
    state: State<'_, NetTraceState>,
) -> Result<OverviewSnapshot, String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| core.seed_sim_demo())
}

#[tauri::command]
pub async fn development_nettrace_ack_alerts(
    app: AppHandle,
    state: State<'_, NetTraceState>,
) -> Result<(), String> {
    let dir = crate::development::data_dir(&app)?;
    state.with_core(&dir, |core| {
        core.ack_alerts();
        Ok(())
    })
}
