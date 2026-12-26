mod atlas;
mod constellation;
mod cpg;
mod index;
mod overlay;
mod resolve;
mod store;
mod syntax;

use crate::development::{data_dir, path_text};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, OnceLock,
};
use tauri::{ipc::Channel, AppHandle};
use uuid::Uuid;

pub use atlas::*;
pub use constellation::*;
pub use cpg::*;
pub use overlay::*;

const ROOT_ID: &str = "project";

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphMeta {
    engine: String,
    indexed_at: i64,
    file_count: usize,
    module_count: usize,
    symbol_count: usize,
    import_count: usize,
    call_count: usize,
    unresolved_count: usize,
    skipped_count: usize,
    syntax_errors: usize,
    reused_files: usize,
    truncated: bool,
    languages: BTreeMap<String, usize>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNode {
    id: String,
    parent_id: Option<String>,
    name: String,
    kind: String,
    path: String,
    language: Option<String>,
    qualified_name: Option<String>,
    symbol_kind: Option<String>,
    line: Option<usize>,
    end_line: Option<usize>,
    lines: usize,
    source_hash: Option<String>,
    children: usize,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    path: String,
    line: usize,
    label: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphEdge {
    source: String,
    target: Option<String>,
    kind: String,
    quality: String,
    evidence: Evidence,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphLink {
    source: String,
    target: String,
    kind: String,
    quality: String,
    count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphSlice {
    focus: GraphNode,
    breadcrumbs: Vec<GraphNode>,
    nodes: Vec<GraphNode>,
    links: Vec<GraphLink>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphRelation {
    source: GraphNode,
    target: Option<GraphNode>,
    kind: String,
    quality: String,
    evidence: Evidence,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphDetails {
    node: GraphNode,
    inbound: Vec<GraphRelation>,
    outbound: Vec<GraphRelation>,
    unresolved: Vec<GraphRelation>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    phase: String,
    files: usize,
}

type Jobs = HashMap<Uuid, (PathBuf, Arc<AtomicBool>)>;
static JOBS: OnceLock<Mutex<Jobs>> = OnceLock::new();

fn jobs() -> &'static Mutex<Jobs> {
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

struct Job {
    id: Uuid,
    cancelled: Arc<AtomicBool>,
}

impl Job {
    fn start(id: &str, root: &Path) -> Result<Self, String> {
        let id = Uuid::parse_str(id).map_err(|_| "索引任务 ID 无效。")?;
        let mut active = jobs().lock().map_err(|err| err.to_string())?;
        if active.contains_key(&id) || active.values().any(|(path, _)| path == root) {
            return Err("此项目已有正在运行的索引任务。".into());
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        active.insert(id, (root.to_owned(), cancelled.clone()));
        Ok(Self { id, cancelled })
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        if let Ok(mut active) = jobs().lock() {
            active.remove(&self.id);
        }
    }
}

fn root_and_cache(app: &AppHandle, root: &str) -> Result<(PathBuf, PathBuf), String> {
    let root = std::fs::canonicalize(root).map_err(|err| err.to_string())?;
    if !root.is_dir() {
        return Err("请选择本地项目目录。".into());
    }
    let cache = data_dir(app)?.join("architecture");
    std::fs::create_dir_all(&cache).map_err(|err| err.to_string())?;
    let key = format!("{:x}", Sha256::digest(path_text(&root).as_bytes()));
    Ok((root, cache.join(format!("{key}.sqlite"))))
}

fn open_index(path: &Path) -> Result<Connection, String> {
    if !path.is_file() {
        return Err("此项目还没有架构索引。".into());
    }
    let connection = store::open_reader(path)?;
    connection
        .execute_batch("BEGIN")
        .map_err(|err| err.to_string())?;
    Ok(connection)
}

pub(super) fn chain(nodes: &BTreeMap<String, GraphNode>, id: &str) -> Vec<String> {
    let mut chain = Vec::new();
    let mut current = Some(id);
    while let Some(id) = current {
        if chain.len() > 100 {
            break;
        }
        chain.push(id.to_owned());
        current = nodes.get(id).and_then(|node| node.parent_id.as_deref());
    }
    chain.reverse();
    chain
}

fn rollup<'a>(a: &'a [String], b: &'a [String]) -> Option<(&'a str, &'a str, &'a str)> {
    if a == b {
        return None;
    }
    let same = a
        .iter()
        .zip(b)
        .take_while(|(left, right)| left == right)
        .count();
    let scope = a.get(same.checked_sub(1)?)?;
    Some((
        scope,
        a.get(same).unwrap_or(scope),
        b.get(same).unwrap_or(scope),
    ))
}

#[tauri::command]
pub async fn development_graph_status(
    app: AppHandle,
    root: String,
) -> Result<Option<GraphMeta>, String> {
    let (_, cache) = root_and_cache(&app, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        if !cache.is_file() {
            return Ok(None);
        }
        store::read_meta(&store::open_reader(&cache)?)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn development_graph_index(
    app: AppHandle,
    root: String,
    job_id: String,
    on_progress: Channel<Progress>,
) -> Result<GraphMeta, String> {
    let (root, cache) = root_and_cache(&app, &root)?;
    let job = Job::start(&job_id, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let title = root
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("本地项目")
            .to_owned();
        let previous = if cache.is_file() {
            store::read_sources(&store::open_reader(&cache)?)?
        } else {
            BTreeMap::new()
        };
        let progress = |progress| {
            let _ = on_progress.send(progress);
        };
        progress(Progress {
            phase: "scan".into(),
            files: 0,
        });
        let index = index::scan(&root, title, previous, &job.cancelled, &progress)?;
        progress(Progress {
            phase: "save".into(),
            files: index.meta.file_count,
        });
        store::write_index(&cache, &index, &job.cancelled)?;
        Ok(index.meta)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub fn development_graph_cancel(job_id: String) -> Result<(), String> {
    let id = Uuid::parse_str(&job_id).map_err(|_| "索引任务 ID 无效。")?;
    if let Some((_, cancelled)) = jobs().lock().map_err(|err| err.to_string())?.get(&id) {
        cancelled.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[tauri::command]
pub async fn development_graph_slice(
    app: AppHandle,
    root: String,
    focus: String,
    offset: usize,
) -> Result<GraphSlice, String> {
    let (_, cache) = root_and_cache(&app, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        store::read_slice(&open_index(&cache)?, &focus, offset)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn development_graph_search(
    app: AppHandle,
    root: String,
    query: String,
) -> Result<Vec<GraphNode>, String> {
    let (_, cache) = root_and_cache(&app, &root)?;
    tauri::async_runtime::spawn_blocking(move || store::search(&open_index(&cache)?, &query))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn development_graph_details(
    app: AppHandle,
    root: String,
    id: String,
) -> Result<GraphDetails, String> {
    let (_, cache) = root_and_cache(&app, &root)?;
    tauri::async_runtime::spawn_blocking(move || store::details(&open_index(&cache)?, &id))
        .await
        .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn development_graph_link(
    app: AppHandle,
    root: String,
    source: String,
    target: String,
    kind: String,
    quality: String,
) -> Result<Vec<GraphRelation>, String> {
    let (_, cache) = root_and_cache(&app, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        store::link_evidence(&open_index(&cache)?, &source, &target, &kind, &quality)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[cfg(test)]
mod tests;
