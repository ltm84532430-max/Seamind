//! Parallel 2D Grid Evaluator, 3D RK4 Vector Field Streamline Integrator, and CLT Monte Carlo Engine.

use crate::expr::CompiledExpr;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::f64::consts::TAU;
use std::thread;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CltParentDistribution {
    Exponential,
    Uniform,
    Bimodal,
    Dice,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Streamline3dRequest {
    pub fx: String,
    pub fy: String,
    pub fz: String,
    pub seeds: Vec<[f64; 3]>,
    pub steps: usize,
    pub dt: f64,
    pub bound: f64,
    pub params: HashMap<String, f64>,
}

pub struct NumericalFieldEngine;

impl NumericalFieldEngine {
    /// Evaluates `f(x, y)` over a full `yValues.len() x xValues.len()` grid across CPU threads.
    pub fn eval_grid_2d(
        expression: &str,
        x_values: &[f64],
        y_values: &[f64],
        params: &HashMap<String, f64>,
    ) -> Result<Vec<f64>, String> {
        let expr = CompiledExpr::compile(expression, &["x", "y"], params)?;
        let nx = x_values.len();
        let ny = y_values.len();
        let mut out = vec![0.0f64; nx * ny];
        if out.is_empty() {
            return Ok(out);
        }

        let workers = thread::available_parallelism()
            .map(|p| p.get())
            .unwrap_or(1)
            .min(8);
        let chunk_rows = (ny + workers - 1) / workers;

        thread::scope(|s| {
            let mut row_chunks = out.chunks_mut(chunk_rows * nx);
            for w in 0..workers {
                let Some(slice) = row_chunks.next() else {
                    break;
                };
                let y_start = w * chunk_rows;
                let y_end = (y_start + chunk_rows).min(ny);
                let expr_ref = &expr;
                s.spawn(move || {
                    for row in y_start..y_end {
                        let y = y_values[row];
                        let base = (row - y_start) * nx;
                        for col in 0..nx {
                            slice[base + col] = expr_ref.eval2(x_values[col], y);
                        }
                    }
                });
            }
        });

        Ok(out)
    }

    /// Runs a Central Limit Theorem Monte Carlo batch matching the exact LCG deterministic seed behavior.
    pub fn run_clt_batch(
        parent: CltParentDistribution,
        sample_size: usize,
        draws: usize,
        seed: u32,
    ) -> Vec<f64> {
        let n = sample_size.max(1);
        let d = draws.min(250_000);
        let mut state: u32 = if seed == 0 { 1337 } else { seed };
        let mut next_u = || -> f64 {
            state = state.wrapping_mul(1664525).wrapping_add(1013904223);
            ((state as f64) + 0.5) / 4294967296.0
        };

        let mut means = Vec::with_capacity(d);
        for _ in 0..d {
            let mut sum = 0.0;
            for _ in 0..n {
                let v = match parent {
                    CltParentDistribution::Exponential => -(1.0 - next_u()).max(1e-12).ln(),
                    CltParentDistribution::Uniform => next_u() * 2.0,
                    CltParentDistribution::Dice => (next_u() * 6.0).floor() + 1.0,
                    CltParentDistribution::Bimodal => {
                        let u1 = next_u().max(1e-12);
                        let u2 = next_u();
                        let z = (-2.0 * u1.ln()).sqrt() * (TAU * u2).cos();
                        let center = if next_u() < 0.5 { -1.4 } else { 1.4 };
                        center + 0.45 * z
                    }
                };
                sum += v;
            }
            means.push(sum / (n as f64));
        }
        means
    }

    /// 4th-order Runge-Kutta streamline integrator for 3D vector fields `(fx, fy, fz)`.
    pub fn integrate_streamlines_3d(
        req: &Streamline3dRequest,
    ) -> Result<Vec<Vec<[f32; 3]>>, String> {
        let fx = CompiledExpr::compile(&req.fx, &["x", "y", "z"], &req.params)?;
        let fy = CompiledExpr::compile(&req.fy, &["x", "y", "z"], &req.params)?;
        let fz = CompiledExpr::compile(&req.fz, &["x", "y", "z"], &req.params)?;

        let steps = req.steps.clamp(8, 2000);
        let dt = req.dt.clamp(1e-4, 0.5);
        let bound = req.bound.max(0.5);

        let eval_vec = |p: [f64; 3]| -> Option<[f64; 3]> {
            let vx = fx.eval3(p[0], p[1], p[2]);
            let vy = fy.eval3(p[0], p[1], p[2]);
            let vz = fz.eval3(p[0], p[1], p[2]);
            if vx.is_finite() && vy.is_finite() && vz.is_finite() {
                Some([vx, vy, vz])
            } else {
                None
            }
        };

        let mut streamlines = Vec::with_capacity(req.seeds.len());
        for &seed in &req.seeds {
            let mut line = Vec::with_capacity(steps + 1);
            let mut p = seed;
            line.push([p[0] as f32, p[1] as f32, p[2] as f32]);
            for _ in 0..steps {
                let Some(k1) = eval_vec(p) else { break };
                let mag = (k1[0] * k1[0] + k1[1] * k1[1] + k1[2] * k1[2]).sqrt();
                if mag < 1e-6 {
                    break;
                }
                let p2 = [
                    p[0] + 0.5 * dt * k1[0],
                    p[1] + 0.5 * dt * k1[1],
                    p[2] + 0.5 * dt * k1[2],
                ];
                let Some(k2) = eval_vec(p2) else { break };
                let p3 = [
                    p[0] + 0.5 * dt * k2[0],
                    p[1] + 0.5 * dt * k2[1],
                    p[2] + 0.5 * dt * k2[2],
                ];
                let Some(k3) = eval_vec(p3) else { break };
                let p4 = [
                    p[0] + dt * k3[0],
                    p[1] + dt * k3[1],
                    p[2] + dt * k3[2],
                ];
                let Some(k4) = eval_vec(p4) else { break };

                p[0] += (dt / 6.0) * (k1[0] + 2.0 * k2[0] + 2.0 * k3[0] + k4[0]);
                p[1] += (dt / 6.0) * (k1[1] + 2.0 * k2[1] + 2.0 * k3[1] + k4[1]);
                p[2] += (dt / 6.0) * (k1[2] + 2.0 * k2[2] + 2.0 * k3[2] + k4[2]);

                if p[0].abs() > bound || p[1].abs() > bound || p[2].abs() > bound {
                    break;
                }
                line.push([p[0] as f32, p[1] as f32, p[2] as f32]);
            }
            streamlines.push(line);
        }
        Ok(streamlines)
    }
}
