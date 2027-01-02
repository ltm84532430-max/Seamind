//! `seamind-graph`: Native Rust Barnes-Hut force-directed graph layout engine.

pub mod model;
pub mod quadtree;
pub mod solver;

pub use model::{BodyState, EdgeLink, GraphForceConfig, GraphNodeInput};
pub use quadtree::BarnesHutQuadtree;
pub use solver::{ForceLayoutSession, GraphLayoutEngine};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn barnes_hut_layout_converges_and_encodes_binary_frame_for_1000_nodes() {
        let mut nodes = Vec::with_capacity(1000);
        for i in 0..1000 {
            let angle = (i as f32) * 2.3999632;
            let dist = 24.0 * ((i + 1) as f32).sqrt();
            nodes.push(GraphNodeInput {
                id: format!("n-{i}"),
                x: angle.cos() * dist,
                y: angle.sin() * dist,
                radius: 6.0,
                pinned: false,
            });
        }
        let mut links = Vec::with_capacity(1500);
        for i in 1..1000 {
            links.push((i, i / 2, 1.0));
            if i % 3 == 0 {
                links.push((i, (i * 7) % 1000, 2.0));
            }
        }

        let engine = GraphLayoutEngine::new();
        let frame = engine
            .sync_session(
                "vault".into(),
                1,
                &nodes,
                &links,
                GraphForceConfig::default(),
                true,
                8,
            )
            .unwrap();
        assert_eq!(frame.len(), 12 + 1000 * 8);
        let gen = u32::from_le_bytes(frame[0..4].try_into().unwrap());
        let count = u32::from_le_bytes(frame[8..12].try_into().unwrap());
        assert_eq!(gen, 1);
        assert_eq!(count, 1000);

        let next = engine.step_session("vault", 10).unwrap();
        assert_eq!(next.len(), 12 + 1000 * 8);
        assert!(engine.pin_node("vault", "n-0", 123.0, -45.0, true));
        let pinned_frame = engine.step_session("vault", 1).unwrap();
        let x0 = f32::from_le_bytes(pinned_frame[12..16].try_into().unwrap());
        let y0 = f32::from_le_bytes(pinned_frame[16..20].try_into().unwrap());
        assert!((x0 - 123.0).abs() < 1e-3);
        assert!((y0 - (-45.0)).abs() < 1e-3);
    }
}
