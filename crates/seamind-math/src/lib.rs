//! `seamind-math`: Native multi-threaded Rust numerical & 3D mesh generation engine.

pub mod binary;
pub mod expr;
pub mod fields;
pub mod surface;

pub use binary::{encode_f64_slice_binary, encode_surface_mesh_binary};
pub use expr::CompiledExpr;
pub use fields::{CltParentDistribution, NumericalFieldEngine, Streamline3dRequest};
pub use surface::{
    GeneratedSurfaceMesh, SurfaceKind, SurfaceLayer, SurfaceMeshRequest, SurfaceMeshSolver,
};

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn bytecode_vm_evaluates_implicit_mul_trig_and_partials() {
        let mut params = HashMap::new();
        params.insert("a".to_string(), 2.0);
        let expr = CompiledExpr::compile("a*sin(x) + 3y^2", &["x", "y"], &params).unwrap();
        let v = expr.eval2(std::f64::consts::FRAC_PI_2, 2.0);
        assert!((v - 14.0).abs() < 1e-9);
        let dy = expr.partial([0.0, 2.0, 0.0, 0.0], 1);
        assert!((dy - 12.0).abs() < 1e-4);
    }

    #[test]
    fn surface_solver_builds_explicit_parametric_and_implicit_meshes_and_encodes_binary() {
        let graph = SurfaceMeshSolver::build(&SurfaceMeshRequest {
            kind: SurfaceKind::Graph,
            formulas: vec!["sin(x)*cos(y)".into()],
            bounds: [-3.0, 3.0, -3.0, 3.0, -2.0, 2.0],
            disk: false,
            samples: 32,
            layer: SurfaceLayer::Value,
            params: HashMap::new(),
        })
        .unwrap();
        assert_eq!(graph.positions.len(), 33 * 33 * 3);
        assert_eq!(graph.indices.len(), 32 * 32 * 6);
        let bin = encode_surface_mesh_binary(&graph);
        assert_eq!(bin.len(), 16 + graph.positions.len() * 4 + graph.indices.len() * 4);

        // Implicit unit sphere x^2 + y^2 + z^2 - 1 = 0
        let sphere = SurfaceMeshSolver::build(&SurfaceMeshRequest {
            kind: SurfaceKind::Implicit,
            formulas: vec!["x^2 + y^2 + z^2 - 1".into()],
            bounds: [-1.5, 1.5, -1.5, 1.5, -1.5, 1.5],
            disk: false,
            samples: 18,
            layer: SurfaceLayer::Value,
            params: HashMap::new(),
        })
        .unwrap();
        assert!(sphere.indices.len() > 300);
        assert_eq!(sphere.indices.len() % 3, 0);
    }

    #[test]
    fn numerical_field_engine_runs_parallel_grid_clt_and_rk4_streamlines() {
        let xs: Vec<f64> = (0..40).map(|i| -2.0 + (i as f64) * 0.1).collect();
        let ys: Vec<f64> = (0..30).map(|i| -1.5 + (i as f64) * 0.1).collect();
        let grid = NumericalFieldEngine::eval_grid_2d("x^2 - y^2", &xs, &ys, &HashMap::new()).unwrap();
        assert_eq!(grid.len(), 1200);
        assert!((grid[0] - (4.0 - 2.25)).abs() < 1e-9);

        let means = NumericalFieldEngine::run_clt_batch(CltParentDistribution::Uniform, 30, 5000, 42);
        let avg: f64 = means.iter().sum::<f64>() / (means.len() as f64);
        assert!((avg - 1.0).abs() < 0.05);

        let lines = NumericalFieldEngine::integrate_streamlines_3d(&Streamline3dRequest {
            fx: "-y".into(),
            fy: "x".into(),
            fz: "0.1".into(),
            seeds: vec![[1.0, 0.0, 0.0]],
            steps: 80,
            dt: 0.05,
            bound: 5.0,
            params: HashMap::new(),
        })
        .unwrap();
        assert_eq!(lines.len(), 1);
        assert!(lines[0].len() > 50);
    }
}
