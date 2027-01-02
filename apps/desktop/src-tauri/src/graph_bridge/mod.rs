//! Tauri Desktop Bridge for `seamind-graph` (Rust Barnes-Hut Force Layout + Zero-Copy Float32Array).

use seamind_graph::{GraphForceConfig, GraphLayoutEngine, GraphNodeInput};
use std::sync::Arc;
use tauri::ipc::Response;
use tauri::State;

pub struct GraphLayoutEngineState {
    engine: Arc<GraphLayoutEngine>,
}

impl Default for GraphLayoutEngineState {
    fn default() -> Self {
        Self {
            engine: Arc::new(GraphLayoutEngine::new()),
        }
    }
}

#[tauri::command]
pub async fn graph_layout_sync(
    state: State<'_, GraphLayoutEngineState>,
    session_id: String,
    generation: u32,
    nodes: Vec<GraphNodeInput>,
    links: Vec<(usize, usize, f32)>,
    forces: Option<GraphForceConfig>,
    reheat: bool,
    warmup_steps: Option<usize>,
) -> Result<Response, String> {
    let engine = Arc::clone(&state.engine);
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        engine.sync_session(
            session_id,
            generation,
            &nodes,
            &links,
            forces.unwrap_or_default(),
            reheat,
            warmup_steps.unwrap_or(2).min(64),
        )
    })
    .await
    .map_err(|e| format!("Graph sync task error: {e}"))??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn graph_layout_step(
    state: State<'_, GraphLayoutEngineState>,
    session_id: String,
    iterations: Option<usize>,
) -> Result<Response, String> {
    let engine = Arc::clone(&state.engine);
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        engine.step_session(&session_id, iterations.unwrap_or(2))
    })
    .await
    .map_err(|e| format!("Graph step task error: {e}"))??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub fn graph_layout_update_forces(
    state: State<'_, GraphLayoutEngineState>,
    session_id: String,
    forces: GraphForceConfig,
) -> bool {
    state.engine.update_forces(&session_id, forces)
}

#[tauri::command]
pub fn graph_layout_pin(
    state: State<'_, GraphLayoutEngineState>,
    session_id: String,
    id: String,
    x: f32,
    y: f32,
    pinned: bool,
) -> bool {
    state.engine.pin_node(&session_id, &id, x, y, pinned)
}

#[tauri::command]
pub fn graph_layout_release(
    state: State<'_, GraphLayoutEngineState>,
    session_id: String,
    id: String,
) -> bool {
    state.engine.release_node(&session_id, &id)
}

#[tauri::command]
pub fn graph_layout_dispose(
    state: State<'_, GraphLayoutEngineState>,
    session_id: String,
) -> bool {
    state.engine.dispose_session(&session_id)
}
