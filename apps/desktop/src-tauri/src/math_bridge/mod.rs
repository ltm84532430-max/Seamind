//! Tauri Desktop Bridge for `seamind-math` (Zero-Copy Binary TypedArray IPC).

use seamind_math::{
    encode_f64_slice_binary, encode_surface_mesh_binary, CltParentDistribution,
    NumericalFieldEngine, Streamline3dRequest, SurfaceMeshRequest, SurfaceMeshSolver,
};
use serde::Serialize;
use std::collections::HashMap;
use tauri::ipc::Response;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MathEngineCapabilities {
    pub native_available: bool,
    pub worker_threads: usize,
    pub zero_copy_binary: bool,
}

#[tauri::command]
pub fn math_engine_capabilities() -> MathEngineCapabilities {
    MathEngineCapabilities {
        native_available: true,
        worker_threads: std::thread::available_parallelism()
            .map(|p| p.get())
            .unwrap_or(1)
            .min(8),
        zero_copy_binary: true,
    }
}

#[tauri::command]
pub async fn math_eval_grid_2d(
    expression: String,
    x_values: Vec<f64>,
    y_values: Vec<f64>,
    params: Option<HashMap<String, f64>>,
) -> Result<Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let values = NumericalFieldEngine::eval_grid_2d(
            &expression,
            &x_values,
            &y_values,
            &params.unwrap_or_default(),
        )?;
        Ok::<Vec<u8>, String>(encode_f64_slice_binary(&values))
    })
    .await
    .map_err(|e| format!("Math grid task error: {e}"))??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn math_build_surface_mesh(request: SurfaceMeshRequest) -> Result<Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let mesh = SurfaceMeshSolver::build(&request)?;
        Ok::<Vec<u8>, String>(encode_surface_mesh_binary(&mesh))
    })
    .await
    .map_err(|e| format!("Math surface mesh task error: {e}"))??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn math_clt_monte_carlo(
    parent: CltParentDistribution,
    sample_size: usize,
    draws: usize,
    seed: u32,
) -> Result<Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let means = NumericalFieldEngine::run_clt_batch(parent, sample_size, draws, seed);
        encode_f64_slice_binary(&means)
    })
    .await
    .map_err(|e| format!("Math CLT task error: {e}"))?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn math_integrate_streamlines_3d(
    request: Streamline3dRequest,
) -> Result<Vec<Vec<[f32; 3]>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        NumericalFieldEngine::integrate_streamlines_3d(&request)
    })
    .await
    .map_err(|e| format!("Math RK4 streamline task error: {e}"))?
}
