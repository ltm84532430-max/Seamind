//! Multi-threaded 3D Surface Mesh Generators (Explicit Graph, Parametric, Implicit Marching Tetrahedra).

use crate::expr::CompiledExpr;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::thread;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SurfaceKind {
    Graph,
    Parametric,
    Implicit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SurfaceLayer {
    Value,
    Dx,
    Dy,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SurfaceMeshRequest {
    pub kind: SurfaceKind,
    pub formulas: Vec<String>,
    pub bounds: [f64; 6],
    pub disk: bool,
    pub samples: usize,
    pub layer: SurfaceLayer,
    pub params: HashMap<String, f64>,
}

#[derive(Debug, Clone)]
pub struct GeneratedSurfaceMesh {
    pub positions: Vec<f32>,
    pub indices: Vec<u32>,
    pub uv: Vec<f32>,
    pub skipped: u32,
}

pub struct SurfaceMeshSolver;

impl SurfaceMeshSolver {
    pub fn build(req: &SurfaceMeshRequest) -> Result<GeneratedSurfaceMesh, String> {
        let n = req.samples.clamp(8, 256);
        let [x_min, x_max, y_min, y_max, z_min, z_max] = req.bounds;
        if !(x_min < x_max && y_min < y_max) {
            return Err("Bounds min must be strictly less than max".into());
        }
        match req.kind {
            SurfaceKind::Graph => {
                let formula = req
                    .formulas
                    .first()
                    .ok_or_else(|| "Missing graph formula".to_string())?;
                let expr = CompiledExpr::compile(formula, &["x", "y"], &req.params)?;
                Self::build_graph(&expr, x_min, x_max, y_min, y_max, n, req.disk, req.layer)
            }
            SurfaceKind::Parametric => {
                if req.formulas.len() < 3 {
                    return Err("Parametric surface requires 3 component formulas (x, y, z)".into());
                }
                let fx = CompiledExpr::compile(&req.formulas[0], &["u", "v"], &req.params)?;
                let fy = CompiledExpr::compile(&req.formulas[1], &["u", "v"], &req.params)?;
                let fz = CompiledExpr::compile(&req.formulas[2], &["u", "v"], &req.params)?;
                Self::build_parametric(&fx, &fy, &fz, x_min, x_max, y_min, y_max, n)
            }
            SurfaceKind::Implicit => {
                if !(z_min < z_max) {
                    return Err("Implicit surface requires valid z bounds".into());
                }
                let formula = req
                    .formulas
                    .first()
                    .ok_or_else(|| "Missing implicit formula".to_string())?;
                let expr = CompiledExpr::compile(formula, &["x", "y", "z"], &req.params)?;
                Self::build_implicit(&expr, req.bounds, n.min(64))
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn build_graph(
        expr: &CompiledExpr,
        x_min: f64,
        x_max: f64,
        y_min: f64,
        y_max: f64,
        n: usize,
        disk: bool,
        layer: SurfaceLayer,
    ) -> Result<GeneratedSurfaceMesh, String> {
        let rows = n + 1;
        let cols = n + 1;
        let total = rows * cols;
        let mut positions = vec![0.0f32; total * 3];
        let mut valid = vec![0u8; total];

        let cx = 0.5 * (x_min + x_max);
        let cy = 0.5 * (y_min + y_max);
        let r_max = 0.5 * (x_max - x_min).min(y_max - y_min);
        let r_max_sq = r_max * r_max;

        let workers = thread::available_parallelism()
            .map(|p| p.get())
            .unwrap_or(1)
            .min(8);
        let chunk_rows = (rows + workers - 1) / workers;

        thread::scope(|s| {
            let mut pos_chunks = positions.chunks_mut(chunk_rows * cols * 3);
            let mut val_chunks = valid.chunks_mut(chunk_rows * cols);
            for w in 0..workers {
                let Some(pos_slice) = pos_chunks.next() else {
                    break;
                };
                let Some(val_slice) = val_chunks.next() else {
                    break;
                };
                let row_start = w * chunk_rows;
                let row_end = (row_start + chunk_rows).min(rows);
                s.spawn(move || {
                    for j in row_start..row_end {
                        let local_j = j - row_start;
                        let y = y_min + ((y_max - y_min) * (j as f64)) / (n as f64);
                        for i in 0..cols {
                            let x = x_min + ((x_max - x_min) * (i as f64)) / (n as f64);
                            let local_idx = local_j * cols + i;
                            let p_off = local_idx * 3;
                            pos_slice[p_off] = x as f32;
                            pos_slice[p_off + 1] = y as f32;
                            if disk && ((x - cx) * (x - cx) + (y - cy) * (y - cy)) > r_max_sq {
                                continue;
                            }
                            let z = match layer {
                                SurfaceLayer::Value => expr.eval2(x, y),
                                SurfaceLayer::Dx => expr.partial([x, y, 0.0, 0.0], 0),
                                SurfaceLayer::Dy => expr.partial([x, y, 0.0, 0.0], 1),
                            };
                            if z.is_finite() && (z as f32).is_finite() {
                                pos_slice[p_off + 2] = z as f32;
                                val_slice[local_idx] = 1;
                            }
                        }
                    }
                });
            }
        });

        let mut indices = Vec::with_capacity(n * n * 6);
        for j in 0..n {
            for i in 0..n {
                let a = j * cols + i;
                let b = a + 1;
                let c = (j + 1) * cols + i;
                let d = c + 1;
                if valid[a] == 1 && valid[b] == 1 && valid[d] == 1 {
                    indices.push(a as u32);
                    indices.push(b as u32);
                    indices.push(d as u32);
                }
                if valid[a] == 1 && valid[d] == 1 && valid[c] == 1 {
                    indices.push(a as u32);
                    indices.push(d as u32);
                    indices.push(c as u32);
                }
            }
        }
        if indices.is_empty() {
            return Err("No valid surface triangles in domain".into());
        }
        let skipped = ((n * n * 6) as u32).saturating_sub(indices.len() as u32);
        Ok(GeneratedSurfaceMesh {
            positions,
            indices,
            uv: Vec::new(),
            skipped,
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn build_parametric(
        fx: &CompiledExpr,
        fy: &CompiledExpr,
        fz: &CompiledExpr,
        u_min: f64,
        u_max: f64,
        v_min: f64,
        v_max: f64,
        n: usize,
    ) -> Result<GeneratedSurfaceMesh, String> {
        let rows = n + 1;
        let cols = n + 1;
        let total = rows * cols;
        let mut positions = vec![0.0f32; total * 3];
        let mut uv = vec![0.0f32; total * 2];
        let mut valid = vec![0u8; total];

        for j in 0..rows {
            let v = v_min + ((v_max - v_min) * (j as f64)) / (n as f64);
            for i in 0..cols {
                let u = u_min + ((u_max - u_min) * (i as f64)) / (n as f64);
                let idx = j * cols + i;
                uv[idx * 2] = u as f32;
                uv[idx * 2 + 1] = v as f32;
                let px = fx.eval2(u, v);
                let py = fy.eval2(u, v);
                let pz = fz.eval2(u, v);
                if px.is_finite() && py.is_finite() && pz.is_finite() {
                    positions[idx * 3] = px as f32;
                    positions[idx * 3 + 1] = py as f32;
                    positions[idx * 3 + 2] = pz as f32;
                    valid[idx] = 1;
                }
            }
        }

        let mut indices = Vec::with_capacity(n * n * 6);
        for j in 0..n {
            for i in 0..n {
                let a = j * cols + i;
                let b = a + 1;
                let c = (j + 1) * cols + i;
                let d = c + 1;
                if valid[a] == 1 && valid[b] == 1 && valid[d] == 1 {
                    indices.push(a as u32);
                    indices.push(b as u32);
                    indices.push(d as u32);
                }
                if valid[a] == 1 && valid[d] == 1 && valid[c] == 1 {
                    indices.push(a as u32);
                    indices.push(d as u32);
                    indices.push(c as u32);
                }
            }
        }
        if indices.is_empty() {
            return Err("No valid parametric triangles in domain".into());
        }
        let skipped = ((n * n * 6) as u32).saturating_sub(indices.len() as u32);
        Ok(GeneratedSurfaceMesh {
            positions,
            indices,
            uv,
            skipped,
        })
    }

    /// Clean Marching Tetrahedra (6-tetrahedron cube decomposition) for 3D implicit `F(x,y,z)=0`.
    fn build_implicit(
        expr: &CompiledExpr,
        bounds: [f64; 6],
        n: usize,
    ) -> Result<GeneratedSurfaceMesh, String> {
        let [x_min, x_max, y_min, y_max, z_min, z_max] = bounds;
        let g = n + 1;
        let mut scalar = vec![f64::NAN; g * g * g];

        // Parallel Z-slice scalar field evaluation
        let workers = thread::available_parallelism()
            .map(|p| p.get())
            .unwrap_or(1)
            .min(8);
        let chunk_z = (g + workers - 1) / workers;
        thread::scope(|s| {
            let mut slices = scalar.chunks_mut(chunk_z * g * g);
            for w in 0..workers {
                let Some(slice) = slices.next() else { break };
                let z_start = w * chunk_z;
                let z_end = (z_start + chunk_z).min(g);
                s.spawn(move || {
                    for kz in z_start..z_end {
                        let z = z_min + ((z_max - z_min) * (kz as f64)) / (n as f64);
                        let lz = kz - z_start;
                        for ky in 0..g {
                            let y = y_min + ((y_max - y_min) * (ky as f64)) / (n as f64);
                            for kx in 0..g {
                                let x = x_min + ((x_max - x_min) * (kx as f64)) / (n as f64);
                                slice[(lz * g + ky) * g + kx] = expr.eval3(x, y, z);
                            }
                        }
                    }
                });
            }
        });

        let mut positions: Vec<f32> = Vec::new();
        let mut indices: Vec<u32> = Vec::new();
        let mut edge_vert_map: HashMap<(usize, usize), u32> = HashMap::new();

        const TETS: [[usize; 4]; 6] = [
            [0, 5, 1, 6],
            [0, 1, 2, 6],
            [0, 2, 3, 6],
            [0, 3, 7, 6],
            [0, 7, 4, 6],
            [0, 4, 5, 6],
        ];
        const CORNER_OFFS: [[usize; 3]; 8] = [
            [0, 0, 0],
            [1, 0, 0],
            [1, 1, 0],
            [0, 1, 0],
            [0, 0, 1],
            [1, 0, 1],
            [1, 1, 1],
            [0, 1, 1],
        ];

        let grid_pos = |kx: usize, ky: usize, kz: usize| -> [f64; 3] {
            [
                x_min + ((x_max - x_min) * (kx as f64)) / (n as f64),
                y_min + ((y_max - y_min) * (ky as f64)) / (n as f64),
                z_min + ((z_max - z_min) * (kz as f64)) / (n as f64),
            ]
        };

        let mut get_edge_vertex = |a_idx: usize,
                                   b_idx: usize,
                                   pa: [f64; 3],
                                   pb: [f64; 3],
                                   va: f64,
                                   vb: f64|
         -> u32 {
            let key = if a_idx < b_idx {
                (a_idx, b_idx)
            } else {
                (b_idx, a_idx)
            };
            if let Some(&v) = edge_vert_map.get(&key) {
                return v;
            }
            let denom = vb - va;
            let t = if denom.abs() > 1e-12 {
                (-va / denom).clamp(0.0, 1.0)
            } else {
                0.5
            };
            let vid = (positions.len() / 3) as u32;
            positions.push((pa[0] + t * (pb[0] - pa[0])) as f32);
            positions.push((pa[1] + t * (pb[1] - pa[1])) as f32);
            positions.push((pa[2] + t * (pb[2] - pa[2])) as f32);
            edge_vert_map.insert(key, vid);
            vid
        };

        for kz in 0..n {
            for ky in 0..n {
                for kx in 0..n {
                    let mut c_idx = [0usize; 8];
                    let mut c_val = [0.0f64; 8];
                    let mut c_pos = [[0.0f64; 3]; 8];
                    let mut any_nan = false;
                    let mut pos_count = 0u8;
                    for c in 0..8 {
                        let ox = kx + CORNER_OFFS[c][0];
                        let oy = ky + CORNER_OFFS[c][1];
                        let oz = kz + CORNER_OFFS[c][2];
                        let idx = (oz * g + oy) * g + ox;
                        let val = scalar[idx];
                        if !val.is_finite() {
                            any_nan = true;
                            break;
                        }
                        if val >= 0.0 {
                            pos_count += 1;
                        }
                        c_idx[c] = idx;
                        c_val[c] = val;
                        c_pos[c] = grid_pos(ox, oy, oz);
                    }
                    if any_nan || pos_count == 0 || pos_count == 8 {
                        continue;
                    }

                    for tet in &TETS {
                        let mut inside = [0usize; 4];
                        let mut outside = [0usize; 4];
                        let mut ni = 0usize;
                        let mut no = 0usize;
                        for &corner in tet {
                            if c_val[corner] < 0.0 {
                                inside[ni] = corner;
                                ni += 1;
                            } else {
                                outside[no] = corner;
                                no += 1;
                            }
                        }
                        if ni == 0 || no == 0 {
                            continue;
                        }
                        if ni == 1 {
                            let i0 = inside[0];
                            let v0 = get_edge_vertex(
                                c_idx[i0],
                                c_idx[outside[0]],
                                c_pos[i0],
                                c_pos[outside[0]],
                                c_val[i0],
                                c_val[outside[0]],
                            );
                            let v1 = get_edge_vertex(
                                c_idx[i0],
                                c_idx[outside[1]],
                                c_pos[i0],
                                c_pos[outside[1]],
                                c_val[i0],
                                c_val[outside[1]],
                            );
                            let v2 = get_edge_vertex(
                                c_idx[i0],
                                c_idx[outside[2]],
                                c_pos[i0],
                                c_pos[outside[2]],
                                c_val[i0],
                                c_val[outside[2]],
                            );
                            indices.extend_from_slice(&[v0, v1, v2]);
                        } else if no == 1 {
                            let o0 = outside[0];
                            let v0 = get_edge_vertex(
                                c_idx[o0],
                                c_idx[inside[0]],
                                c_pos[o0],
                                c_pos[inside[0]],
                                c_val[o0],
                                c_val[inside[0]],
                            );
                            let v1 = get_edge_vertex(
                                c_idx[o0],
                                c_idx[inside[2]],
                                c_pos[o0],
                                c_pos[inside[2]],
                                c_val[o0],
                                c_val[inside[2]],
                            );
                            let v2 = get_edge_vertex(
                                c_idx[o0],
                                c_idx[inside[1]],
                                c_pos[o0],
                                c_pos[inside[1]],
                                c_val[o0],
                                c_val[inside[1]],
                            );
                            indices.extend_from_slice(&[v0, v1, v2]);
                        } else {
                            // 2 inside, 2 outside -> quad split into 2 triangles
                            let v00 = get_edge_vertex(
                                c_idx[inside[0]],
                                c_idx[outside[0]],
                                c_pos[inside[0]],
                                c_pos[outside[0]],
                                c_val[inside[0]],
                                c_val[outside[0]],
                            );
                            let v01 = get_edge_vertex(
                                c_idx[inside[0]],
                                c_idx[outside[1]],
                                c_pos[inside[0]],
                                c_pos[outside[1]],
                                c_val[inside[0]],
                                c_val[outside[1]],
                            );
                            let v10 = get_edge_vertex(
                                c_idx[inside[1]],
                                c_idx[outside[0]],
                                c_pos[inside[1]],
                                c_pos[outside[0]],
                                c_val[inside[1]],
                                c_val[outside[0]],
                            );
                            let v11 = get_edge_vertex(
                                c_idx[inside[1]],
                                c_idx[outside[1]],
                                c_pos[inside[1]],
                                c_pos[outside[1]],
                                c_val[inside[1]],
                                c_val[outside[1]],
                            );
                            indices.extend_from_slice(&[v00, v01, v11, v00, v11, v10]);
                        }
                    }
                }
            }
        }

        if indices.is_empty() {
            return Err("No implicit zero-isosurface found within bounds".into());
        }
        Ok(GeneratedSurfaceMesh {
            positions,
            indices,
            uv: Vec::new(),
            skipped: 0,
        })
    }
}
