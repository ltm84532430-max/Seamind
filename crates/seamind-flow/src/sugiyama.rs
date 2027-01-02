//! Sugiyama Layered Directed Graph Layout Algorithm (Native Rust replacement for heavy JS ELK).
//!
//! Stages:
//! 1. Cycle breaking (DFS back-edge detection)
//! 2. Longest-path topological layer assignment
//! 3. Multi-pass barycenter crossing minimization (top-down + bottom-up sweeps)
//! 4. Symmetric horizontal centering & compact coordinate assignment

use crate::model::{FlowEdge, FlowNode, PositionedFlowGraph, PositionedFlowNode, SugiyamaConfig};
use std::collections::{HashMap, HashSet};

pub struct SugiyamaLayoutEngine;

impl SugiyamaLayoutEngine {
    pub fn layout(
        language: String,
        nodes: &[FlowNode],
        edges: &[FlowEdge],
        config: SugiyamaConfig,
    ) -> PositionedFlowGraph {
        if nodes.is_empty() {
            return PositionedFlowGraph {
                language,
                nodes: Vec::new(),
                edges: Vec::new(),
                width: 0.0,
                height: 0.0,
                layer_count: 0,
            };
        }

        let n = nodes.len();
        let id_to_idx: HashMap<&str, usize> = nodes
            .iter()
            .enumerate()
            .map(|(i, node)| (node.id.as_str(), i))
            .collect();

        // 1. Build adjacency & detect cycle back-edges via DFS
        let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
        let mut raw_edges: Vec<(usize, usize, FlowEdge)> = Vec::with_capacity(edges.len());
        for edge in edges {
            let (Some(&u), Some(&v)) = (
                id_to_idx.get(edge.source.as_str()),
                id_to_idx.get(edge.target.as_str()),
            ) else {
                continue;
            };
            if u == v {
                continue;
            }
            adj[u].push(v);
            raw_edges.push((u, v, edge.clone()));
        }

        let mut color = vec![0u8; n]; // 0=white, 1=gray, 2=black
        let mut back_edges: HashSet<(usize, usize)> = HashSet::new();
        fn dfs_cycles(
            u: usize,
            adj: &[Vec<usize>],
            color: &mut [u8],
            back_edges: &mut HashSet<(usize, usize)>,
        ) {
            color[u] = 1;
            for &v in &adj[u] {
                if color[v] == 1 {
                    back_edges.insert((u, v));
                } else if color[v] == 0 {
                    dfs_cycles(v, adj, color, back_edges);
                }
            }
            color[u] = 2;
        }
        for i in 0..n {
            if color[i] == 0 {
                dfs_cycles(i, &adj, &mut color, &mut back_edges);
            }
        }

        let mut dag_out: Vec<Vec<usize>> = vec![Vec::new(); n];
        let mut dag_in: Vec<Vec<usize>> = vec![Vec::new(); n];
        let mut final_edges = Vec::with_capacity(raw_edges.len());
        for (u, v, mut edge) in raw_edges {
            if back_edges.contains(&(u, v)) || edge.is_back_edge {
                edge.is_back_edge = true;
            } else {
                dag_out[u].push(v);
                dag_in[v].push(u);
            }
            final_edges.push(edge);
        }

        // 2. Longest-path topological layering (Kahn's algorithm)
        let mut indegree: Vec<usize> = dag_in.iter().map(Vec::len).collect();
        let mut queue: Vec<usize> = (0..n).filter(|&i| indegree[i] == 0).collect();
        let mut rank = vec![0usize; n];
        let mut head = 0usize;
        while head < queue.len() {
            let u = queue[head];
            head += 1;
            for &v in &dag_out[u] {
                if rank[v] < rank[u] + 1 {
                    rank[v] = rank[u] + 1;
                }
                indegree[v] = indegree[v].saturating_sub(1);
                if indegree[v] == 0 {
                    queue.push(v);
                }
            }
        }

        let layer_count = rank.iter().copied().max().unwrap_or(0) + 1;
        let mut layers: Vec<Vec<usize>> = vec![Vec::new(); layer_count];
        for (i, &r) in rank.iter().enumerate() {
            layers[r].push(i);
        }

        // 3. Multi-pass barycenter crossing reduction (downward + upward sweeps)
        let mut pos_in_layer = vec![0usize; n];
        let sync_positions = |layers: &[Vec<usize>], pos_in_layer: &mut [usize]| {
            for layer in layers {
                for (ord, &node_idx) in layer.iter().enumerate() {
                    pos_in_layer[node_idx] = ord;
                }
            }
        };
        sync_positions(&layers, &mut pos_in_layer);

        for _ in 0..config.barycenter_sweeps {
            // Downward sweep using predecessors
            for r in 1..layer_count {
                let mut scored: Vec<(usize, f32)> = layers[r]
                    .iter()
                    .map(|&u| {
                        let preds = &dag_in[u];
                        let score = if preds.is_empty() {
                            pos_in_layer[u] as f32
                        } else {
                            let sum: usize = preds.iter().map(|&p| pos_in_layer[p]).sum();
                            (sum as f32) / (preds.len() as f32)
                        };
                        (u, score)
                    })
                    .collect();
                scored.sort_by(|a, b| {
                    a.1.partial_cmp(&b.1)
                        .unwrap_or(std::cmp::Ordering::Equal)
                        .then_with(|| a.0.cmp(&b.0))
                });
                layers[r] = scored.into_iter().map(|(u, _)| u).collect();
                sync_positions(&layers, &mut pos_in_layer);
            }

            // Upward sweep using successors
            for r in (0..layer_count.saturating_sub(1)).rev() {
                let mut scored: Vec<(usize, f32)> = layers[r]
                    .iter()
                    .map(|&u| {
                        let succs = &dag_out[u];
                        let score = if succs.is_empty() {
                            pos_in_layer[u] as f32
                        } else {
                            let sum: usize = succs.iter().map(|&s| pos_in_layer[s]).sum();
                            (sum as f32) / (succs.len() as f32)
                        };
                        (u, score)
                    })
                    .collect();
                scored.sort_by(|a, b| {
                    a.1.partial_cmp(&b.1)
                        .unwrap_or(std::cmp::Ordering::Equal)
                        .then_with(|| a.0.cmp(&b.0))
                });
                layers[r] = scored.into_iter().map(|(u, _)| u).collect();
                sync_positions(&layers, &mut pos_in_layer);
            }
        }

        // 4. Symmetric centered coordinate assignment
        let layer_widths: Vec<f32> = layers
            .iter()
            .map(|layer| {
                let sum_w: f32 = layer.iter().map(|&idx| nodes[idx].width).sum();
                let gaps = config.horizontal_gap * (layer.len().saturating_sub(1) as f32);
                sum_w + gaps
            })
            .collect();
        let max_layer_w = layer_widths.iter().copied().fold(0.0f32, f32::max);

        let mut positioned = vec![None; n];
        let mut cur_y = config.padding;
        for (r, layer) in layers.iter().enumerate() {
            let row_w = layer_widths[r];
            let mut cur_x = config.padding + (max_layer_w - row_w) * 0.5;
            let mut max_h = 0.0f32;
            for (ord, &idx) in layer.iter().enumerate() {
                let node = &nodes[idx];
                max_h = max_h.max(node.height);
                positioned[idx] = Some(PositionedFlowNode {
                    id: node.id.clone(),
                    label: node.label.clone(),
                    kind: node.kind,
                    start_line: node.start_line,
                    end_line: node.end_line,
                    x: cur_x,
                    y: cur_y,
                    width: node.width,
                    height: node.height,
                    layer: r,
                    order: ord,
                });
                cur_x += node.width + config.horizontal_gap;
            }
            cur_y += max_h + config.vertical_gap;
        }

        let total_w = max_layer_w + config.padding * 2.0;
        let total_h = (cur_y - config.vertical_gap) + config.padding;

        PositionedFlowGraph {
            language,
            nodes: positioned.into_iter().flatten().collect(),
            edges: final_edges,
            width: total_w.max(0.0),
            height: total_h.max(0.0),
            layer_count,
        }
    }
}
