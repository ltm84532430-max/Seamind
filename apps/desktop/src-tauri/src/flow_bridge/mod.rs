//! Tauri Desktop Bridge for `seamind-flow` (Rust tree-sitter CFG + Sugiyama Layered Layout).

use seamind_flow::{
    CodeFlowEngine, FlowEdge, FlowNode, PositionedFlowGraph, SugiyamaConfig, SugiyamaLayoutEngine,
};

#[tauri::command]
pub async fn flow_analyze_and_layout(
    language: String,
    source: String,
    config: Option<SugiyamaConfig>,
) -> Result<PositionedFlowGraph, String> {
    tauri::async_runtime::spawn_blocking(move || {
        CodeFlowEngine::analyze_and_layout(&language, &source, config.unwrap_or_default())
    })
    .await
    .map_err(|e| format!("Code flow analysis task error: {e}"))?
}

#[tauri::command]
pub async fn flow_layout_graph(
    language: String,
    nodes: Vec<FlowNode>,
    edges: Vec<FlowEdge>,
    config: Option<SugiyamaConfig>,
) -> Result<PositionedFlowGraph, String> {
    tauri::async_runtime::spawn_blocking(move || {
        SugiyamaLayoutEngine::layout(language, &nodes, &edges, config.unwrap_or_default())
    })
    .await
    .map_err(|e| format!("Sugiyama layout task error: {e}"))
}
