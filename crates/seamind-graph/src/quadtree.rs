//! Flat-Arena Barnes-Hut Quadtree (O(N log N) repulsion, zero heap pointer chasing).

use crate::model::BodyState;

#[derive(Clone, Copy)]
struct QuadCell {
    x0: f32,
    y0: f32,
    size: f32,
    mass: f32,
    cx: f32,
    cy: f32,
    body_index: i32,
    /// Index of first of 4 contiguous children in arena, or `0` if leaf.
    first_child: u32,
}

pub struct BarnesHutQuadtree {
    arena: Vec<QuadCell>,
}

impl BarnesHutQuadtree {
    pub fn with_capacity(node_count: usize) -> Self {
        Self {
            arena: Vec::with_capacity(node_count * 4 + 16),
        }
    }

    pub fn build(&mut self, bodies: &[BodyState]) {
        self.arena.clear();
        if bodies.is_empty() {
            return;
        }
        let mut min_x = f32::INFINITY;
        let mut min_y = f32::INFINITY;
        let mut max_x = f32::NEG_INFINITY;
        let mut max_y = f32::NEG_INFINITY;
        for b in bodies {
            if b.x < min_x {
                min_x = b.x;
            }
            if b.y < min_y {
                min_y = b.y;
            }
            if b.x > max_x {
                max_x = b.x;
            }
            if b.y > max_y {
                max_y = b.y;
            }
        }
        let span = (max_x - min_x).max(max_y - min_y).max(200.0) + 40.0;
        self.arena.push(QuadCell {
            x0: min_x - 20.0,
            y0: min_y - 20.0,
            size: span,
            mass: 0.0,
            cx: 0.0,
            cy: 0.0,
            body_index: -1,
            first_child: 0,
        });
        for i in 0..bodies.len() {
            self.insert(0, i, bodies, 0);
        }
    }

    fn child_offset(cell: &QuadCell, x: f32, y: f32) -> usize {
        let half = cell.size * 0.5;
        let right = if x >= cell.x0 + half { 1 } else { 0 };
        let bottom = if y >= cell.y0 + half { 2 } else { 0 };
        right + bottom
    }

    fn subdivide(&mut self, cell_idx: usize) -> usize {
        let (x0, y0, half) = {
            let c = self.arena[cell_idx];
            (c.x0, c.y0, c.size * 0.5)
        };
        let first = self.arena.len();
        self.arena.push(QuadCell {
            x0,
            y0,
            size: half,
            mass: 0.0,
            cx: 0.0,
            cy: 0.0,
            body_index: -1,
            first_child: 0,
        });
        self.arena.push(QuadCell {
            x0: x0 + half,
            y0,
            size: half,
            mass: 0.0,
            cx: 0.0,
            cy: 0.0,
            body_index: -1,
            first_child: 0,
        });
        self.arena.push(QuadCell {
            x0,
            y0: y0 + half,
            size: half,
            mass: 0.0,
            cx: 0.0,
            cy: 0.0,
            body_index: -1,
            first_child: 0,
        });
        self.arena.push(QuadCell {
            x0: x0 + half,
            y0: y0 + half,
            size: half,
            mass: 0.0,
            cx: 0.0,
            cy: 0.0,
            body_index: -1,
            first_child: 0,
        });
        self.arena[cell_idx].first_child = first as u32;
        first
    }

    fn insert(&mut self, cell_idx: usize, body_idx: usize, bodies: &[BodyState], depth: u8) {
        let bx = bodies[body_idx].x;
        let by = bodies[body_idx].y;

        if self.arena[cell_idx].mass == 0.0 {
            let cell = &mut self.arena[cell_idx];
            cell.mass = 1.0;
            cell.cx = bx;
            cell.cy = by;
            cell.body_index = body_idx as i32;
            return;
        }

        {
            let cell = &mut self.arena[cell_idx];
            let total = cell.mass + 1.0;
            cell.cx = (cell.cx * cell.mass + bx) / total;
            cell.cy = (cell.cy * cell.mass + by) / total;
            cell.mass = total;
        }

        if depth >= 22 {
            return;
        }

        let mut first = self.arena[cell_idx].first_child as usize;
        if first == 0 {
            let prev_idx = self.arena[cell_idx].body_index;
            self.arena[cell_idx].body_index = -1;
            first = self.subdivide(cell_idx);
            if prev_idx >= 0 {
                let p = prev_idx as usize;
                let off = Self::child_offset(&self.arena[cell_idx], bodies[p].x, bodies[p].y);
                self.insert(first + off, p, bodies, depth + 1);
            }
        }
        let off = Self::child_offset(&self.arena[cell_idx], bx, by);
        self.insert(first + off, body_idx, bodies, depth + 1);
    }

    /// Accumulates Barnes-Hut charge repulsion on `body_idx` using an explicit stack (no recursion overflow).
    pub fn accumulate_repulsion(
        &self,
        body_idx: usize,
        bx: f32,
        by: f32,
        charge_alpha: f32,
    ) -> (f32, f32) {
        if self.arena.is_empty() {
            return (0.0, 0.0);
        }
        let mut fx = 0.0f32;
        let mut fy = 0.0f32;
        let mut stack = [0usize; 96];
        let mut sp = 1usize;
        stack[0] = 0;

        while sp > 0 {
            sp -= 1;
            let cell = &self.arena[stack[sp]];
            if cell.mass == 0.0 {
                continue;
            }
            if cell.first_child == 0 && cell.body_index == body_idx as i32 {
                continue;
            }
            let dx = bx - cell.cx;
            let dy = by - cell.cy;
            let dist_sq = dx * dx + dy * dy + 25.0;
            let dist = dist_sq.sqrt();

            if cell.first_child == 0 || (cell.size / dist) < 0.78 {
                let force = (charge_alpha * cell.mass) / dist_sq;
                let (ux, uy) = if dx == 0.0 && dy == 0.0 {
                    (((body_idx % 7) as f32 - 3.0) * 0.1, ((body_idx % 5) as f32 - 2.0) * 0.1)
                } else {
                    (dx / dist, dy / dist)
                };
                fx += ux * force;
                fy += uy * force;
            } else {
                let base = cell.first_child as usize;
                for c in 0..4 {
                    if self.arena[base + c].mass > 0.0 && sp < stack.len() {
                        stack[sp] = base + c;
                        sp += 1;
                    }
                }
            }
        }
        (fx, fy)
    }
}
