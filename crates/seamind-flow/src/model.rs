//! Domain models for `seamind-flow` AST/CFG extraction and Sugiyama layered layout.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FlowNodeKind {
    Entry,
    Function,
    Branch,
    Loop,
    Return,
    Statement,
    Call,
    Exit,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowNode {
    pub id: String,
    pub label: String,
    pub kind: FlowNodeKind,
    pub start_line: u32,
    pub end_line: u32,
    pub width: f32,
    pub height: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlowEdge {
    pub id: String,
    pub source: String,
    pub target: String,
    pub label: Option<String>,
    pub is_back_edge: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PositionedFlowNode {
    pub id: String,
    pub label: String,
    pub kind: FlowNodeKind,
    pub start_line: u32,
    pub end_line: u32,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub layer: usize,
    pub order: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PositionedFlowGraph {
    pub language: String,
    pub nodes: Vec<PositionedFlowNode>,
    pub edges: Vec<FlowEdge>,
    pub width: f32,
    pub height: f32,
    pub layer_count: usize,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SugiyamaConfig {
    pub horizontal_gap: f32,
    pub vertical_gap: f32,
    pub padding: f32,
    pub barycenter_sweeps: usize,
}

impl Default for SugiyamaConfig {
    fn default() -> Self {
        Self {
            horizontal_gap: 44.0,
            vertical_gap: 56.0,
            padding: 36.0,
            barycenter_sweeps: 4,
        }
    }
}
