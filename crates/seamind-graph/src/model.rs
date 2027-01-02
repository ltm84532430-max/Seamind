//! Domain value objects for `seamind-graph`.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNodeInput {
    pub id: String,
    pub x: f32,
    pub y: f32,
    pub radius: f32,
    #[serde(default)]
    pub pinned: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphForceConfig {
    pub center_force: f32,
    pub repel_force: f32,
    pub link_force: f32,
    pub link_distance: f32,
}

impl Default for GraphForceConfig {
    fn default() -> Self {
        Self {
            center_force: 0.32,
            repel_force: 10.0,
            link_force: 0.45,
            link_distance: 140.0,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct BodyState {
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub radius: f32,
    pub pinned: bool,
}

#[derive(Debug, Clone, Copy)]
pub struct EdgeLink {
    pub source: usize,
    pub target: usize,
    pub weight: f32,
}
