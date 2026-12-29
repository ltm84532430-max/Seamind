use std::collections::HashMap;
use std::sync::Mutex;

use base64::Engine as _;
use seamind_net::{
    builtin_net_presets, CommandRunResult, LinkPatch, NetSession, NetSessionSnapshot, NetTopology,
    NodeInspectSnapshot,
};
use tauri::State;

#[derive(Default)]
pub struct NetLabEngineState {
    sessions: Mutex<HashMap<String, NetSession>>,
}

#[tauri::command]
pub fn net_get_presets() -> Vec<NetTopology> {
    builtin_net_presets()
}

#[tauri::command]
pub fn net_sync_topology(
    state: State<'_, NetLabEngineState>,
    session_id: String,
    topology: NetTopology,
) -> Result<NetSessionSnapshot, String> {
    let mut map = state
        .sessions
        .lock()
        .map_err(|_| "网络仿真引擎状态锁异常".to_string())?;
    if let Some(sess) = map.get_mut(&session_id) {
        sess.sync_topology(topology);
        Ok(sess.snapshot())
    } else {
        let sess = NetSession::new(topology);
        let snap = sess.snapshot();
        map.insert(session_id, sess);
        Ok(snap)
    }
}

#[tauri::command]
pub fn net_reset_session(
    state: State<'_, NetLabEngineState>,
    session_id: String,
    topology: NetTopology,
) -> Result<NetSessionSnapshot, String> {
    let mut map = state
        .sessions
        .lock()
        .map_err(|_| "网络仿真引擎状态锁异常".to_string())?;
    let sess = NetSession::new(topology);
    let snap = sess.snapshot();
    map.insert(session_id, sess);
    Ok(snap)
}

#[tauri::command]
pub fn net_update_link(
    state: State<'_, NetLabEngineState>,
    session_id: String,
    link_id: String,
    patch: LinkPatch,
) -> Result<NetSessionSnapshot, String> {
    let mut map = state
        .sessions
        .lock()
        .map_err(|_| "网络仿真引擎状态锁异常".to_string())?;
    let sess = map
        .get_mut(&session_id)
        .ok_or_else(|| "网络仿真会话尚未初始化".to_string())?;
    sess.update_link(&link_id, patch)?;
    Ok(sess.snapshot())
}

#[tauri::command]
pub fn net_run_command(
    state: State<'_, NetLabEngineState>,
    session_id: String,
    node_id: String,
    command_line: String,
) -> Result<CommandRunResult, String> {
    let mut map = state
        .sessions
        .lock()
        .map_err(|_| "网络仿真引擎状态锁异常".to_string())?;
    let sess = map
        .get_mut(&session_id)
        .ok_or_else(|| "网络仿真会话尚未初始化".to_string())?;
    sess.run_command(&node_id, &command_line)
}

#[tauri::command]
pub fn net_step_events(
    state: State<'_, NetLabEngineState>,
    session_id: String,
    max_events: usize,
) -> Result<NetSessionSnapshot, String> {
    let mut map = state
        .sessions
        .lock()
        .map_err(|_| "网络仿真引擎状态锁异常".to_string())?;
    let sess = map
        .get_mut(&session_id)
        .ok_or_else(|| "网络仿真会话尚未初始化".to_string())?;
    sess.step_events(max_events.clamp(1, 2000));
    Ok(sess.snapshot())
}

#[tauri::command]
pub fn net_run_until_idle(
    state: State<'_, NetLabEngineState>,
    session_id: String,
    max_events: Option<usize>,
) -> Result<NetSessionSnapshot, String> {
    let mut map = state
        .sessions
        .lock()
        .map_err(|_| "网络仿真引擎状态锁异常".to_string())?;
    let sess = map
        .get_mut(&session_id)
        .ok_or_else(|| "网络仿真会话尚未初始化".to_string())?;
    sess.run_until_idle(max_events.unwrap_or(1000).clamp(1, 5000));
    Ok(sess.snapshot())
}

#[tauri::command]
pub fn net_inspect_node(
    state: State<'_, NetLabEngineState>,
    session_id: String,
    node_id: String,
) -> Result<NodeInspectSnapshot, String> {
    let map = state
        .sessions
        .lock()
        .map_err(|_| "网络仿真引擎状态锁异常".to_string())?;
    let sess = map
        .get(&session_id)
        .ok_or_else(|| "网络仿真会话尚未初始化".to_string())?;
    sess.inspect_node(&node_id)
}

#[tauri::command]
pub fn net_export_pcap(
    state: State<'_, NetLabEngineState>,
    session_id: String,
    link_id: Option<String>,
    node_id: Option<String>,
) -> Result<String, String> {
    let map = state
        .sessions
        .lock()
        .map_err(|_| "网络仿真引擎状态锁异常".to_string())?;
    let sess = map
        .get(&session_id)
        .ok_or_else(|| "网络仿真会话尚未初始化".to_string())?;
    let raw = sess.export_pcap(link_id.as_deref(), node_id.as_deref());
    Ok(base64::engine::general_purpose::STANDARD.encode(raw))
}
