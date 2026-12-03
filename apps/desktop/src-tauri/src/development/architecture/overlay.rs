use super::{open_index, rollup, root_and_cache, store, GraphNode};
use crate::development::path_text;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use tauri::AppHandle;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayRequest {
    source_root: Option<String>,
    source_path: Option<String>,
    source_hash: Option<String>,
    points: Vec<Observation>,
    calls: Vec<ObservedCall>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Observation {
    path: String,
    name: String,
    line: Option<usize>,
    count: usize,
    #[serde(default)]
    duration_ms: f64,
    #[serde(default)]
    timed: usize,
    #[serde(default)]
    errors: usize,
}

#[derive(Deserialize)]
struct ObservedCall {
    source: usize,
    target: usize,
    count: usize,
    #[serde(default)]
    inferred: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ObservedLink {
    scope: String,
    source: String,
    target: String,
    count: usize,
    inferred: usize,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeMetrics {
    duration_ms: f64,
    timed: usize,
    errors: usize,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphOverlay {
    counts: BTreeMap<String, usize>,
    metrics: BTreeMap<String, RuntimeMetrics>,
    links: Vec<ObservedLink>,
    matched_symbols: usize,
    matched_files: usize,
    unmatched: usize,
    stale_source: Option<String>,
}

fn normalize(path: &str) -> String {
    let path = path.replace('\\', "/");
    if let Some(unc) = path.strip_prefix("//?/UNC/") {
        return format!("//{unc}");
    }
    path.strip_prefix("//?/").unwrap_or(&path).to_owned()
}

fn absolute(path: &str) -> bool {
    path.starts_with('/') || path.as_bytes().get(1) == Some(&b':')
}

fn within(root: &str, path: &str) -> Option<String> {
    let root = root.trim_end_matches('/');
    if root.is_empty() && path.starts_with('/') {
        return Some(path.trim_start_matches('/').to_owned());
    }
    let prefix = path.get(..root.len())?;
    if prefix != root && (!cfg!(windows) || !prefix.eq_ignore_ascii_case(root)) {
        return None;
    }
    if path.len() == root.len() {
        return Some(String::new());
    }
    path.get(root.len()..)?.strip_prefix('/').map(str::to_owned)
}

fn relative(root: &str, source_root: Option<&str>, path: &str) -> Option<String> {
    let path = normalize(path);
    let candidate = if absolute(&path) {
        within(root, &path)?
    } else if let Some(source_root) = source_root {
        let prefix = within(root, source_root)?;
        if prefix.is_empty() {
            path
        } else {
            format!("{prefix}/{path}")
        }
    } else {
        path
    };
    let mut cleaned = Vec::new();
    for part in candidate.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                cleaned.pop()?;
            }
            value if !value.contains(':') && !value.starts_with('<') => cleaned.push(value),
            _ => return None,
        }
    }
    (!cleaned.is_empty()).then(|| cleaned.join("/"))
}

fn choose_symbol<'a>(nodes: &'a [GraphNode], point: &Observation) -> Option<&'a GraphNode> {
    let short = point.name.rsplit(['.', ':']).next().unwrap_or(&point.name);
    let matches = |node: &&GraphNode| {
        node.kind == "symbol"
            && (node.name == short
                || node
                    .qualified_name
                    .as_deref()
                    .is_some_and(|qualified| point.name.ends_with(qualified)))
    };
    let mut candidates = nodes.iter().filter(matches).filter(|node| {
        point.line.is_none_or(|line| {
            node.line.is_some_and(|start| start <= line)
                && node.end_line.is_some_and(|end| line <= end)
        })
    });
    let result = candidates.next()?;
    candidates.next().is_none().then_some(result)
}

pub(super) fn match_runtime(
    connection: &Connection,
    root: &str,
    request: OverlayRequest,
) -> Result<GraphOverlay, String> {
    if request.points.len() > 30_000 || request.calls.len() > 40_000 {
        return Err("运行记录的定位条目过多。".into());
    }
    let source_root = request.source_root.as_deref().map(normalize);
    let source_root = source_root.as_deref();
    let mut result = GraphOverlay::default();
    if let Some((path, hash)) = request
        .source_path
        .as_deref()
        .zip(request.source_hash.as_deref())
    {
        if let Some(path) = relative(root, source_root, path) {
            let nodes = store::nodes_for_path(connection, &path)?;
            if nodes
                .iter()
                .find(|node| node.kind == "file")
                .and_then(|node| node.source_hash.as_deref())
                .is_some_and(|current| current != hash)
            {
                result.stale_source = Some(path);
            }
        }
    }
    let mut points = Vec::with_capacity(request.points.len());
    let mut files: HashMap<String, Vec<GraphNode>> = HashMap::new();
    let mut chains = HashMap::new();
    for point in request.points {
        let count = point.count.min(120_000);
        let path = relative(root, source_root, &point.path);
        let resolved = if let Some(path) =
            path.filter(|path| result.stale_source.as_deref() != Some(path))
        {
            let nodes = match files.entry(path) {
                std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
                std::collections::hash_map::Entry::Vacant(entry) => {
                    let nodes = store::nodes_for_path(connection, entry.key())?;
                    entry.insert(nodes)
                }
            };
            choose_symbol(nodes, &point).or_else(|| nodes.iter().find(|node| node.kind == "file"))
        } else {
            None
        };
        if let Some(node) = resolved {
            if node.kind == "symbol" {
                result.matched_symbols += count;
            } else {
                result.matched_files += count;
            }
            let ancestors = match chains.entry(node.id.clone()) {
                std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
                std::collections::hash_map::Entry::Vacant(entry) => entry.insert(
                    store::ancestors(connection, node)?
                        .into_iter()
                        .map(|node| node.id)
                        .collect::<Vec<_>>(),
                ),
            };
            for id in ancestors {
                *result.counts.entry(id.clone()).or_default() += count;
                let metrics = result.metrics.entry(id.clone()).or_default();
                metrics.duration_ms += point.duration_ms.clamp(0.0, 1e15);
                metrics.timed += point.timed.min(count);
                metrics.errors += point.errors.min(count);
            }
            points.push(Some(node.id.clone()));
        } else {
            result.unmatched += count;
            points.push(None);
        }
    }
    let mut edges: BTreeMap<_, (usize, usize)> = BTreeMap::new();
    for call in request.calls {
        let Some(source) = points.get(call.source).and_then(Option::as_ref) else {
            continue;
        };
        let Some(target) = points.get(call.target).and_then(Option::as_ref) else {
            continue;
        };
        let Some((scope, from, to)) = rollup(&chains[source], &chains[target]) else {
            continue;
        };
        let count = call.count.min(120_000);
        let inferred = call.inferred.min(count);
        let edge = edges
            .entry((scope.to_owned(), from.to_owned(), to.to_owned()))
            .or_default();
        edge.0 += count;
        edge.1 += inferred;
        for centre in [source, target] {
            if centre != scope || source != from || target != to {
                let edge = edges
                    .entry((centre.clone(), source.clone(), target.clone()))
                    .or_default();
                edge.0 += count;
                edge.1 += inferred;
            }
        }
    }
    result.links = edges
        .into_iter()
        .map(|((scope, source, target), (count, inferred))| ObservedLink {
            scope,
            source,
            target,
            count,
            inferred,
        })
        .collect();
    Ok(result)
}

#[tauri::command]
pub async fn development_graph_overlay(
    app: AppHandle,
    root: String,
    request: OverlayRequest,
) -> Result<GraphOverlay, String> {
    let (root, cache) = root_and_cache(&app, &root)?;
    tauri::async_runtime::spawn_blocking(move || {
        match_runtime(&open_index(&cache)?, &normalize(&path_text(&root)), request)
    })
    .await
    .map_err(|err| err.to_string())?
}
