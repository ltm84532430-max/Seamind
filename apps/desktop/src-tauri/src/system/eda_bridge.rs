use std::collections::HashMap;
use std::sync::Mutex;

use seamind_eda::{
    analyze_truth_table, builtin_eda_presets, export_nand2tetris_hdl, export_verilog,
    extract_truth_table_from_session, import_logisim_circ, parse_boolean_expression,
    synthesize_project, CircuitEvalSnapshot, CombinationalAnalysis, EdaProject, EdaSession,
    SynthesizeRequest, TruthTableOutput,
};
use tauri::State;

#[derive(Default)]
pub struct EdaEngineState {
    sessions: Mutex<HashMap<String, EdaSession>>,
}

#[tauri::command]
pub fn eda_get_presets() -> Vec<EdaProject> {
    builtin_eda_presets()
}

#[tauri::command]
pub fn eda_sync_project(
    state: State<'_, EdaEngineState>,
    session_id: String,
    project: EdaProject,
    path: Vec<String>,
) -> Result<CircuitEvalSnapshot, String> {
    let mut map = state
        .sessions
        .lock()
        .map_err(|_| "EDA 引擎状态锁异常".to_string())?;
    if let Some(sess) = map.get_mut(&session_id) {
        sess.sync_project(project)?;
        sess.snapshot(&path)
    } else {
        let sess = EdaSession::new(project)?;
        let snap = sess.snapshot(&path)?;
        map.insert(session_id, sess);
        Ok(snap)
    }
}

#[tauri::command]
pub fn eda_reset_session(
    state: State<'_, EdaEngineState>,
    session_id: String,
    project: EdaProject,
    path: Vec<String>,
) -> Result<CircuitEvalSnapshot, String> {
    let mut map = state
        .sessions
        .lock()
        .map_err(|_| "EDA 引擎状态锁异常".to_string())?;
    let sess = EdaSession::new(project)?;
    let snap = sess.snapshot(&path)?;
    map.insert(session_id, sess);
    Ok(snap)
}

#[tauri::command]
pub fn eda_set_input(
    state: State<'_, EdaEngineState>,
    session_id: String,
    path: Vec<String>,
    node_id: String,
    value: u64,
) -> Result<CircuitEvalSnapshot, String> {
    let mut map = state
        .sessions
        .lock()
        .map_err(|_| "EDA 引擎状态锁异常".to_string())?;
    let sess = map
        .get_mut(&session_id)
        .ok_or_else(|| "EDA 会话尚未初始化".to_string())?;
    sess.set_input_value(&path, &node_id, value)?;
    sess.snapshot(&path)
}

#[tauri::command]
pub fn eda_tick_clock(
    state: State<'_, EdaEngineState>,
    session_id: String,
    path: Vec<String>,
    half_cycles: u32,
) -> Result<CircuitEvalSnapshot, String> {
    let mut map = state
        .sessions
        .lock()
        .map_err(|_| "EDA 引擎状态锁异常".to_string())?;
    let sess = map
        .get_mut(&session_id)
        .ok_or_else(|| "EDA 会话尚未初始化".to_string())?;
    sess.tick_clock(half_cycles);
    sess.snapshot(&path)
}

#[tauri::command]
pub fn eda_edit_memory(
    state: State<'_, EdaEngineState>,
    session_id: String,
    path: Vec<String>,
    node_id: String,
    addr: usize,
    value: u64,
) -> Result<CircuitEvalSnapshot, String> {
    let mut map = state
        .sessions
        .lock()
        .map_err(|_| "EDA 引擎状态锁异常".to_string())?;
    let sess = map
        .get_mut(&session_id)
        .ok_or_else(|| "EDA 会话尚未初始化".to_string())?;
    sess.edit_memory_word(&path, &node_id, addr, value)?;
    sess.snapshot(&path)
}

#[tauri::command]
pub fn eda_get_snapshot(
    state: State<'_, EdaEngineState>,
    session_id: String,
    path: Vec<String>,
) -> Result<CircuitEvalSnapshot, String> {
    let map = state
        .sessions
        .lock()
        .map_err(|_| "EDA 引擎状态锁异常".to_string())?;
    let sess = map
        .get(&session_id)
        .ok_or_else(|| "EDA 会话尚未初始化".to_string())?;
    sess.snapshot(&path)
}

#[tauri::command]
pub fn eda_analyze_circuit(
    state: State<'_, EdaEngineState>,
    session_id: String,
    path: Vec<String>,
) -> Result<CombinationalAnalysis, String> {
    let map = state
        .sessions
        .lock()
        .map_err(|_| "EDA 引擎状态锁异常".to_string())?;
    let sess = map
        .get(&session_id)
        .ok_or_else(|| "EDA 会话尚未初始化".to_string())?;
    extract_truth_table_from_session(sess, &path)
}

#[tauri::command]
pub fn eda_analyze_truth_table(
    inputs: Vec<String>,
    outputs: Vec<TruthTableOutput>,
) -> Result<CombinationalAnalysis, String> {
    analyze_truth_table(inputs, outputs, None, false)
}

#[tauri::command]
pub fn eda_parse_expression(
    expr: String,
    output_name: Option<String>,
) -> Result<CombinationalAnalysis, String> {
    parse_boolean_expression(&expr, output_name.as_deref())
}

#[tauri::command]
pub fn eda_synthesize_circuit(req: SynthesizeRequest) -> Result<EdaProject, String> {
    synthesize_project(&req)
}

#[tauri::command]
pub fn eda_export_hdl(project: EdaProject, format: String) -> Result<String, String> {
    match format.to_ascii_lowercase().as_str() {
        "verilog" | "v" => Ok(export_verilog(&project)),
        "hdl" | "nand2tetris" => Ok(export_nand2tetris_hdl(&project)),
        "json" => serde_json::to_string_pretty(&project).map_err(|e| format!("JSON 序列化失败: {e}")),
        other => Err(format!("不支持的导出格式: {other}")),
    }
}

#[tauri::command]
pub fn eda_import_circ(xml: String) -> Result<EdaProject, String> {
    import_logisim_circ(&xml)
}
