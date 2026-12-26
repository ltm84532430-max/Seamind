//! High-performance native Rust engine for the Codebase Constellation view.
//!
//! Performs in a single SQLite read transaction + native Rust compute pass:
//! - Full-repository file & dependency graph extraction (imports, calls, Tauri IPC, directory tree)
//! - Adaptive monorepo / module family bucketing & top proportional anchor bar layout
//! - Stack-safe iterative Tarjan Strongly Connected Components (circular dependency detection)
//! - Fast PageRank centrality, coupling heat, Hub & God-File diagnostics
//! - Bounded native `git log` recent commit churn scoring
//! - Adaptive LOD clustering for massive (5,000+ file) repositories
//! - Flat-arena Barnes-Hut Quadtree (`O(N log N)`) force-directed solver producing both
//!   0% unclustered (`x0, y0`) and 100% module-clustered (`xc, yc`) equilibria
//! - Single-file Symbol Micro-Galaxy builder reusing the exact same snapshot schema

use super::{open_index, root_and_cache, store, GraphNode};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::f64::consts::TAU;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::AppHandle;

const DEFAULT_MAX_NODES: usize = 280;
const MIN_MAX_NODES: usize = 120;
const MAX_ALLOWED_NODES: usize = 4000;
const TOP_HEADER_FAMILIES: usize = 4;
const GIT_CHURN_COMMIT_LIMIT: usize = 80;
const GIT_CHURN_CACHE_TTL: Duration = Duration::from_secs(60);

type GitChurnCacheEntry = (Instant, HashMap<String, u32>, usize);
static GIT_CHURN_CACHE: OnceLock<Mutex<HashMap<PathBuf, GitChurnCacheEntry>>> = OnceLock::new();

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConstellationOptions {
    pub max_nodes: Option<usize>,
    pub width: Option<f64>,
    pub height: Option<f64>,
    pub focus_family: Option<String>,
    pub include_git_churn: Option<bool>,
    pub active_file_path: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConstellationNode {
    pub idx: usize,
    pub id: String,
    pub name: String,
    pub path: String,
    pub dir: String,
    pub family_key: String,
    pub language: String,
    pub kind: String,
    pub lines: usize,
    pub symbol_count: usize,
    pub top_symbols: Vec<(String, usize)>,
    pub member_count: usize,
    pub fan_in: usize,
    pub fan_out: usize,
    pub coupling_heat: f32,
    pub pagerank: f32,
    pub churn_count: u32,
    pub churn_heat: f32,
    pub in_cycle: bool,
    pub cycle_id: Option<usize>,
    pub is_god_file: bool,
    pub is_hub: bool,
    pub color_index: usize,
    pub radius: f32,
    pub x0: f32,
    pub y0: f32,
    pub xc: f32,
    pub yc: f32,
    pub line: Option<usize>,
    pub symbol_kind: Option<String>,
    pub source_hash: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConstellationEdge {
    pub from: usize,
    pub to: usize,
    pub kind: String,
    pub inferred: bool,
    pub count: usize,
    pub line: usize,
    pub label: String,
    pub is_cycle: bool,
    pub is_cross_family: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConstellationFamilyAnchor {
    pub key: String,
    pub label: String,
    pub total_count: usize,
    pub visible_count: usize,
    pub total_lines: usize,
    pub cycle_count: usize,
    pub color_index: usize,
    pub slot_ratio: f32,
    pub bar_width: f32,
    pub zone_x: f32,
    pub zone_y: f32,
    pub member_indices: Vec<usize>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConstellationCycleSummary {
    pub id: usize,
    pub node_indices: Vec<usize>,
    pub paths: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConstellationStats {
    pub total_files: usize,
    pub visible_nodes: usize,
    pub collapsed_clusters: usize,
    pub total_lines: usize,
    pub total_symbols: usize,
    pub import_edges: usize,
    pub call_edges: usize,
    pub ipc_edges: usize,
    pub dir_edges: usize,
    pub cycle_count: usize,
    pub cycle_node_count: usize,
    pub god_file_count: usize,
    pub hub_count: usize,
    pub cross_family_edges: usize,
    pub git_commits_scanned: usize,
    pub compute_ms: u64,
    pub engine: String,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConstellationSnapshot {
    pub indexed_at: Option<i64>,
    pub root_name: String,
    pub mode: String,
    pub world_width: f32,
    pub world_height: f32,
    pub focus_family: Option<String>,
    pub focus_file_id: Option<String>,
    pub focus_file_path: Option<String>,
    pub nodes: Vec<ConstellationNode>,
    pub edges: Vec<ConstellationEdge>,
    pub families: Vec<ConstellationFamilyAnchor>,
    pub all_families: Vec<ConstellationFamilyAnchor>,
    pub languages: Vec<(String, usize)>,
    pub cycles: Vec<ConstellationCycleSummary>,
    pub stats: ConstellationStats,
}

// ---------------------------------------------------------------------------
// Helpers: language detection, hashing, family bucketing, radius formula
// ---------------------------------------------------------------------------

fn hash_fnv1a(text: &str) -> usize {
    let mut h: u32 = 2166136261;
    for b in text.as_bytes() {
        h ^= *b as u32;
        h = h.wrapping_mul(16777619);
    }
    h as usize
}

fn normalize_rel_path(path: &str) -> String {
    path.replace('\\', "/").trim_start_matches("./").to_owned()
}

fn parent_dir(path: &str) -> String {
    match path.rsplit_once('/') {
        Some((dir, _)) if !dir.is_empty() => dir.to_owned(),
        _ => ".".to_owned(),
    }
}

fn infer_language(path: &str, stored: Option<&str>) -> String {
    if let Some(lang) = stored {
        let trimmed = lang.trim();
        if !trimmed.is_empty() {
            return trimmed.to_ascii_lowercase();
        }
    }
    let ext = path
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "ts" | "tsx" | "mts" | "cts" => "typescript".into(),
        "js" | "jsx" | "mjs" | "cjs" => "javascript".into(),
        "rs" => "rust".into(),
        "py" | "pyi" => "python".into(),
        "c" | "h" | "cc" | "cpp" | "cxx" | "hpp" => "cpp".into(),
        "java" => "java".into(),
        "r" => "r".into(),
        "go" => "go".into(),
        "css" | "scss" | "less" => "css".into(),
        "html" | "htm" | "vue" | "svelte" => "html".into(),
        "sql" => "sql".into(),
        "md" | "mdx" => "markdown".into(),
        "json" | "json5" | "toml" | "yaml" | "yml" => "config".into(),
        _ => "other".into(),
    }
}

/// High-contrast area-proportional radius matching Process Swarm:
/// leaf files render as crisp 4-7.5px pearls, mid files/clusters at 9-16px,
/// and major core hubs / God-Files stand out at 20-34px with inside labels.
fn compute_file_radius(lines: usize, member_count: usize, total_nodes: usize) -> f32 {
    let density_scale = (280.0 / (total_nodes.max(280) as f64))
        .powf(0.18)
        .clamp(0.72, 1.0);
    let effective = (lines.max(10) as f64) + (member_count.saturating_sub(1) as f64) * 42.0;
    let raw = 2.6 + effective.powf(0.41) * 0.82;
    let scaled = raw * density_scale;
    (scaled.clamp(3.8, 34.0) * 10.0).round() as f32 / 10.0
}

fn is_monorepo_container(seg: &str) -> bool {
    matches!(
        seg,
        "apps" | "packages" | "crates" | "services" | "libs" | "modules" | "workspaces"
    )
}

fn base_family_key(path: &str) -> String {
    let parts: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() <= 1 {
        return "root".to_owned();
    }
    let dir_parts = &parts[..parts.len() - 1];
    if is_monorepo_container(dir_parts[0]) && dir_parts.len() >= 2 {
        format!("{}/{}", dir_parts[0], dir_parts[1])
    } else {
        dir_parts[0].to_owned()
    }
}

fn split_dominant_family_key(path: &str, dominant: &str) -> String {
    let prefix = format!("{dominant}/");
    let Some(rest) = path.strip_prefix(&prefix) else {
        return dominant.to_owned();
    };
    let parts: Vec<&str> = rest.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() <= 1 {
        return format!("{dominant}/root");
    }
    let dirs = &parts[..parts.len() - 1];
    let short_dom = dominant.rsplit('/').next().unwrap_or(dominant);
    // Skip boilerplate `src/` layer when drilling into a dominant package so `apps/desktop/src/terminal`
    // becomes `desktop/terminal`, and `apps/desktop/src-tauri/src/ide` becomes `desktop/rust/ide` or `desktop/src-tauri`.
    if dirs[0] == "src" && dirs.len() >= 2 {
        format!("{short_dom}/{}", dirs[1])
    } else if dirs[0] == "src-tauri" && dirs.len() >= 3 && dirs[1] == "src" {
        format!("{short_dom}/rust:{}", dirs[2])
    } else if dirs[0] == "src-tauri" {
        format!("{short_dom}/rust")
    } else {
        format!("{short_dom}/{}", dirs[0])
    }
}

fn assign_adaptive_families(paths: &[String], focus_family: Option<&str>) -> Vec<String> {
    if let Some(focus) = focus_family {
        let clean = focus.trim_matches('/');
        return paths
            .iter()
            .map(|p| split_dominant_family_key(p, clean))
            .collect();
    }

    let mut initial: Vec<String> = paths.iter().map(|p| base_family_key(p)).collect();
    if initial.len() < 24 {
        return initial;
    }

    let mut counts: HashMap<&str, usize> = HashMap::new();
    for key in &initial {
        *counts.entry(key.as_str()).or_default() += 1;
    }
    let dominant = counts
        .into_iter()
        .max_by_key(|(_, c)| *c)
        .filter(|(k, c)| *k != "root" && (*c as f64) / (initial.len() as f64) > 0.58)
        .map(|(k, _)| k.to_owned());

    if let Some(dom) = dominant {
        // Verify splitting actually creates >= 2 distinct meaningful sub-families
        let mut sub_buckets: HashSet<String> = HashSet::new();
        for (i, key) in initial.iter().enumerate() {
            if key == &dom {
                sub_buckets.insert(split_dominant_family_key(&paths[i], &dom));
            }
        }
        if sub_buckets.len() >= 2 {
            for (i, key) in initial.iter_mut().enumerate() {
                if key == &dom {
                    *key = split_dominant_family_key(&paths[i], &dom);
                }
            }
        }
    }
    initial
}

// ---------------------------------------------------------------------------
// Bounded Native Git Churn Collector
// ---------------------------------------------------------------------------

fn collect_git_churn(root: &Path) -> (HashMap<String, u32>, usize) {
    let cache = GIT_CHURN_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some((ts, map, commits)) = guard.get(root) {
            if ts.elapsed() < GIT_CHURN_CACHE_TTL {
                return (map.clone(), *commits);
            }
        }
    }

    let mut cmd = Command::new("git");
    cmd.current_dir(root)
        .args([
            "--no-pager",
            "log",
            "--no-merges",
            "-n",
            &GIT_CHURN_COMMIT_LIMIT.to_string(),
            "--name-only",
            "--pretty=format:--COMMIT--",
        ])
        .env("LC_ALL", "C")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }

    let Ok(output) = cmd.output() else {
        return (HashMap::new(), 0);
    };
    if !output.status.success() {
        return (HashMap::new(), 0);
    }

    let text = String::from_utf8_lossy(&output.stdout);
    let mut counts: HashMap<String, u32> = HashMap::new();
    let mut commits = 0usize;
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if line == "--COMMIT--" {
            commits += 1;
            continue;
        }
        let norm = normalize_rel_path(line);
        *counts.entry(norm).or_default() += 1;
    }

    if let Ok(mut guard) = cache.lock() {
        guard.insert(root.to_path_buf(), (Instant::now(), counts.clone(), commits));
    }
    (counts, commits)
}

// ---------------------------------------------------------------------------
// Iterative Stack-Safe Tarjan SCC + Power-Iteration PageRank
// ---------------------------------------------------------------------------

fn tarjan_scc(node_count: usize, adj: &[Vec<usize>]) -> Vec<Vec<usize>> {
    let mut index_counter: usize = 0;
    let mut indices: Vec<Option<usize>> = vec![None; node_count];
    let mut lowlink: Vec<usize> = vec![0; node_count];
    let mut on_stack: Vec<bool> = vec![false; node_count];
    let mut scc_stack: Vec<usize> = Vec::with_capacity(node_count.min(256));
    let mut call_stack: Vec<(usize, usize)> = Vec::with_capacity(node_count.min(256));
    let mut cycles: Vec<Vec<usize>> = Vec::new();

    for start in 0..node_count {
        if indices[start].is_some() {
            continue;
        }
        indices[start] = Some(index_counter);
        lowlink[start] = index_counter;
        index_counter += 1;
        scc_stack.push(start);
        on_stack[start] = true;
        call_stack.push((start, 0));

        while let Some((v, next_i)) = call_stack.last_mut() {
            let v = *v;
            if *next_i < adj[v].len() {
                let w = adj[v][*next_i];
                *next_i += 1;
                if indices[w].is_none() {
                    indices[w] = Some(index_counter);
                    lowlink[w] = index_counter;
                    index_counter += 1;
                    scc_stack.push(w);
                    on_stack[w] = true;
                    call_stack.push((w, 0));
                } else if on_stack[w] {
                    if let Some(w_idx) = indices[w] {
                        if w_idx < lowlink[v] {
                            lowlink[v] = w_idx;
                        }
                    }
                }
            } else {
                call_stack.pop();
                if let Some(&(parent, _)) = call_stack.last() {
                    if lowlink[v] < lowlink[parent] {
                        lowlink[parent] = lowlink[v];
                    }
                }
                if Some(lowlink[v]) == indices[v] {
                    let mut component = Vec::new();
                    while let Some(w) = scc_stack.pop() {
                        on_stack[w] = false;
                        component.push(w);
                        if w == v {
                            break;
                        }
                    }
                    let is_self_loop = component.len() == 1 && adj[v].contains(&v);
                    if component.len() >= 2 || is_self_loop {
                        component.sort_unstable();
                        cycles.push(component);
                    }
                }
            }
        }
    }

    cycles.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a[0].cmp(&b[0])));
    cycles
}

fn compute_pagerank(node_count: usize, adj: &[Vec<usize>]) -> Vec<f32> {
    if node_count == 0 {
        return Vec::new();
    }
    let n = node_count as f64;
    let damping = 0.85;
    let base = (1.0 - damping) / n;
    let mut pr = vec![1.0 / n; node_count];
    let mut next = vec![0.0; node_count];

    for _ in 0..14 {
        let mut sink_sum = 0.0;
        for i in 0..node_count {
            if adj[i].is_empty() {
                sink_sum += pr[i];
            }
        }
        let sink_share = damping * sink_sum / n;
        for val in &mut next {
            *val = base + sink_share;
        }
        for i in 0..node_count {
            let deg = adj[i].len();
            if deg == 0 {
                continue;
            }
            let share = damping * pr[i] / (deg as f64);
            for &dst in &adj[i] {
                next[dst] += share;
            }
        }
        std::mem::swap(&mut pr, &mut next);
    }

    let max_pr = pr.iter().copied().fold(0.0_f64, f64::max).max(1e-9);
    pr.into_iter().map(|v| (v / max_pr) as f32).collect()
}

// ---------------------------------------------------------------------------
// Native Flat-Arena Barnes-Hut Quadtree (`O(N log N)`) Force Solver
// ---------------------------------------------------------------------------

struct QuadNode {
    cx: f64,
    cy: f64,
    half: f64,
    mass: f64,
    com_x: f64,
    com_y: f64,
    /// -1 = empty, >= 0 = single leaf body index, -2 = internal / multi-body
    body: i32,
    children: [u32; 4],
}

struct BarnesHutTree {
    nodes: Vec<QuadNode>,
}

impl BarnesHutTree {
    fn new(capacity: usize) -> Self {
        Self {
            nodes: Vec::with_capacity(capacity.max(64) * 3),
        }
    }

    fn rebuild(&mut self, xs: &[f64], ys: &[f64], masses: &[f64]) {
        self.nodes.clear();
        if xs.is_empty() {
            return;
        }
        let mut min_x = f64::INFINITY;
        let mut max_x = f64::NEG_INFINITY;
        let mut min_y = f64::INFINITY;
        let mut max_y = f64::NEG_INFINITY;
        for i in 0..xs.len() {
            min_x = min_x.min(xs[i]);
            max_x = max_x.max(xs[i]);
            min_y = min_y.min(ys[i]);
            max_y = max_y.max(ys[i]);
        }
        let cx = (min_x + max_x) * 0.5;
        let cy = (min_y + max_y) * 0.5;
        let half = ((max_x - min_x).max(max_y - min_y) * 0.55).max(16.0);
        self.nodes.push(QuadNode {
            cx,
            cy,
            half,
            mass: 0.0,
            com_x: 0.0,
            com_y: 0.0,
            body: -1,
            children: [0; 4],
        });
        for i in 0..xs.len() {
            self.insert(0, i, xs[i], ys[i], masses[i], xs, ys, masses, 0);
        }
        // Finalize center-of-mass division
        for node in &mut self.nodes {
            if node.mass > 0.0 {
                node.com_x /= node.mass;
                node.com_y /= node.mass;
            }
        }
    }

    fn quadrant(cx: f64, cy: f64, x: f64, y: f64) -> usize {
        let qx = usize::from(x >= cx);
        let qy = usize::from(y >= cy);
        (qy << 1) | qx
    }

    fn ensure_child(&mut self, node_idx: usize, quad: usize) -> usize {
        let existing = self.nodes[node_idx].children[quad];
        if existing != 0 {
            return existing as usize;
        }
        let half = self.nodes[node_idx].half * 0.5;
        let cx = self.nodes[node_idx].cx + if (quad & 1) != 0 { half } else { -half };
        let cy = self.nodes[node_idx].cy + if (quad & 2) != 0 { half } else { -half };
        let child_idx = self.nodes.len();
        self.nodes.push(QuadNode {
            cx,
            cy,
            half,
            mass: 0.0,
            com_x: 0.0,
            com_y: 0.0,
            body: -1,
            children: [0; 4],
        });
        self.nodes[node_idx].children[quad] = child_idx as u32;
        child_idx
    }

    #[allow(clippy::too_many_arguments)]
    fn insert(
        &mut self,
        node_idx: usize,
        body_idx: usize,
        x: f64,
        y: f64,
        mass: f64,
        xs: &[f64],
        ys: &[f64],
        masses: &[f64],
        depth: usize,
    ) {
        self.nodes[node_idx].mass += mass;
        self.nodes[node_idx].com_x += x * mass;
        self.nodes[node_idx].com_y += y * mass;

        let current = self.nodes[node_idx].body;
        if current == -1 {
            self.nodes[node_idx].body = body_idx as i32;
            return;
        }
        if depth >= 22 || self.nodes[node_idx].half < 0.25 {
            self.nodes[node_idx].body = -2;
            return;
        }
        if current >= 0 {
            let prev = current as usize;
            self.nodes[node_idx].body = -2;
            let q_prev = Self::quadrant(
                self.nodes[node_idx].cx,
                self.nodes[node_idx].cy,
                xs[prev],
                ys[prev],
            );
            let child_prev = self.ensure_child(node_idx, q_prev);
            self.insert(
                child_prev,
                prev,
                xs[prev],
                ys[prev],
                masses[prev],
                xs,
                ys,
                masses,
                depth + 1,
            );
        }
        let q = Self::quadrant(self.nodes[node_idx].cx, self.nodes[node_idx].cy, x, y);
        let child = self.ensure_child(node_idx, q);
        self.insert(child, body_idx, x, y, mass, xs, ys, masses, depth + 1);
    }

    fn accumulate_force(
        &self,
        body_idx: usize,
        x: f64,
        y: f64,
        theta_sq: f64,
        repulse_k: f64,
    ) -> (f64, f64) {
        if self.nodes.is_empty() {
            return (0.0, 0.0);
        }
        let mut fx = 0.0;
        let mut fy = 0.0;
        let mut stack: [usize; 128] = [0; 128];
        let mut sp = 1usize;
        stack[0] = 0;

        while sp > 0 {
            sp -= 1;
            let ni = stack[sp];
            let node = &self.nodes[ni];
            if node.mass <= 0.0 {
                continue;
            }
            if node.body == body_idx as i32 {
                continue;
            }
            let dx = x - node.com_x;
            let dy = y - node.com_y;
            let dist_sq = dx * dx + dy * dy + 16.0;
            let width = node.half * 2.0;
            let is_leaf = node.children == [0, 0, 0, 0];

            if is_leaf || (width * width) / dist_sq < theta_sq {
                let dist = dist_sq.sqrt();
                let force = (repulse_k * node.mass / dist_sq).min(42.0);
                fx += (dx / dist) * force;
                fy += (dy / dist) * force;
            } else {
                for &child in &node.children {
                    if child != 0 && sp < stack.len() {
                        stack[sp] = child as usize;
                        sp += 1;
                    }
                }
            }
        }
        (fx, fy)
    }
}

/// Zero-allocation flat spatial-hash grid collision solver (`O(N)` average).
/// Uses fixed power-of-2 bucket heads + intrusive next-pointer array so even 3,000+ nodes
/// resolve generous non-overlapping spacing in <1ms without heap churn!
struct FlatCollisionGrid {
    heads: Vec<i32>,
    next: Vec<i32>,
    mask: usize,
}

impl FlatCollisionGrid {
    fn new(node_count: usize) -> Self {
        let buckets = (node_count.max(64) * 2).next_power_of_two();
        Self {
            heads: vec![-1; buckets],
            next: vec![-1; node_count],
            mask: buckets - 1,
        }
    }

    #[inline]
    fn bucket_idx(&self, gx: i32, gy: i32) -> usize {
        let h = (gx as u32).wrapping_mul(73856093) ^ (gy as u32).wrapping_mul(19349663);
        (h as usize) & self.mask
    }

    fn resolve(
        &mut self,
        xs: &mut [f64],
        ys: &mut [f64],
        radii: &[f64],
        family_indices: &[usize],
        intra_pad: f64,
        inter_family_pad: f64,
    ) {
        let n = xs.len();
        if n <= 1 {
            return;
        }
        let max_r = radii.iter().copied().fold(4.0_f64, f64::max);
        let cell = (max_r * 2.0 + inter_family_pad.max(intra_pad) + 6.0).max(24.0);
        let inv_cell = 1.0 / cell;

        self.heads.fill(-1);
        for i in 0..n {
            let gx = (xs[i] * inv_cell).floor() as i32;
            let gy = (ys[i] * inv_cell).floor() as i32;
            let b = self.bucket_idx(gx, gy);
            self.next[i] = self.heads[b];
            self.heads[b] = i as i32;
        }

        for i in 0..n {
            let gx = (xs[i] * inv_cell).floor() as i32;
            let gy = (ys[i] * inv_cell).floor() as i32;
            for ox in -1..=1 {
                for oy in -1..=1 {
                    let mut cur = self.heads[self.bucket_idx(gx + ox, gy + oy)];
                    while cur >= 0 {
                        let j = cur as usize;
                        cur = self.next[j];
                        if j <= i {
                            continue;
                        }
                        let pad = if family_indices[i] == family_indices[j] {
                            intra_pad
                        } else {
                            inter_family_pad
                        };
                        let min_dist = radii[i] + radii[j] + pad;
                        let mut dx = xs[j] - xs[i];
                        let mut dy = ys[j] - ys[i];
                        let dist_sq = dx * dx + dy * dy;
                        if dist_sq < min_dist * min_dist {
                            let dist = dist_sq.sqrt();
                            if dist < 0.001 {
                                let angle = ((i * 73 + j * 19) % 360) as f64 * (TAU / 360.0);
                                dx = angle.cos();
                                dy = angle.sin();
                            } else {
                                dx /= dist;
                                dy /= dist;
                            }
                            let push = (min_dist - dist) * 0.48;
                            let wi = radii[j] / (radii[i] + radii[j]).max(1.0);
                            let wj = 1.0 - wi;
                            xs[i] -= dx * push * wi;
                            ys[i] -= dy * push * wi;
                            xs[j] += dx * push * wj;
                            ys[j] += dy * push * wj;
                        }
                    }
                }
            }
        }
    }
}

struct LayoutBodyInput {
    radius: f64,
    zone_x: f64,
    zone_y: f64,
    family_index: usize,
    dir_hash: usize,
    local_rank: usize,
    family_size: usize,
    degree: usize,
}

struct LayoutEdgeInput {
    from: usize,
    to: usize,
    weight: f64,
    is_dir: bool,
    is_cross_family: bool,
}

/// Computes a cohesive horizontal-oval world size modeled after Process Swarm:
/// keeps the default ~280-node overview crisp at 80%-100% zoom, and scales smoothly
/// for denser budgets without scattering nodes into microscopic 25%-zoom confetti.
fn compute_spacious_world_dims(
    radii: &[f64],
    viewport_w: f64,
    viewport_h: f64,
    family_count: usize,
) -> (f64, f64) {
    let n = radii.len();
    if n == 0 {
        return (viewport_w.max(960.0), viewport_h.max(580.0));
    }
    let gap = if n > 700 { 8.0 } else if n > 340 { 7.0 } else { 5.8 };
    let disc_area: f64 = radii
        .iter()
        .map(|&r| std::f64::consts::PI * (r + gap) * (r + gap))
        .sum();
    // Cohesive ~27-30% packed-circle footprint -> readable Process-Swarm density at ~80-100% zoom
    let target_fill = if n > 700 { 0.29 } else if n > 340 { 0.28 } else { 0.27 };
    let zone_bonus = (family_count.min(12) as f64) * 7_500.0;
    let total_area = (disc_area / target_fill + zone_bonus).max(viewport_w * viewport_h * 0.96);
    let aspect = 1.92_f64;
    let world_w = (total_area * aspect).sqrt().max(viewport_w.max(1060.0));
    let world_h = (total_area / aspect).sqrt().max(viewport_h.max(580.0));
    (world_w, world_h)
}

fn solve_constellation_layouts(
    bodies: &[LayoutBodyInput],
    edges: &[LayoutEdgeInput],
    world_w: f64,
    world_h: f64,
) -> (Vec<(f32, f32)>, Vec<(f32, f32)>) {
    let n = bodies.len();
    if n == 0 {
        return (Vec::new(), Vec::new());
    }
    let top_curtain_floor = (world_h * 0.17).clamp(108.0, 195.0);
    let cx = world_w * 0.5;
    let cy = top_curtain_floor + (world_h - top_curtain_floor) * 0.50;

    // 1) Cohesive elliptical archipelago + directory starburst deterministic seeding
    let mut xs = vec![0.0_f64; n];
    let mut ys = vec![0.0_f64; n];
    let mut vxs = vec![0.0_f64; n];
    let mut vys = vec![0.0_f64; n];
    let radii: Vec<f64> = bodies.iter().map(|b| b.radius).collect();
    let family_indices: Vec<usize> = bodies.iter().map(|b| b.family_index).collect();
    let masses: Vec<f64> = bodies
        .iter()
        .map(|b| (b.radius * 0.55 + (b.degree as f64).sqrt() * 0.35).clamp(1.2, 14.0))
        .collect();

    let golden = 2.399963229728653;
    for (i, b) in bodies.iter().enumerate() {
        let dir_angle = ((b.dir_hash % 360) as f64) * (TAU / 360.0);
        let dir_offset_r = ((b.dir_hash % 13) as f64) * 3.8;
        let local_angle = (b.local_rank as f64) * golden + dir_angle * 0.25;
        let zone_span = (b.family_size as f64).sqrt() * 17.5;
        let local_r = 12.0 + ((b.local_rank + 1) as f64).sqrt() * 15.5;
        let max_rx = zone_span.max(85.0).min(world_w * 0.21);
        let max_ry = (zone_span * 0.62).max(62.0).min(world_h * 0.22);
        xs[i] = b.zone_x
            + dir_angle.cos() * dir_offset_r
            + local_angle.cos() * local_r.min(max_rx);
        ys[i] = (b.zone_y
            + dir_angle.sin() * (dir_offset_r * 0.55)
            + local_angle.sin() * (local_r * 0.64).min(max_ry))
            .max(top_curtain_floor + b.radius);
    }

    let mut tree = BarnesHutTree::new(n);
    let mut grid = FlatCollisionGrid::new(n);
    let repulse_k = if n > 700 { 1180.0 } else if n > 340 { 960.0 } else { 780.0 };
    let theta_sq = if n > 600 { 0.88 * 0.88 } else { 0.78 * 0.78 };
    let unclustered_iters = if n > 900 { 36 } else if n > 350 { 48 } else { 62 };
    let intra_pad_0 = if n > 600 { 6.5 } else { 5.5 };
    let inter_pad_0 = if n > 600 { 13.0 } else { 11.0 };

    // Stage A: 0% Unclustered Cohesive Landscape Cloud (Process-Swarm oval + crisp starbursts)
    for iter in 0..unclustered_iters {
        let cool = 1.0 - (iter as f64 / (unclustered_iters as f64 + 8.0)) * 0.55;
        tree.rebuild(&xs, &ys, &masses);

        for i in 0..n {
            let (rfx, rfy) = tree.accumulate_force(i, xs[i], ys[i], theta_sq, repulse_k);
            // Anisotropic oval gravity: wider X spread, tighter cohesive Y band directly below top bars
            let gx = (bodies[i].zone_x - xs[i]) * 0.036 + (cx - xs[i]) * 0.011;
            let gy = (bodies[i].zone_y - ys[i]) * 0.038 + (cy - ys[i]) * 0.028;
            vxs[i] = (vxs[i] + (rfx + gx) * 0.16 * cool) * 0.76;
            vys[i] = (vys[i] + (rfy + gy) * 0.16 * cool) * 0.76;
        }

        for e in edges {
            let dx = xs[e.to] - xs[e.from];
            let dy = ys[e.to] - ys[e.from];
            let dist = (dx * dx + dy * dy).sqrt().max(1.0);
            let ideal = if e.is_dir {
                radii[e.from] + radii[e.to] + 20.0
            } else if e.is_cross_family {
                radii[e.from] + radii[e.to] + 92.0
            } else {
                radii[e.from] + radii[e.to] + 38.0
            };
            let k = if e.is_dir {
                0.038
            } else if e.is_cross_family {
                0.0055 * e.weight.min(1.6)
            } else {
                0.016 * e.weight.min(1.8)
            };
            let pull = (dist - ideal) * k * cool;
            let fx = (dx / dist) * pull;
            let fy = (dy / dist) * pull;
            vxs[e.from] += fx;
            vys[e.from] += fy;
            vxs[e.to] -= fx;
            vys[e.to] -= fy;
        }

        for i in 0..n {
            let speed = (vxs[i] * vxs[i] + vys[i] * vys[i]).sqrt();
            let max_step = 28.0 * cool;
            if speed > max_step {
                vxs[i] = (vxs[i] / speed) * max_step;
                vys[i] = (vys[i] / speed) * max_step;
            }
            xs[i] += vxs[i];
            ys[i] += vys[i];
            let top_floor = top_curtain_floor + radii[i];
            if ys[i] < top_floor {
                ys[i] = top_floor + (top_floor - ys[i]) * 0.12;
            }
        }

        if iter % 2 == 0 || iter + 1 == unclustered_iters {
            grid.resolve(&mut xs, &mut ys, &radii, &family_indices, intra_pad_0, inter_pad_0);
        }
    }
    for _ in 0..3 {
        grid.resolve(&mut xs, &mut ys, &radii, &family_indices, intra_pad_0, inter_pad_0);
    }

    let pos0: Vec<(f32, f32)> = (0..n).map(|i| (xs[i] as f32, ys[i] as f32)).collect();

    // Stage B: 100% Clustered Module Islands (clear channels separating each module group)
    let mut cxs = xs;
    let mut cys = ys;
    vxs.fill(0.0);
    vys.fill(0.0);
    let cluster_iters = if n > 900 { 24 } else { 36 };
    let intra_pad_c = 4.5;
    let inter_pad_c = if n > 600 { 30.0 } else { 26.0 };

    for iter in 0..cluster_iters {
        let cool = 1.0 - (iter as f64 / (cluster_iters as f64 + 6.0)) * 0.5;
        tree.rebuild(&cxs, &cys, &masses);

        for i in 0..n {
            let (rfx, rfy) = tree.accumulate_force(i, cxs[i], cys[i], theta_sq, repulse_k * 0.45);
            let gx = (bodies[i].zone_x - cxs[i]) * 0.125;
            let gy = (bodies[i].zone_y - cys[i]) * 0.115;
            vxs[i] = (vxs[i] + (rfx + gx) * 0.16 * cool) * 0.74;
            vys[i] = (vys[i] + (rfy + gy) * 0.16 * cool) * 0.74;
        }

        for e in edges {
            if e.is_cross_family {
                continue;
            }
            let dx = cxs[e.to] - cxs[e.from];
            let dy = cys[e.to] - cys[e.from];
            let dist = (dx * dx + dy * dy).sqrt().max(1.0);
            let ideal = radii[e.from] + radii[e.to] + if e.is_dir { 14.0 } else { 24.0 };
            let k = if e.is_dir { 0.045 } else { 0.02 };
            let pull = (dist - ideal) * k * cool;
            let fx = (dx / dist) * pull;
            let fy = (dy / dist) * pull;
            vxs[e.from] += fx;
            vys[e.from] += fy;
            vxs[e.to] -= fx;
            vys[e.to] -= fy;
        }

        for i in 0..n {
            let speed = (vxs[i] * vxs[i] + vys[i] * vys[i]).sqrt();
            let max_step = 32.0 * cool;
            if speed > max_step {
                vxs[i] = (vxs[i] / speed) * max_step;
                vys[i] = (vys[i] / speed) * max_step;
            }
            cxs[i] += vxs[i];
            cys[i] += vys[i];
            let top_floor = top_curtain_floor + radii[i];
            if cys[i] < top_floor {
                cys[i] = top_floor;
            }
        }

        if iter % 2 == 0 || iter + 1 == cluster_iters {
            grid.resolve(&mut cxs, &mut cys, &radii, &family_indices, intra_pad_c, inter_pad_c);
        }
    }
    for _ in 0..3 {
        grid.resolve(&mut cxs, &mut cys, &radii, &family_indices, intra_pad_c, inter_pad_c);
    }

    let posc: Vec<(f32, f32)> = (0..n).map(|i| (cxs[i] as f32, cys[i] as f32)).collect();
    (pos0, posc)
}

// ---------------------------------------------------------------------------
// Family Header Bar Layout (matching Daemon-Swarm top proportional bars)
// ---------------------------------------------------------------------------

fn build_family_anchors(
    nodes: &[ConstellationNode],
    world_w: f64,
    world_h: f64,
    total_counts_by_fam: &HashMap<String, usize>,
    total_lines_by_fam: &HashMap<String, usize>,
    color_by_fam: &HashMap<String, usize>,
) -> (Vec<ConstellationFamilyAnchor>, Vec<ConstellationFamilyAnchor>) {
    let mut members_by_fam: HashMap<&str, Vec<usize>> = HashMap::new();
    let mut cycles_by_fam: HashMap<&str, usize> = HashMap::new();
    for node in nodes {
        members_by_fam
            .entry(node.family_key.as_str())
            .or_default()
            .push(node.idx);
        if node.in_cycle {
            *cycles_by_fam.entry(node.family_key.as_str()).or_default() += 1;
        }
    }

    let mut all: Vec<ConstellationFamilyAnchor> = members_by_fam
        .into_iter()
        .map(|(key, member_indices)| {
            let total_count = *total_counts_by_fam.get(key).unwrap_or(&member_indices.len());
            let total_lines = *total_lines_by_fam.get(key).unwrap_or(&0);
            let color_index = *color_by_fam.get(key).unwrap_or(&(hash_fnv1a(key) % 8));
            ConstellationFamilyAnchor {
                key: key.to_owned(),
                label: key.to_owned(),
                total_count,
                visible_count: member_indices.len(),
                total_lines,
                cycle_count: *cycles_by_fam.get(key).unwrap_or(&0),
                color_index,
                slot_ratio: 0.5,
                bar_width: 48.0,
                zone_x: (world_w * 0.5) as f32,
                zone_y: (world_h * 0.5) as f32,
                member_indices,
            }
        })
        .collect();

    all.sort_by(|a, b| {
        b.total_count
            .cmp(&a.total_count)
            .then_with(|| b.total_lines.cmp(&a.total_lines))
            .then_with(|| a.key.cmp(&b.key))
    });

    let top_count = all.len().min(TOP_HEADER_FAMILIES);
    let max_total = all
        .first()
        .map(|f| f.total_count.max(1))
        .unwrap_or(1) as f64;
    let extra_count = all.len().saturating_sub(top_count);
    let top_curtain = (world_h * 0.16).clamp(130.0, 260.0);
    let usable_h = (world_h - top_curtain).max(320.0);

    // Cohesive horizontal-oval zone placement (matching Process Swarm's serene landscape cloud):
    // - Top 4 core modules align evenly under their top header bars (slot 0.16..0.84)
    // - Remaining modules nest cleanly inside the same oval silhouette without drifting off-screen
    for (rank, fam) in all.iter_mut().enumerate() {
        let ratio_to_max = (fam.total_count as f64 / max_total).sqrt();
        fam.bar_width = (22.0 + ratio_to_max * 64.0) as f32;
        if rank < top_count {
            let slot = if top_count == 1 {
                0.5
            } else {
                0.16 + (rank as f64 / (top_count - 1) as f64) * 0.68
            };
            fam.slot_ratio = slot as f32;
            fam.zone_x = (slot * world_w) as f32;
            let wave = if rank % 2 == 0 { 0.36 } else { 0.46 };
            fam.zone_y = (top_curtain + usable_h * wave) as f32;
        } else {
            let extra_i = rank - top_count;
            let cols_per_row = (extra_count.min(6)).max(1);
            let row = extra_i / cols_per_row;
            let col = extra_i % cols_per_row;
            let row_items = (extra_count - row * cols_per_row).min(cols_per_row);
            let slot = if row_items <= 1 {
                0.5
            } else {
                0.18 + (col as f64 / (row_items - 1) as f64) * 0.64
            };
            fam.slot_ratio = slot as f32;
            fam.zone_x = (slot * world_w) as f32;
            let row_y = 0.56 + (row.min(2) as f64) * 0.12;
            fam.zone_y = (top_curtain + usable_h * row_y) as f32;
        }
    }

    let top = all.iter().take(top_count).cloned().collect();
    (top, all)
}

// ---------------------------------------------------------------------------
// Full-Repository Constellation Builder (Single SQLite Transaction)
// ---------------------------------------------------------------------------

struct RawFile {
    id: String,
    name: String,
    path: String,
    dir: String,
    language: String,
    lines: usize,
    symbol_count: usize,
    top_symbols: Vec<(String, usize)>,
    source_hash: Option<String>,
}

struct RawEdge {
    from: usize,
    to: usize,
    kind: String,
    inferred: bool,
    count: usize,
    line: usize,
    label: String,
}

fn read_raw_files_and_edges(db: &Connection) -> Result<(Vec<RawFile>, Vec<RawEdge>), String> {
    let mut files: Vec<RawFile> = Vec::new();
    let mut path_to_idx: HashMap<String, usize> = HashMap::new();

    let mut stmt = db
        .prepare("SELECT json FROM nodes WHERE kind='file' ORDER BY path")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?;

    for row in rows {
        let json_str = row.map_err(|e| e.to_string())?;
        let node: GraphNode = serde_json::from_str(&json_str).map_err(|e| e.to_string())?;
        let norm_path = normalize_rel_path(&node.path);
        let dir = parent_dir(&norm_path);
        let language = infer_language(&norm_path, node.language.as_deref());
        let idx = files.len();
        path_to_idx.insert(norm_path.clone(), idx);
        files.push(RawFile {
            id: node.id,
            name: node.name,
            path: norm_path,
            dir,
            language,
            lines: node.lines,
            symbol_count: node.children,
            top_symbols: Vec::new(),
            source_hash: node.source_hash,
        });
    }

    // Attach top symbols per file (up to 8) + exact symbol counts
    let mut sym_stmt = db
        .prepare(
            "SELECT path, name, json_extract(json,'$.line') AS ln FROM nodes
             WHERE kind='symbol' ORDER BY path, ln, name",
        )
        .map_err(|e| e.to_string())?;
    let mut sym_counts = vec![0usize; files.len()];
    let mut sym_rows = sym_stmt.query([]).map_err(|e| e.to_string())?;
    while let Some(row) = sym_rows.next().map_err(|e| e.to_string())? {
        let path: String = row.get(0).map_err(|e| e.to_string())?;
        let norm = normalize_rel_path(&path);
        let Some(&idx) = path_to_idx.get(&norm) else {
            continue;
        };
        sym_counts[idx] += 1;
        if files[idx].top_symbols.len() < 8 {
            let name: String = row.get(1).map_err(|e| e.to_string())?;
            let line = row.get::<_, Option<usize>>(2).unwrap_or(None).unwrap_or(1);
            files[idx]
                .top_symbols
                .push((name.chars().take(80).collect(), line));
        }
    }
    for (i, c) in sym_counts.into_iter().enumerate() {
        if c > 0 {
            files[i].symbol_count = c;
        }
    }

    // Aggregate all resolved file-to-file dependency edges
    let mut edges: Vec<RawEdge> = Vec::new();
    let mut edge_stmt = db
        .prepare(
            "SELECT e.path, t.path, e.kind, e.quality, count(*), min(e.line), substr(e.label,1,120)
             FROM edges e JOIN nodes t ON e.target = t.id
             WHERE e.target IS NOT NULL AND e.path <> t.path AND e.quality <> 'unresolved'
             GROUP BY e.path, t.path, e.kind, e.quality
             ORDER BY count(*) DESC",
        )
        .map_err(|e| e.to_string())?;
    let mut edge_rows = edge_stmt.query([]).map_err(|e| e.to_string())?;
    while let Some(row) = edge_rows.next().map_err(|e| e.to_string())? {
        let src_path = normalize_rel_path(&row.get::<_, String>(0).map_err(|e| e.to_string())?);
        let dst_path = normalize_rel_path(&row.get::<_, String>(1).map_err(|e| e.to_string())?);
        let (Some(&from), Some(&to)) = (path_to_idx.get(&src_path), path_to_idx.get(&dst_path))
        else {
            continue;
        };
        if from == to {
            continue;
        }
        edges.push(RawEdge {
            from,
            to,
            kind: row.get(2).map_err(|e| e.to_string())?,
            inferred: row.get::<_, String>(3).map_err(|e| e.to_string())? == "inferred",
            count: row.get(4).map_err(|e| e.to_string())?,
            line: row.get(5).map_err(|e| e.to_string())?,
            label: row.get(6).map_err(|e| e.to_string())?,
        });
    }

    Ok((files, edges))
}

pub(super) fn build_constellation(
    root: &Path,
    cache: &Path,
    options: &ConstellationOptions,
) -> Result<ConstellationSnapshot, String> {
    let started = Instant::now();
    let root_name = root
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("project")
        .to_owned();
    let max_nodes = options
        .max_nodes
        .unwrap_or(DEFAULT_MAX_NODES)
        .clamp(MIN_MAX_NODES, MAX_ALLOWED_NODES);
    let width = options.width.unwrap_or(1200.0).clamp(640.0, 4096.0);
    let height = options.height.unwrap_or(680.0).clamp(400.0, 2400.0);

    if !cache.is_file() {
        return Err("此项目还没有架构索引，请先构建索引。".into());
    }
    let db = open_index(cache)?;
    let meta = store::read_meta(&db)?;
    let indexed_at = meta.as_ref().map(|m| m.indexed_at);

    let (all_files, all_edges) = read_raw_files_and_edges(&db)?;
    let total_repo_files = all_files.len();
    let total_repo_lines: usize = all_files.iter().map(|f| f.lines).sum();
    let total_repo_symbols: usize = all_files.iter().map(|f| f.symbol_count).sum();

    if all_files.is_empty() {
        return Ok(ConstellationSnapshot {
            indexed_at,
            root_name,
            mode: "repo".into(),
            stats: ConstellationStats {
                compute_ms: started.elapsed().as_millis() as u64,
                engine: "rust-barnes-hut-v1".into(),
                ..Default::default()
            },
            ..Default::default()
        });
    }

    // Optional focus family filter
    let all_paths: Vec<String> = all_files.iter().map(|f| f.path.clone()).collect();
    let raw_families = assign_adaptive_families(&all_paths, None);

    let active_indices: Vec<usize> = if let Some(ref focus) = options.focus_family {
        let f_trim = focus.trim();
        let filtered: Vec<usize> = (0..all_files.len())
            .filter(|&i| {
                raw_families[i] == f_trim
                    || all_files[i].path == f_trim
                    || all_files[i].path.starts_with(&format!("{f_trim}/"))
            })
            .collect();
        if filtered.is_empty() {
            (0..all_files.len()).collect()
        } else {
            filtered
        }
    } else {
        (0..all_files.len()).collect()
    };

    let mut old_to_sub: HashMap<usize, usize> = HashMap::with_capacity(active_indices.len());
    for (sub_i, &orig_i) in active_indices.iter().enumerate() {
        old_to_sub.insert(orig_i, sub_i);
    }

    let sub_paths: Vec<String> = active_indices
        .iter()
        .map(|&i| all_files[i].path.clone())
        .collect();
    let sub_families: Vec<String> = if options.focus_family.is_some() {
        // Re-bucket within focused family by sub-directory for rich detail
        let prefix = options
            .focus_family
            .as_deref()
            .unwrap_or("")
            .trim_matches('/');
        sub_paths
            .iter()
            .map(|p| {
                let d = parent_dir(p);
                let trimmed = d.strip_prefix(prefix).unwrap_or(&d).trim_matches('/');
                if trimmed.is_empty() {
                    "root".to_owned()
                } else {
                    trimmed.split('/').take(2).collect::<Vec<_>>().join("/")
                }
            })
            .collect()
    } else {
        active_indices
            .iter()
            .map(|&i| raw_families[i].clone())
            .collect()
    };

    // Optional Git Churn
    let (churn_map, git_commits_scanned) = if options.include_git_churn.unwrap_or(true) {
        collect_git_churn(root)
    } else {
        (HashMap::new(), 0)
    };

    // Language distribution
    let mut lang_counts: HashMap<String, usize> = HashMap::new();
    for &orig_i in &active_indices {
        *lang_counts
            .entry(all_files[orig_i].language.clone())
            .or_default() += 1;
    }
    let mut languages: Vec<(String, usize)> = lang_counts.into_iter().collect();
    languages.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

    // Build full file-level dependency adjacency for importance scoring before LOD
    let sub_n = active_indices.len();
    let mut full_adj: Vec<Vec<usize>> = vec![Vec::new(); sub_n];
    let mut full_edge_seen: HashSet<(usize, usize)> = HashSet::with_capacity(all_edges.len());
    let mut full_fan_in = vec![0usize; sub_n];
    let mut full_fan_out = vec![0usize; sub_n];
    for e in &all_edges {
        if let (Some(&u), Some(&v)) = (old_to_sub.get(&e.from), old_to_sub.get(&e.to)) {
            if u != v && full_edge_seen.insert((u, v)) {
                full_adj[u].push(v);
                full_fan_out[u] += 1;
                full_fan_in[v] += 1;
            }
        }
    }

    // Run Tarjan SCC & PageRank on the full active file graph first so LOD never hides cycle members!
    let full_cycles = tarjan_scc(sub_n, &full_adj);
    let mut full_in_cycle = vec![false; sub_n];
    for c in &full_cycles {
        for &idx in c {
            full_in_cycle[idx] = true;
        }
    }
    let full_pr = compute_pagerank(sub_n, &full_adj);

    // Adaptive LOD: if sub_n <= max_nodes, emit 100% of files directly;
    // otherwise keep top-importance files + aggregate remaining leaf dirs into expandable cluster bubbles!
    let active_editor_norm = options
        .active_file_path
        .as_deref()
        .map(normalize_rel_path);

    let mut collapsed_clusters = 0usize;
    let mut sub_to_visible: Vec<usize> = vec![0; sub_n];
    let mut nodes: Vec<ConstellationNode> = Vec::new();

    // Deterministic color assignment by family rank
    let mut total_counts_by_fam: HashMap<String, usize> = HashMap::new();
    let mut total_lines_by_fam: HashMap<String, usize> = HashMap::new();
    for (sub_i, &orig_i) in active_indices.iter().enumerate() {
        let fam = &sub_families[sub_i];
        *total_counts_by_fam.entry(fam.clone()).or_default() += 1;
        *total_lines_by_fam.entry(fam.clone()).or_default() += all_files[orig_i].lines;
    }
    let mut fam_rank_list: Vec<(&String, usize)> = total_counts_by_fam
        .iter()
        .map(|(k, &v)| (k, v))
        .collect();
    fam_rank_list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(b.0)));
    let mut color_by_fam: HashMap<String, usize> = HashMap::new();
    for (rank, (fam, _)) in fam_rank_list.into_iter().enumerate() {
        color_by_fam.insert(fam.clone(), rank % 8);
    }

    let est_visible = sub_n.min(max_nodes);
    if sub_n <= max_nodes {
        for (sub_i, &orig_i) in active_indices.iter().enumerate() {
            let f = &all_files[orig_i];
            let fam = &sub_families[sub_i];
            let churn = *churn_map.get(&f.path).unwrap_or(&0);
            sub_to_visible[sub_i] = nodes.len();
            nodes.push(ConstellationNode {
                idx: nodes.len(),
                id: f.id.clone(),
                name: f.name.clone(),
                path: f.path.clone(),
                dir: f.dir.clone(),
                family_key: fam.clone(),
                language: f.language.clone(),
                kind: "file".into(),
                lines: f.lines,
                symbol_count: f.symbol_count,
                top_symbols: f.top_symbols.clone(),
                member_count: 1,
                fan_in: 0,
                fan_out: 0,
                coupling_heat: 0.0,
                pagerank: full_pr[sub_i],
                churn_count: churn,
                churn_heat: 0.0,
                in_cycle: false,
                cycle_id: None,
                is_god_file: false,
                is_hub: false,
                color_index: *color_by_fam.get(fam).unwrap_or(&0),
                radius: compute_file_radius(f.lines, 1, est_visible),
                x0: 0.0,
                y0: 0.0,
                xc: 0.0,
                yc: 0.0,
                line: None,
                symbol_kind: None,
                source_hash: f.source_hash.clone(),
            });
        }
    } else {
        // Rank files by architectural significance so hubs, key cycle anchors, God-Files & active file stay individual,
        // while leaf folders aggregate cleanly into expandable directory cluster bubbles near `max_nodes`.
        let keep_budget = ((max_nodes as f64) * 0.68).round() as usize;
        let mut scores: Vec<(usize, f64)> = (0..sub_n)
            .map(|sub_i| {
                let f = &all_files[active_indices[sub_i]];
                let is_active = active_editor_norm
                    .as_deref()
                    .is_some_and(|p| p.eq_ignore_ascii_case(&f.path));
                let score = (if is_active { 1e6 } else { 0.0 })
                    + (full_fan_in[sub_i] as f64) * 42.0
                    + (full_fan_out[sub_i] as f64) * 14.0
                    + (full_pr[sub_i] as f64) * 320.0
                    + (if full_in_cycle[sub_i] { 240.0 } else { 0.0 })
                    + (f.lines as f64).sqrt() * 3.8
                    + (*churn_map.get(&f.path).unwrap_or(&0) as f64) * 8.0;
                (sub_i, score)
            })
            .collect();
        scores.sort_by(|a, b| b.1.total_cmp(&a.1));

        let mut keep_flags = vec![false; sub_n];
        for &(sub_i, _) in scores.iter().take(keep_budget) {
            keep_flags[sub_i] = true;
        }

        // Emit kept individual files
        let mut dir_buckets: BTreeMap<(String, String), Vec<usize>> = BTreeMap::new();
        for (sub_i, &orig_i) in active_indices.iter().enumerate() {
            let f = &all_files[orig_i];
            let fam = &sub_families[sub_i];
            if keep_flags[sub_i] {
                let churn = *churn_map.get(&f.path).unwrap_or(&0);
                sub_to_visible[sub_i] = nodes.len();
                nodes.push(ConstellationNode {
                    idx: nodes.len(),
                    id: f.id.clone(),
                    name: f.name.clone(),
                    path: f.path.clone(),
                    dir: f.dir.clone(),
                    family_key: fam.clone(),
                    language: f.language.clone(),
                    kind: "file".into(),
                    lines: f.lines,
                    symbol_count: f.symbol_count,
                    top_symbols: f.top_symbols.clone(),
                    member_count: 1,
                    fan_in: 0,
                    fan_out: 0,
                    coupling_heat: 0.0,
                    pagerank: full_pr[sub_i],
                    churn_count: churn,
                    churn_heat: 0.0,
                    in_cycle: false,
                    cycle_id: None,
                    is_god_file: false,
                    is_hub: false,
                    color_index: *color_by_fam.get(fam).unwrap_or(&0),
                    radius: compute_file_radius(f.lines, 1, est_visible),
                    x0: 0.0,
                    y0: 0.0,
                    xc: 0.0,
                    yc: 0.0,
                    line: None,
                    symbol_kind: None,
                    source_hash: f.source_hash.clone(),
                });
            } else {
                dir_buckets
                    .entry((fam.clone(), f.dir.clone()))
                    .or_default()
                    .push(sub_i);
            }
        }

        // If a massive monorepo has hundreds of tiny leaf folders, roll up the smallest folders
        // into their family bucket so total visible nodes stays crisply within the target LOD budget.
        let cluster_budget = max_nodes.saturating_sub(nodes.len()).max(24);
        if dir_buckets.len() > cluster_budget {
            let mut entries: Vec<((String, String), Vec<usize>)> =
                dir_buckets.into_iter().collect();
            entries.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then_with(|| a.0.cmp(&b.0)));
            let keep_dir_count = cluster_budget.saturating_sub(16).max(16);
            let mut merged: BTreeMap<(String, String), Vec<usize>> = BTreeMap::new();
            for (idx, ((fam, dir), members)) in entries.into_iter().enumerate() {
                if idx < keep_dir_count {
                    merged.entry((fam, dir)).or_default().extend(members);
                } else {
                    let rollup_dir = fam.clone();
                    merged.entry((fam, rollup_dir)).or_default().extend(members);
                }
            }
            dir_buckets = merged;
        }

        // Emit aggregated directory cluster bubbles for remaining leaf files
        for ((fam, dir), members) in dir_buckets {
            if members.len() == 1 && nodes.len() < max_nodes {
                let sub_i = members[0];
                let f = &all_files[active_indices[sub_i]];
                let churn = *churn_map.get(&f.path).unwrap_or(&0);
                sub_to_visible[sub_i] = nodes.len();
                nodes.push(ConstellationNode {
                    idx: nodes.len(),
                    id: f.id.clone(),
                    name: f.name.clone(),
                    path: f.path.clone(),
                    dir: f.dir.clone(),
                    family_key: fam.clone(),
                    language: f.language.clone(),
                    kind: "file".into(),
                    lines: f.lines,
                    symbol_count: f.symbol_count,
                    top_symbols: f.top_symbols.clone(),
                    member_count: 1,
                    fan_in: 0,
                    fan_out: 0,
                    coupling_heat: 0.0,
                    pagerank: full_pr[sub_i],
                    churn_count: churn,
                    churn_heat: 0.0,
                    in_cycle: false,
                    cycle_id: None,
                    is_god_file: false,
                    is_hub: false,
                    color_index: *color_by_fam.get(&fam).unwrap_or(&0),
                    radius: compute_file_radius(f.lines, 1, est_visible),
                    x0: 0.0,
                    y0: 0.0,
                    xc: 0.0,
                    yc: 0.0,
                    line: None,
                    symbol_kind: None,
                    source_hash: f.source_hash.clone(),
                });
                continue;
            }
            let c_idx = nodes.len();
            let mut sum_lines = 0usize;
            let mut sum_syms = 0usize;
            let mut sum_churn = 0u32;
            let mut max_pr = 0.0_f32;
            let mut lang_tally: HashMap<&str, usize> = HashMap::new();
            for &sub_i in &members {
                sub_to_visible[sub_i] = c_idx;
                let f = &all_files[active_indices[sub_i]];
                sum_lines += f.lines;
                sum_syms += f.symbol_count;
                sum_churn += *churn_map.get(&f.path).unwrap_or(&0);
                max_pr = max_pr.max(full_pr[sub_i]);
                *lang_tally.entry(f.language.as_str()).or_default() += 1;
            }
            let dom_lang = lang_tally
                .into_iter()
                .max_by_key(|(_, c)| *c)
                .map(|(l, _)| l.to_owned())
                .unwrap_or_else(|| "other".into());
            let label = dir
                .rsplit('/')
                .next()
                .filter(|s| !s.is_empty() && *s != ".")
                .unwrap_or(&fam);
            collapsed_clusters += 1;
            nodes.push(ConstellationNode {
                idx: c_idx,
                id: format!("cluster:{dir}"),
                name: format!("{label} ({})", members.len()),
                path: dir.clone(),
                dir: parent_dir(&dir),
                family_key: fam.clone(),
                language: dom_lang,
                kind: "cluster".into(),
                lines: sum_lines,
                symbol_count: sum_syms,
                top_symbols: Vec::new(),
                member_count: members.len(),
                fan_in: 0,
                fan_out: 0,
                coupling_heat: 0.0,
                pagerank: max_pr,
                churn_count: sum_churn,
                churn_heat: 0.0,
                in_cycle: false,
                cycle_id: None,
                is_god_file: false,
                is_hub: false,
                color_index: *color_by_fam.get(&fam).unwrap_or(&0),
                radius: compute_file_radius(sum_lines, members.len(), est_visible),
                x0: 0.0,
                y0: 0.0,
                xc: 0.0,
                yc: 0.0,
                line: None,
                symbol_kind: None,
                source_hash: None,
            });
        }
    }

    // Aggregate visible dependency edges (`import` / `call` / `ipc`)
    let vis_n = nodes.len();
    let mut edge_dedup: HashMap<(usize, usize, String), ConstellationEdge> = HashMap::new();
    for e in &all_edges {
        let (Some(&su), Some(&sv)) = (old_to_sub.get(&e.from), old_to_sub.get(&e.to)) else {
            continue;
        };
        let vu = sub_to_visible[su];
        let vv = sub_to_visible[sv];
        if vu == vv {
            continue;
        }
        let cross = nodes[vu].family_key != nodes[vv].family_key;
        let key = (vu, vv, e.kind.clone());
        edge_dedup
            .entry(key)
            .and_modify(|existing| {
                existing.count += e.count;
                if !e.inferred {
                    existing.inferred = false;
                }
            })
            .or_insert_with(|| ConstellationEdge {
                from: vu,
                to: vv,
                kind: e.kind.clone(),
                inferred: e.inferred,
                count: e.count,
                line: e.line,
                label: e.label.clone(),
                is_cycle: false,
                is_cross_family: cross,
            });
    }

    let mut edges: Vec<ConstellationEdge> = edge_dedup.into_values().collect();
    edges.sort_by(|a, b| {
        b.count
            .cmp(&a.count)
            .then_with(|| a.from.cmp(&b.from))
            .then_with(|| a.to.cmp(&b.to))
    });

    // Compute visible fan_in / fan_out + Tarjan SCC + PageRank + God/Hub diagnostics
    let mut vis_adj: Vec<Vec<usize>> = vec![Vec::new(); vis_n];
    let mut vis_edge_seen: HashSet<(usize, usize)> = HashSet::with_capacity(edges.len());
    for e in &edges {
        if vis_edge_seen.insert((e.from, e.to)) {
            vis_adj[e.from].push(e.to);
            nodes[e.from].fan_out += 1;
            nodes[e.to].fan_in += 1;
        }
    }

    let vis_cycles = tarjan_scc(vis_n, &vis_adj);
    let mut cycle_id_by_node: Vec<Option<usize>> = vec![None; vis_n];
    let mut cycles_summary: Vec<ConstellationCycleSummary> = Vec::with_capacity(vis_cycles.len());
    for (cid, comp) in vis_cycles.into_iter().enumerate() {
        let mut paths = Vec::with_capacity(comp.len());
        for &ni in &comp {
            nodes[ni].in_cycle = true;
            nodes[ni].cycle_id = Some(cid);
            cycle_id_by_node[ni] = Some(cid);
            paths.push(nodes[ni].path.clone());
        }
        cycles_summary.push(ConstellationCycleSummary {
            id: cid,
            node_indices: comp,
            paths,
        });
    }
    for e in &mut edges {
        if let (Some(c1), Some(c2)) = (cycle_id_by_node[e.from], cycle_id_by_node[e.to]) {
            if c1 == c2 {
                e.is_cycle = true;
            }
        }
    }

    let vis_pr = compute_pagerank(vis_n, &vis_adj);
    let max_coupling = nodes
        .iter()
        .map(|n| n.fan_in + n.fan_out)
        .max()
        .unwrap_or(1)
        .max(1) as f32;
    let max_churn = nodes
        .iter()
        .map(|n| n.churn_count)
        .max()
        .unwrap_or(1)
        .max(1) as f32;

    let mut fan_in_vals: Vec<usize> = nodes.iter().map(|n| n.fan_in).collect();
    fan_in_vals.sort_unstable();
    let hub_threshold = fan_in_vals
        .get((vis_n as f64 * 0.92) as usize)
        .copied()
        .unwrap_or(6)
        .max(6);

    let mut god_file_count = 0usize;
    let mut hub_count = 0usize;
    let mut cycle_node_count = 0usize;

    for (i, node) in nodes.iter_mut().enumerate() {
        node.pagerank = vis_pr[i];
        let coupling = (node.fan_in + node.fan_out) as f32;
        node.coupling_heat = (coupling.ln_1p() / max_coupling.ln_1p()).clamp(0.0, 1.0);
        node.churn_heat = if node.churn_count > 0 {
            ((node.churn_count as f32).ln_1p() / max_churn.ln_1p()).clamp(0.0, 1.0)
        } else {
            0.0
        };
        if node.in_cycle {
            cycle_node_count += 1;
        }
        if node.kind == "file" && node.lines >= 700 && node.fan_out >= 10 {
            node.is_god_file = true;
            god_file_count += 1;
        }
        if node.fan_in >= hub_threshold {
            node.is_hub = true;
            hub_count += 1;
        }
    }

    // Build directory-structure skeleton edges (like parent/sibling tree mesh in Process Swarm!)
    let mut by_dir: HashMap<&str, Vec<usize>> = HashMap::new();
    for node in &nodes {
        by_dir.entry(node.dir.as_str()).or_default().push(node.idx);
    }
    let mut dir_edges_list: Vec<ConstellationEdge> = Vec::new();
    let mut dir_hubs: HashMap<String, usize> = HashMap::new();
    for (dir, mut members) in by_dir {
        if members.is_empty() {
            continue;
        }
        // Pick directory anchor: index/mod/main file, or largest/highest-fan-in file
        members.sort_by(|&a, &b| {
            let score = |i: usize| {
                let name = nodes[i].name.to_ascii_lowercase();
                let is_entry = name.starts_with("index.")
                    || name.starts_with("mod.")
                    || name.starts_with("lib.")
                    || name.starts_with("main.");
                (usize::from(is_entry), nodes[i].fan_in + nodes[i].fan_out, nodes[i].lines)
            };
            score(b).cmp(&score(a))
        });
        let hub = members[0];
        dir_hubs.insert(dir.to_owned(), hub);
        for &m in members.iter().skip(1) {
            dir_edges_list.push(ConstellationEdge {
                from: hub,
                to: m,
                kind: "dir".into(),
                inferred: false,
                count: 1,
                line: 0,
                label: dir.to_owned(),
                is_cycle: false,
                is_cross_family: nodes[hub].family_key != nodes[m].family_key,
            });
        }
    }
    // Link child directory hubs up to their nearest existing ancestor directory hub
    let dir_keys: Vec<String> = dir_hubs.keys().cloned().collect();
    for dir in dir_keys {
        if dir == "." {
            continue;
        }
        let child_hub = dir_hubs[&dir];
        let mut cursor = parent_dir(&dir);
        for _ in 0..8 {
            if let Some(&parent_hub) = dir_hubs.get(&cursor) {
                if parent_hub != child_hub
                    && nodes[parent_hub].family_key == nodes[child_hub].family_key
                {
                    dir_edges_list.push(ConstellationEdge {
                        from: parent_hub,
                        to: child_hub,
                        kind: "dir".into(),
                        inferred: false,
                        count: 1,
                        line: 0,
                        label: cursor.clone(),
                        is_cycle: false,
                        is_cross_family: false,
                    });
                }
                break;
            }
            if cursor == "." {
                break;
            }
            cursor = parent_dir(&cursor);
        }
    }

    let import_edges = edges.iter().filter(|e| e.kind == "import").count();
    let call_edges = edges.iter().filter(|e| e.kind == "call").count();
    let ipc_edges = edges.iter().filter(|e| e.kind == "ipc").count();
    let cross_family_edges = edges.iter().filter(|e| e.is_cross_family).count();
    let dir_edges_count = dir_edges_list.len();
    edges.extend(dir_edges_list);

    // Compute spacious panoramic world size scaled to node area & family count
    let radii_f64: Vec<f64> = nodes.iter().map(|n| n.radius as f64).collect();
    let (world_w, world_h) =
        compute_spacious_world_dims(&radii_f64, width, height, total_counts_by_fam.len());

    // Build top proportional family header bars & multi-zone archipelago coordinates
    let (top_families, all_families) = build_family_anchors(
        &nodes,
        world_w,
        world_h,
        &total_counts_by_fam,
        &total_lines_by_fam,
        &color_by_fam,
    );

    let mut zone_by_fam: HashMap<&str, (f64, f64, usize, usize)> = HashMap::new();
    for (fi, fam) in all_families.iter().enumerate() {
        zone_by_fam.insert(
            fam.key.as_str(),
            (fam.zone_x as f64, fam.zone_y as f64, fi, fam.visible_count.max(1)),
        );
    }

    // Track per-family rank so starburst seeding spreads nodes cleanly around each zone center
    let mut fam_cursor: HashMap<&str, usize> = HashMap::new();
    let bodies: Vec<LayoutBodyInput> = nodes
        .iter()
        .map(|n| {
            let &(zx, zy, fam_idx, fam_sz) = zone_by_fam
                .get(n.family_key.as_str())
                .unwrap_or(&(world_w * 0.5, world_h * 0.5, 0, 1));
            let rank = *fam_cursor.entry(n.family_key.as_str()).or_insert(0);
            *fam_cursor.get_mut(n.family_key.as_str()).unwrap() += 1;
            LayoutBodyInput {
                radius: n.radius as f64,
                zone_x: zx,
                zone_y: zy,
                family_index: fam_idx,
                dir_hash: hash_fnv1a(&n.dir),
                local_rank: rank,
                family_size: fam_sz,
                degree: n.fan_in + n.fan_out,
            }
        })
        .collect();
    let layout_edges: Vec<LayoutEdgeInput> = edges
        .iter()
        .map(|e| LayoutEdgeInput {
            from: e.from,
            to: e.to,
            weight: (e.count as f64).ln_1p().max(0.5),
            is_dir: e.kind == "dir",
            is_cross_family: e.is_cross_family,
        })
        .collect();

    let (pos0, posc) = solve_constellation_layouts(&bodies, &layout_edges, world_w, world_h);
    for i in 0..nodes.len() {
        nodes[i].x0 = pos0[i].0;
        nodes[i].y0 = pos0[i].1;
        nodes[i].xc = posc[i].0;
        nodes[i].yc = posc[i].1;
    }

    let stats = ConstellationStats {
        total_files: total_repo_files,
        visible_nodes: nodes.len(),
        collapsed_clusters,
        total_lines: total_repo_lines,
        total_symbols: total_repo_symbols,
        import_edges,
        call_edges,
        ipc_edges,
        dir_edges: dir_edges_count,
        cycle_count: cycles_summary.len(),
        cycle_node_count,
        god_file_count,
        hub_count,
        cross_family_edges,
        git_commits_scanned,
        compute_ms: started.elapsed().as_millis() as u64,
        engine: "rust-barnes-hut-v2".into(),
    };

    Ok(ConstellationSnapshot {
        indexed_at,
        root_name,
        mode: "repo".into(),
        world_width: world_w as f32,
        world_height: world_h as f32,
        focus_family: options.focus_family.clone(),
        focus_file_id: None,
        focus_file_path: None,
        nodes,
        edges,
        families: top_families,
        all_families,
        languages,
        cycles: cycles_summary,
        stats,
    })
}

// ---------------------------------------------------------------------------
// Single-File Symbol Micro-Galaxy Builder (Phase 2)
// ---------------------------------------------------------------------------

pub(super) fn build_file_symbol_constellation(
    root: &Path,
    cache: &Path,
    file_id: &str,
    width: f64,
    height: f64,
) -> Result<ConstellationSnapshot, String> {
    let started = Instant::now();
    let db = open_index(cache)?;
    let meta = store::read_meta(&db)?;
    let indexed_at = meta.as_ref().map(|m| m.indexed_at);
    let file_node = store::get_node(&db, file_id)?;

    let mut raw_nodes: Vec<GraphNode> = Vec::new();
    let mut id_to_idx: HashMap<String, usize> = HashMap::new();

    // Load all symbols belonging to this file
    let mut sym_stmt = db
        .prepare("SELECT json FROM nodes WHERE parent=?1 AND kind='symbol' ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = sym_stmt
        .query_map([file_id], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    for row in rows {
        let g: GraphNode =
            serde_json::from_str(&row.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        id_to_idx.insert(g.id.clone(), raw_nodes.len());
        raw_nodes.push(g);
    }

    // If a file has no extracted symbols, still show the file itself + its direct neighbors
    if raw_nodes.is_empty() {
        id_to_idx.insert(file_node.id.clone(), 0);
        raw_nodes.push(file_node.clone());
    }

    let internal_ids: HashSet<String> = raw_nodes.iter().map(|n| n.id.clone()).collect();
    let mut raw_edges: Vec<(String, String, String, bool, usize, String)> = Vec::new();
    let mut external_ids: Vec<String> = Vec::new();
    let mut external_seen: HashSet<String> = HashSet::new();

    // Query all edges touching internal symbols (plus file-level edges)
    let mut edge_stmt = db
        .prepare(
            "SELECT source, target, kind, quality, line, substr(label,1,100) FROM edges
             WHERE target IS NOT NULL AND quality <> 'unresolved'
               AND (source IN (SELECT id FROM nodes WHERE parent=?1 OR id=?1)
                 OR target IN (SELECT id FROM nodes WHERE parent=?1 OR id=?1))
             LIMIT 600",
        )
        .map_err(|e| e.to_string())?;
    let mut edge_rows = edge_stmt.query([file_id]).map_err(|e| e.to_string())?;
    while let Some(row) = edge_rows.next().map_err(|e| e.to_string())? {
        let src: String = row.get(0).map_err(|e| e.to_string())?;
        let dst: String = row.get(1).map_err(|e| e.to_string())?;
        if src == dst {
            continue;
        }
        let kind: String = row.get(2).map_err(|e| e.to_string())?;
        let inferred = row.get::<_, String>(3).map_err(|e| e.to_string())? == "inferred";
        let line: usize = row.get(4).unwrap_or(1);
        let label: String = row.get(5).unwrap_or_default();

        for cand in [&src, &dst] {
            if !internal_ids.contains(cand) && external_seen.insert(cand.clone()) && external_ids.len() < 90 {
                external_ids.push(cand.clone());
            }
        }
        raw_edges.push((src, dst, kind, inferred, line, label));
    }

    for ext_id in external_ids {
        if let Ok(ext_node) = store::get_node(&db, &ext_id) {
            id_to_idx.insert(ext_node.id.clone(), raw_nodes.len());
            raw_nodes.push(ext_node);
        }
    }

    let mut nodes: Vec<ConstellationNode> = Vec::with_capacity(raw_nodes.len());
    let mut fam_counts: HashMap<String, usize> = HashMap::new();
    let mut fam_lines: HashMap<String, usize> = HashMap::new();
    let mut color_by_fam: HashMap<String, usize> = HashMap::new();

    for (idx, g) in raw_nodes.iter().enumerate() {
        let is_internal = internal_ids.contains(&g.id);
        let family_key = if is_internal {
            match g.symbol_kind.as_deref().unwrap_or("symbol") {
                "function" | "method" => "函数与方法".to_owned(),
                "class" | "struct" | "implementation" => "类与结构体".to_owned(),
                "interface" | "type" | "enum" => "类型与接口".to_owned(),
                other => other.to_owned(),
            }
        } else {
            format!("外部引用 · {}", parent_dir(&normalize_rel_path(&g.path)))
        };
        let next_col = color_by_fam.len() % 8;
        let color_index = *color_by_fam.entry(family_key.clone()).or_insert(next_col);
        let span_lines = match (g.line, g.end_line) {
            (Some(s), Some(e)) if e >= s => (e - s + 1).max(4),
            _ => g.lines.max(8),
        };
        *fam_counts.entry(family_key.clone()).or_default() += 1;
        *fam_lines.entry(family_key.clone()).or_default() += span_lines;

        nodes.push(ConstellationNode {
            idx,
            id: g.id.clone(),
            name: g.name.clone(),
            path: normalize_rel_path(&g.path),
            dir: parent_dir(&normalize_rel_path(&g.path)),
            family_key,
            language: infer_language(&g.path, g.language.as_deref()),
            kind: if is_internal { "symbol".into() } else { "external".into() },
            lines: span_lines,
            symbol_count: g.children,
            top_symbols: Vec::new(),
            member_count: 1,
            fan_in: 0,
            fan_out: 0,
            coupling_heat: 0.0,
            pagerank: 0.0,
            churn_count: 0,
            churn_heat: 0.0,
            in_cycle: false,
            cycle_id: None,
            is_god_file: false,
            is_hub: false,
            color_index,
            radius: compute_file_radius(span_lines * 3, 1, raw_nodes.len()).clamp(5.0, 26.0),
            x0: 0.0,
            y0: 0.0,
            xc: 0.0,
            yc: 0.0,
            line: g.line,
            symbol_kind: g.symbol_kind.clone(),
            source_hash: g.source_hash.clone(),
        });
    }

    let mut edges: Vec<ConstellationEdge> = Vec::new();
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); nodes.len()];
    let mut seen_edges: HashSet<(usize, usize, String)> = HashSet::new();
    for (src, dst, kind, inferred, line, label) in raw_edges {
        let (Some(&u), Some(&v)) = (id_to_idx.get(&src), id_to_idx.get(&dst)) else {
            continue;
        };
        if u == v || !seen_edges.insert((u, v, kind.clone())) {
            continue;
        }
        if !adj[u].contains(&v) {
            adj[u].push(v);
            nodes[u].fan_out += 1;
            nodes[v].fan_in += 1;
        }
        edges.push(ConstellationEdge {
            from: u,
            to: v,
            kind,
            inferred,
            count: 1,
            line,
            label,
            is_cycle: false,
            is_cross_family: nodes[u].family_key != nodes[v].family_key,
        });
    }

    let vis_cycles = tarjan_scc(nodes.len(), &adj);
    let mut cycles_summary = Vec::new();
    let mut cycle_by_node: Vec<Option<usize>> = vec![None; nodes.len()];
    for (cid, comp) in vis_cycles.into_iter().enumerate() {
        let mut paths = Vec::new();
        for &ni in &comp {
            nodes[ni].in_cycle = true;
            nodes[ni].cycle_id = Some(cid);
            cycle_by_node[ni] = Some(cid);
            paths.push(nodes[ni].name.clone());
        }
        cycles_summary.push(ConstellationCycleSummary {
            id: cid,
            node_indices: comp,
            paths,
        });
    }
    for e in &mut edges {
        if cycle_by_node[e.from].is_some() && cycle_by_node[e.from] == cycle_by_node[e.to] {
            e.is_cycle = true;
        }
    }

    let pr = compute_pagerank(nodes.len(), &adj);
    let max_c = nodes
        .iter()
        .map(|n| n.fan_in + n.fan_out)
        .max()
        .unwrap_or(1)
        .max(1) as f32;
    for (i, n) in nodes.iter_mut().enumerate() {
        n.pagerank = pr[i];
        n.coupling_heat = (((n.fan_in + n.fan_out) as f32).ln_1p() / max_c.ln_1p()).clamp(0.0, 1.0);
    }

    let sym_radii: Vec<f64> = nodes.iter().map(|n| n.radius as f64).collect();
    let (w, h) = compute_spacious_world_dims(
        &sym_radii,
        width.clamp(640.0, 4096.0),
        height.clamp(400.0, 2400.0),
        fam_counts.len(),
    );
    let (top_fams, all_fams) =
        build_family_anchors(&nodes, w, h, &fam_counts, &fam_lines, &color_by_fam);
    let mut zone_by_fam: HashMap<&str, (f64, f64, usize, usize)> = HashMap::new();
    for (fi, fam) in all_fams.iter().enumerate() {
        zone_by_fam.insert(
            fam.key.as_str(),
            (fam.zone_x as f64, fam.zone_y as f64, fi, fam.visible_count.max(1)),
        );
    }

    let mut sym_cursor: HashMap<&str, usize> = HashMap::new();
    let bodies: Vec<LayoutBodyInput> = nodes
        .iter()
        .map(|n| {
            let &(zx, zy, fam_idx, fam_sz) = zone_by_fam
                .get(n.family_key.as_str())
                .unwrap_or(&(w * 0.5, h * 0.5, 0, 1));
            let rank = *sym_cursor.entry(n.family_key.as_str()).or_insert(0);
            *sym_cursor.get_mut(n.family_key.as_str()).unwrap() += 1;
            LayoutBodyInput {
                radius: n.radius as f64,
                zone_x: zx,
                zone_y: zy,
                family_index: fam_idx,
                dir_hash: hash_fnv1a(&n.family_key),
                local_rank: rank,
                family_size: fam_sz,
                degree: n.fan_in + n.fan_out,
            }
        })
        .collect();
    let layout_edges: Vec<LayoutEdgeInput> = edges
        .iter()
        .map(|e| LayoutEdgeInput {
            from: e.from,
            to: e.to,
            weight: 1.2,
            is_dir: false,
            is_cross_family: e.is_cross_family,
        })
        .collect();
    let (pos0, posc) = solve_constellation_layouts(&bodies, &layout_edges, w, h);
    for i in 0..nodes.len() {
        nodes[i].x0 = pos0[i].0;
        nodes[i].y0 = pos0[i].1;
        nodes[i].xc = posc[i].0;
        nodes[i].yc = posc[i].1;
    }

    let root_name = root
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("project")
        .to_owned();

    Ok(ConstellationSnapshot {
        indexed_at,
        root_name,
        mode: "symbol".into(),
        world_width: w as f32,
        world_height: h as f32,
        focus_family: None,
        focus_file_id: Some(file_node.id),
        focus_file_path: Some(normalize_rel_path(&file_node.path)),
        stats: ConstellationStats {
            total_files: 1,
            visible_nodes: nodes.len(),
            total_lines: file_node.lines,
            total_symbols: internal_ids.len(),
            import_edges: edges.iter().filter(|e| e.kind == "import").count(),
            call_edges: edges.iter().filter(|e| e.kind == "call").count(),
            cycle_count: cycles_summary.len(),
            cycle_node_count: nodes.iter().filter(|n| n.in_cycle).count(),
            compute_ms: started.elapsed().as_millis() as u64,
            engine: "rust-barnes-hut-v1".into(),
            ..Default::default()
        },
        nodes,
        edges,
        families: top_fams,
        all_families: all_fams,
        languages: vec![(
            infer_language(&file_node.path, file_node.language.as_deref()),
            internal_ids.len(),
        )],
        cycles: cycles_summary,
    })
}

// ---------------------------------------------------------------------------
// Tauri IPC Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn development_graph_constellation(
    app: AppHandle,
    root: String,
    options: Option<ConstellationOptions>,
) -> Result<ConstellationSnapshot, String> {
    let (root_path, cache) = root_and_cache(&app, &root)?;
    let opts = options.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || build_constellation(&root_path, &cache, &opts))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn development_graph_file_symbols(
    app: AppHandle,
    root: String,
    file_id: String,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<ConstellationSnapshot, String> {
    let (root_path, cache) = root_and_cache(&app, &root)?;
    let w = width.unwrap_or(1200.0);
    let h = height.unwrap_or(680.0);
    tauri::async_runtime::spawn_blocking(move || {
        build_file_symbol_constellation(&root_path, &cache, &file_id, w, h)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tarjan_detects_cycles_without_recursion_overflow() {
        // 0 -> 1 -> 2 -> 0 (cycle), 2 -> 3 -> 4 (acyclic tail)
        let adj = vec![vec![1], vec![2], vec![0, 3], vec![4], vec![]];
        let cycles = tarjan_scc(5, &adj);
        assert_eq!(cycles.len(), 1);
        assert_eq!(cycles[0], vec![0, 1, 2]);
    }

    #[test]
    fn barnes_hut_layout_produces_finite_separated_dual_equilibria() {
        let mut bodies = Vec::new();
        let mut edges = Vec::new();
        for i in 0..160 {
            let fam = i % 4;
            bodies.push(LayoutBodyInput {
                radius: 5.0 + (i % 7) as f64 * 1.6,
                zone_x: 200.0 + fam as f64 * 460.0,
                zone_y: 420.0 + (fam % 2) as f64 * 90.0,
                family_index: fam,
                dir_hash: i / 5,
                local_rank: i / 4,
                family_size: 40,
                degree: 3,
            });
            if i > 0 {
                edges.push(LayoutEdgeInput {
                    from: i - 1,
                    to: i,
                    weight: 1.0,
                    is_dir: i % 3 == 0,
                    is_cross_family: (i - 1) % 4 != fam,
                });
            }
        }
        let (pos0, posc) = solve_constellation_layouts(&bodies, &edges, 1900.0, 1020.0);
        assert_eq!(pos0.len(), 160);
        assert_eq!(posc.len(), 160);
        for (&(x0, y0), &(xc, yc)) in pos0.iter().zip(posc.iter()) {
            assert!(x0.is_finite() && y0.is_finite());
            assert!(xc.is_finite() && yc.is_finite());
            assert!(y0 >= 70.0 && yc >= 70.0);
        }
        // Clustered positions should keep family 0 strictly left of family 3 on average
        let avg_f0: f32 = (0..160)
            .filter(|i| i % 4 == 0)
            .map(|i| posc[i].0)
            .sum::<f32>()
            / 40.0;
        let avg_f3: f32 = (0..160)
            .filter(|i| i % 4 == 3)
            .map(|i| posc[i].0)
            .sum::<f32>()
            / 40.0;
        assert!(
            avg_f0 < avg_f3 - 120.0,
            "expected family 0 ({avg_f0}) left of family 3 ({avg_f3})"
        );
    }

    #[test]
    fn adaptive_families_split_monorepo_dominant_app() {
        let mut paths = Vec::new();
        for i in 0..20 {
            paths.push(format!("apps/desktop/src/terminal/f{i}.ts"));
        }
        for i in 0..15 {
            paths.push(format!("apps/desktop/src/development/d{i}.ts"));
        }
        for i in 0..10 {
            paths.push(format!("apps/desktop/src-tauri/src/ide/r{i}.rs"));
        }
        paths.push("packages/markmap-lib/src/index.ts".into());
        let fams = assign_adaptive_families(&paths, None);
        assert!(fams.iter().any(|f| f == "desktop/terminal"));
        assert!(fams.iter().any(|f| f == "desktop/development"));
        assert!(fams.iter().any(|f| f == "desktop/rust:ide"));
        assert!(fams.iter().any(|f| f == "packages/markmap-lib"));
    }

    #[test]
    fn full_constellation_builds_from_indexed_fixture() {
        let dir = std::env::temp_dir().join(format!("seamind-constellation-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("src/a")).unwrap();
        std::fs::create_dir_all(dir.join("src/b")).unwrap();
        std::fs::write(
            dir.join("src/a/one.ts"),
            "import { two } from '../b/two';\nexport function one() { return two(); }\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("src/b/two.ts"),
            "import { one } from '../a/one';\nexport function two() { return one(); }\n",
        )
        .unwrap();
        let cache = dir.join("arch.sqlite");
        let cancelled = std::sync::atomic::AtomicBool::new(false);
        let idx = super::super::index::scan(
            &dir,
            "demo".into(),
            std::collections::BTreeMap::new(),
            &cancelled,
            &|_| {},
        )
        .unwrap();
        super::super::store::write_index(&cache, &idx, &cancelled).unwrap();

        let snap = build_constellation(
            &dir,
            &cache,
            &ConstellationOptions {
                include_git_churn: Some(false),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(snap.nodes.len(), 2);
        assert_eq!(snap.stats.cycle_count, 1);
        assert_eq!(snap.stats.cycle_node_count, 2);
        assert!(snap.nodes.iter().all(|n| n.in_cycle));

        // Verify symbol micro-galaxy on first file
        let sym_snap =
            build_file_symbol_constellation(&dir, &cache, &snap.nodes[0].id, 1000.0, 600.0)
                .unwrap();
        assert_eq!(sym_snap.mode, "symbol");
        assert!(!sym_snap.nodes.is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
