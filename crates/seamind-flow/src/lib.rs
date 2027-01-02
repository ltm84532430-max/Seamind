//! `seamind-flow`: Native Rust tree-sitter CFG extraction + Sugiyama layered layout engine.

pub mod extractor;
pub mod model;
pub mod sugiyama;

pub use extractor::{create_extractor, CfgBuilder, LanguageFlowExtractor};
pub use model::{
    FlowEdge, FlowNode, FlowNodeKind, PositionedFlowGraph, PositionedFlowNode, SugiyamaConfig,
};
pub use sugiyama::SugiyamaLayoutEngine;

/// High-level OOP Facade parsing `source` with `tree-sitter` and running Sugiyama layout.
pub struct CodeFlowEngine;

impl CodeFlowEngine {
    pub fn analyze_and_layout(
        language: &str,
        source: &str,
        config: SugiyamaConfig,
    ) -> Result<PositionedFlowGraph, String> {
        let extractor = create_extractor(language);
        let (nodes, edges) = CfgBuilder::extract(extractor.as_ref(), source)?;
        Ok(SugiyamaLayoutEngine::layout(
            extractor.language_name().to_string(),
            &nodes,
            &edges,
            config,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_and_lays_out_python_and_rust_control_flow_graphs() {
        let py = r#"
def buy(symbol, qty):
    if qty <= 0:
        return False
    for i in range(qty):
        record_fill(symbol, i)
    return True
"#;
        let py_graph =
            CodeFlowEngine::analyze_and_layout("python", py, SugiyamaConfig::default()).unwrap();
        assert!(py_graph.nodes.len() >= 6);
        assert!(py_graph.edges.iter().any(|e| e.is_back_edge));
        assert!(py_graph.layer_count >= 4);
        assert!(py_graph.width > 0.0 && py_graph.height > 0.0);

        let rs = r#"
fn compute(n: i32) -> i32 {
    let mut acc = 0;
    for i in 0..n {
        if i % 2 == 0 {
            acc += i;
        }
    }
    return acc;
}
"#;
        let rs_graph =
            CodeFlowEngine::analyze_and_layout("rust", rs, SugiyamaConfig::default()).unwrap();
        assert!(rs_graph.nodes.len() >= 6);
        assert_eq!(rs_graph.language, "rust");
    }
}
