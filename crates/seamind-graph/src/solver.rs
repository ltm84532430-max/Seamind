//! Stateful OOP Force-Directed Graph Layout Session & Multi-Session Engine.

use crate::model::{BodyState, EdgeLink, GraphForceConfig, GraphNodeInput};
use crate::quadtree::BarnesHutQuadtree;
use std::collections::HashMap;
use std::sync::Mutex;

/// Single stateful graph simulation session with flat-arena quadtree & spatial-hash collision.
pub struct ForceLayoutSession {
    generation: u32,
    id_to_index: HashMap<String, usize>,
    bodies: Vec<BodyState>,
    links: Vec<EdgeLink>,
    forces: GraphForceConfig,
    alpha: f32,
    quadtree: BarnesHutQuadtree,
}

impl ForceLayoutSession {
    pub fn new(
        generation: u32,
        nodes: &[GraphNodeInput],
        links: &[(usize, usize, f32)],
        forces: GraphForceConfig,
        reheat: bool,
    ) -> Self {
        let mut id_to_index = HashMap::with_capacity(nodes.len());
        let mut bodies = Vec::with_capacity(nodes.len());
        for (idx, n) in nodes.iter().enumerate() {
            id_to_index.insert(n.id.clone(), idx);
            bodies.push(BodyState {
                x: n.x,
                y: n.y,
                vx: 0.0,
                vy: 0.0,
                radius: n.radius,
                pinned: n.pinned,
            });
        }
        let parsed_links = links
            .iter()
            .filter(|&&(s, t, _)| s < bodies.len() && t < bodies.len() && s != t)
            .map(|&(source, target, weight)| EdgeLink {
                source,
                target,
                weight,
            })
            .collect();
        let alpha = if bodies.len() > 1 && reheat { 1.0 } else { 0.0 };
        Self {
            generation,
            id_to_index,
            bodies,
            links: parsed_links,
            forces,
            alpha,
            quadtree: BarnesHutQuadtree::with_capacity(nodes.len()),
        }
    }

    pub fn is_settled(&self) -> bool {
        self.alpha <= 0.008
    }

    pub fn set_forces(&mut self, forces: GraphForceConfig) {
        self.forces = forces;
        if self.bodies.len() > 1 {
            self.alpha = self.alpha.max(0.55);
        }
    }

    pub fn pin(&mut self, id: &str, x: f32, y: f32, pinned: bool) {
        if let Some(&idx) = self.id_to_index.get(id) {
            let b = &mut self.bodies[idx];
            b.x = x;
            b.y = y;
            b.vx = 0.0;
            b.vy = 0.0;
            b.pinned = pinned;
            self.alpha = self.alpha.max(0.55);
        }
    }

    pub fn release(&mut self, id: &str) {
        if let Some(&idx) = self.id_to_index.get(id) {
            let b = &mut self.bodies[idx];
            b.pinned = false;
            b.vx = 0.0;
            b.vy = 0.0;
            self.alpha = self.alpha.max(0.32);
        }
    }

    pub fn step(&mut self, iterations: usize) {
        for _ in 0..iterations {
            if self.is_settled() || self.bodies.is_empty() {
                break;
            }
            self.step_once();
            self.alpha *= 0.962;
        }
    }

    fn step_once(&mut self) {
        let n = self.bodies.len();
        if n == 0 {
            return;
        }

        // 1. Barnes-Hut O(N log N) repulsion
        self.quadtree.build(&self.bodies);
        let charge_alpha = self.forces.repel_force * 95.0 * self.alpha;
        for i in 0..n {
            if self.bodies[i].pinned {
                continue;
            }
            let (fx, fy) =
                self.quadtree
                    .accumulate_repulsion(i, self.bodies[i].x, self.bodies[i].y, charge_alpha);
            self.bodies[i].vx += fx;
            self.bodies[i].vy += fy;
        }

        // 2. Spatial-hash local collision separation
        const CELL_SIZE: f32 = 64.0;
        let mut cells: HashMap<(i32, i32), Vec<usize>> = HashMap::with_capacity(n);
        for (i, b) in self.bodies.iter().enumerate() {
            let key = (
                (b.x / CELL_SIZE).floor() as i32,
                (b.y / CELL_SIZE).floor() as i32,
            );
            cells.entry(key).or_default().push(i);
        }
        for i in 0..n {
            let bx = self.bodies[i].x;
            let by = self.bodies[i].y;
            let br = self.bodies[i].radius;
            let bp = self.bodies[i].pinned;
            let cx = (bx / CELL_SIZE).floor() as i32;
            let cy = (by / CELL_SIZE).floor() as i32;
            for gx in (cx - 1)..=(cx + 1) {
                for gy in (cy - 1)..=(cy + 1) {
                    let Some(bucket) = cells.get(&(gx, gy)) else {
                        continue;
                    };
                    for &j in bucket {
                        if j <= i {
                            continue;
                        }
                        let other = self.bodies[j];
                        let dx = if (bx - other.x).abs() < 1e-4 {
                            0.01
                        } else {
                            bx - other.x
                        };
                        let dy = if (by - other.y).abs() < 1e-4 {
                            0.01
                        } else {
                            by - other.y
                        };
                        let dist = dx.hypot(dy);
                        let min_sep = br + other.radius + 16.0;
                        if dist < min_sep {
                            let push = (min_sep - dist) * 0.28;
                            let fx = (push * dx) / dist;
                            let fy = (push * dy) / dist;
                            if !bp {
                                self.bodies[i].vx += fx;
                                self.bodies[i].vy += fy;
                            }
                            if !other.pinned {
                                self.bodies[j].vx -= fx;
                                self.bodies[j].vy -= fy;
                            }
                        }
                    }
                }
            }
        }

        // 3. Spring link attraction along edges
        let rest_len = self.forces.link_distance.max(36.0);
        let stiffness_base = (self.forces.link_force * 0.09).max(0.01);
        for link in &self.links {
            let a = self.bodies[link.source];
            let b = self.bodies[link.target];
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            let dist = dx.hypot(dy).max(1.0);
            let strength = (stiffness_base * (1.0 + link.weight.max(1.0).log2() * 0.18))
                .min(0.14)
                * self.alpha;
            let force = (dist - rest_len) * strength;
            let fx = (force * dx) / dist;
            let fy = (force * dy) / dist;
            if !a.pinned {
                self.bodies[link.source].vx += fx;
                self.bodies[link.source].vy += fy;
            }
            if !b.pinned {
                self.bodies[link.target].vx -= fx;
                self.bodies[link.target].vy -= fy;
            }
        }

        // 4. Center gravity & damped integration
        let gravity = self.alpha * (self.forces.center_force * 0.014).max(0.0005);
        for b in &mut self.bodies {
            if b.pinned {
                continue;
            }
            b.vx = (b.vx - b.x * gravity) * 0.72;
            b.vy = (b.vy - b.y * gravity) * 0.72;
            let speed = b.vx.hypot(b.vy);
            if speed > 26.0 {
                b.vx = (b.vx / speed) * 26.0;
                b.vy = (b.vy / speed) * 26.0;
            }
            b.x += b.vx;
            b.y += b.vy;
        }
    }

    /// Encodes a zero-copy binary frame:
    /// - `[0..4]`  `u32`: generation
    /// - `[4..8]`  `u32`: settled flag (`1` or `0`)
    /// - `[8..12]` `u32`: node count (`N`)
    /// - `[12..]`  `2*N` little-endian `f32` coordinates (`x0, y0, x1, y1, ...`)
    pub fn encode_frame_binary(&self) -> Vec<u8> {
        let mut buf = Vec::with_capacity(12 + self.bodies.len() * 8);
        buf.extend_from_slice(&self.generation.to_le_bytes());
        buf.extend_from_slice(&(if self.is_settled() { 1u32 } else { 0u32 }).to_le_bytes());
        buf.extend_from_slice(&(self.bodies.len() as u32).to_le_bytes());
        for b in &self.bodies {
            buf.extend_from_slice(&b.x.to_le_bytes());
            buf.extend_from_slice(&b.y.to_le_bytes());
        }
        buf
    }

    pub fn node_count(&self) -> usize {
        self.bodies.len()
    }
}

/// Thread-safe multi-session registry managing named graph simulations.
#[derive(Default)]
pub struct GraphLayoutEngine {
    sessions: Mutex<HashMap<String, ForceLayoutSession>>,
}

impl GraphLayoutEngine {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn sync_session(
        &self,
        session_id: String,
        generation: u32,
        nodes: &[GraphNodeInput],
        links: &[(usize, usize, f32)],
        forces: GraphForceConfig,
        reheat: bool,
        warmup_steps: usize,
    ) -> Result<Vec<u8>, String> {
        let mut session = ForceLayoutSession::new(generation, nodes, links, forces, reheat);
        if warmup_steps > 0 {
            session.step(warmup_steps);
        }
        let frame = session.encode_frame_binary();
        let mut map = self
            .sessions
            .lock()
            .map_err(|_| "Graph layout engine lock poisoned".to_string())?;
        map.insert(session_id, session);
        Ok(frame)
    }

    pub fn step_session(&self, session_id: &str, iterations: usize) -> Result<Vec<u8>, String> {
        let mut map = self
            .sessions
            .lock()
            .map_err(|_| "Graph layout engine lock poisoned".to_string())?;
        let session = map
            .get_mut(session_id)
            .ok_or_else(|| format!("Unknown graph layout session: {session_id}"))?;
        session.step(iterations.clamp(1, 32));
        Ok(session.encode_frame_binary())
    }

    pub fn update_forces(&self, session_id: &str, forces: GraphForceConfig) -> bool {
        let Ok(mut map) = self.sessions.lock() else {
            return false;
        };
        if let Some(session) = map.get_mut(session_id) {
            session.set_forces(forces);
            return true;
        }
        false
    }

    pub fn pin_node(&self, session_id: &str, id: &str, x: f32, y: f32, pinned: bool) -> bool {
        let Ok(mut map) = self.sessions.lock() else {
            return false;
        };
        if let Some(session) = map.get_mut(session_id) {
            session.pin(id, x, y, pinned);
            return true;
        }
        false
    }

    pub fn release_node(&self, session_id: &str, id: &str) -> bool {
        let Ok(mut map) = self.sessions.lock() else {
            return false;
        };
        if let Some(session) = map.get_mut(session_id) {
            session.release(id);
            return true;
        }
        false
    }

    pub fn dispose_session(&self, session_id: &str) -> bool {
        self.sessions
            .lock()
            .ok()
            .and_then(|mut map| map.remove(session_id))
            .is_some()
    }
}
