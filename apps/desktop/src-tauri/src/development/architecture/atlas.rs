//! A single read transaction for the project map. Keep file-level evidence;
//! the 72-child interactive slices deliberately omit cross-page edges.
use super::{open_index, root_and_cache, store, AppHandle, Connection};
use crate::development::{
    files::{read_bounded, resolve_source},
    path_text,
};
use regex::Regex;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::Path;

const GRAPH_LIMIT: u64 = 32 * 1024 * 1024;

#[derive(Serialize)]
struct AtlasFile {
    path: String,
    lines: usize,
    symbols: Vec<(String, usize)>,
    description: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    imports: Vec<(String, usize)>,
}

#[derive(Serialize)]
struct AtlasEdge {
    from: usize,
    to: usize,
    kind: String,
    inferred: bool,
    count: usize,
    line: usize,
    label: String,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectAtlas {
    indexed_at: Option<i64>,
    files: Vec<AtlasFile>,
    edges: Vec<AtlasEdge>,
    graphs: Vec<(String, String)>,
    warnings: Vec<String>,
}

fn read_graphs(root: &Path, result: &mut ProjectAtlas) {
    for file in ["knowledge-graph.json", "domain-graph.json"] {
        for dir in [".ua", ".understand-anything"] {
            let name = format!("{dir}/{file}");
            if !root.join(&name).exists() {
                continue;
            }
            match resolve_source(&path_text(root), &name)
                .and_then(|path| read_bounded(&path, GRAPH_LIMIT))
            {
                Ok(text) => result.graphs.push((name, text)),
                Err(message) => result.warnings.push(format!("{name} · {message}")),
            }
            break;
        }
    }
}

fn description(root: &Path, path: &str) -> Option<String> {
    let name = path.rsplit('/').next()?.to_ascii_lowercase();
    if !matches!(
        name.as_str(),
        "readme.md" | "package.json" | "cargo.toml" | "pyproject.toml"
    ) {
        return None;
    }
    let text = read_bounded(&resolve_source(&path_text(root), path).ok()?, 512 * 1024).ok()?;
    let value = if name == "package.json" {
        serde_json::from_str::<serde_json::Value>(&text)
            .ok()?
            .get("description")?
            .as_str()?
            .to_string()
    } else if name.ends_with(".toml") {
        text.lines()
            .find_map(|s| {
                s.trim()
                    .strip_prefix("description")?
                    .trim()
                    .strip_prefix('=')
            })?
            .trim()
            .trim_matches(['"', '\''])
            .to_string()
    } else {
        text.lines()
            .map(str::trim)
            .find(|s| {
                s.chars().count() > 12
                    && !s.starts_with(['#', '!', '[', '<', '>', '|', '-', '*', '~'])
                    && !s.contains("://")
            })?
            .to_string()
    };
    Some(value.chars().take(240).collect())
}

// Keep package roots only. Relative paths and URLs are not package names.
// An unresolved import never becomes a graph edge here.
fn import_root<'a>(path: &str, label: &'a str) -> Option<&'a str> {
    let root = if path.ends_with(".rs") {
        label.trim_start_matches("::").split("::").next()?
    } else if path.ends_with(".py") || path.ends_with(".pyi") {
        label.split('.').next()?
    } else if let Some(scoped) = label.strip_prefix('@') {
        let (scope, rest) = scoped.split_once('/')?;
        let package = rest.split('/').next()?;
        &label[..scope.len() + package.len() + 2]
    } else if label.starts_with("node:") {
        return Some(if label == "node:sqlite" { label } else { "node:" });
    } else {
        label.split('/').next()?
    };
    if root.is_empty()
        || root.len() > 80
        || matches!(root, "crate" | "super" | "self" | "std")
        || !root
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_@/".contains(&c))
    {
        return None;
    }
    Some(root)
}

fn read_index(root: &Path, db: &Connection, out: &mut ProjectAtlas) -> rusqlite::Result<()> {
    let mut ids = HashMap::new();
    let mut hashes = Vec::new();
    let mut statement = db.prepare(
        "SELECT path,json_extract(json,'$.lines'),json_extract(json,'$.sourceHash')
        FROM nodes WHERE kind='file' ORDER BY path",
    )?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let path: String = row.get(0)?;
        ids.insert(path.clone(), out.files.len());
        hashes.push(row.get::<_, Option<String>>(2)?.unwrap_or_default());
        out.files.push(AtlasFile {
            description: description(root, &path).unwrap_or_default(),
            path,
            lines: row.get(1)?,
            symbols: vec![],
            imports: vec![],
        });
    }

    let mut statement = db.prepare(
        "SELECT path,label,line FROM edges WHERE kind='import' AND target IS NULL
         AND length(label) BETWEEN 1 AND 512 AND substr(label,1,1) NOT IN ('.','/')",
    )?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let path: String = row.get(0)?;
        let Some(&idx) = ids.get(&path) else {
            continue;
        };
        let imports = &mut out.files[idx].imports;
        if imports.len() >= 64 {
            continue;
        }
        let label: String = row.get(1)?;
        let Some(package) = import_root(&path, &label) else {
            continue;
        };
        if !imports.iter().any(|(p, _)| p == package) {
            imports.push((package.to_owned(), row.get(2)?));
        }
    }

    let mut rust_symbols: HashMap<String, Vec<(usize, usize)>> = HashMap::new();
    let mut statement = db.prepare(
        "SELECT path,name,json_extract(json,'$.line') AS n FROM nodes
        WHERE kind='symbol' ORDER BY path,n,name",
    )?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let path: String = row.get(0)?;
        let Some(&idx) = ids.get(&path) else {
            continue;
        };
        let name: String = row.get(1)?;
        let line = row.get::<_, Option<usize>>(2)?.unwrap_or(1);
        if path.ends_with(".rs") {
            rust_symbols
                .entry(name.clone())
                .or_default()
                .push((idx, line));
        }
        let symbols = &mut out.files[idx].symbols;
        if symbols.len() < 12 {
            symbols.push((name.chars().take(120).collect(), line));
        }
    }

    // SQLite's single min() selects the label from the first evidence row.
    let mut statement = db.prepare(
        "SELECT e.path,t.path,e.kind,e.quality,count(*),min(e.line),substr(e.label,1,160)
        FROM edges e JOIN nodes t ON e.target=t.id
        WHERE e.target IS NOT NULL AND e.path<>t.path AND e.quality<>'unresolved'
        GROUP BY e.path,t.path,e.kind,e.quality ORDER BY e.path,t.path,e.kind,e.quality",
    )?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let (Some(&from), Some(&to)) = (
            ids.get(&row.get::<_, String>(0)?),
            ids.get(&row.get::<_, String>(1)?),
        ) else {
            continue;
        };
        out.edges.push(AtlasEdge {
            from,
            to,
            kind: row.get(2)?,
            inferred: row.get::<_, String>(3)? == "inferred",
            count: row.get(4)?,
            line: row.get(5)?,
            label: row.get(6)?,
        });
    }
    if !rust_symbols.is_empty() {
        resolve_ipc(root, db, out, &ids, &hashes, &rust_symbols)?;
    }
    Ok(())
}

// A literal invoke and a uniquely named Rust command are a static candidate,
// never a runtime observation. Ignore files that changed after indexing.
fn resolve_ipc(
    root: &Path,
    db: &Connection,
    out: &mut ProjectAtlas,
    ids: &HashMap<String, usize>,
    hashes: &[String],
    rust: &HashMap<String, Vec<(usize, usize)>>,
) -> rusqlite::Result<()> {
    let invoke =
        Regex::new(r#"(?s)\binvoke\s*(?:<[^;()]{1,400}>)?\s*\(\s*['"]([a-zA-Z_]\w*)['"]"#).unwrap();
    let command = Regex::new(r"#\[\s*tauri::command\b").unwrap();
    let mut source = HashMap::new();
    let fetch = |idx: usize| -> Option<Vec<String>> {
        let path = resolve_source(&path_text(root), &out.files[idx].path).ok()?;
        let text = read_bounded(&path, 2 * 1024 * 1024).ok()?;
        if format!("{:x}", Sha256::digest(text.as_bytes())) != hashes[idx] {
            return None;
        }
        Some(text.lines().map(str::to_owned).collect())
    };
    let mut stmt = db.prepare(
        "SELECT DISTINCT path,line FROM edges
        WHERE target IS NULL AND label IN ('invoke','awaitinvoke') ORDER BY path,line",
    )?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let Some(&from) = ids.get(&row.get::<_, String>(0)?) else {
            continue;
        };
        let line = row.get::<_, usize>(1)?;
        let Some(lines) = source.entry(from).or_insert_with(|| fetch(from)).as_ref() else {
            continue;
        };
        let Some(first) = lines.get(line.saturating_sub(1)) else {
            continue;
        };
        if !first.contains("invoke") {
            continue;
        }
        let sample = lines
            .iter()
            .skip(line.saturating_sub(1))
            .take(5)
            .map(|s| s.chars().take(512).collect::<String>())
            .collect::<Vec<_>>()
            .join("\n");
        let Some(captures) = invoke.captures(&sample) else {
            continue;
        };
        let name = captures[1].to_owned();
        let Some(&[(to, start)]) = rust.get(&name).map(Vec::as_slice) else {
            continue;
        };
        let Some(target) = source.entry(to).or_insert_with(|| fetch(to)).as_ref() else {
            continue;
        };
        if !target
            .iter()
            .take(start)
            .rev()
            .take(5)
            .any(|line| command.is_match(line))
        {
            continue;
        }
        out.edges.push(AtlasEdge {
            from,
            to,
            kind: "ipc".into(),
            inferred: true,
            count: 1,
            line,
            label: name,
        });
    }
    Ok(())
}

pub(super) fn build(root: &Path, cache: &Path) -> Result<ProjectAtlas, String> {
    let mut result = ProjectAtlas::default();
    read_graphs(root, &mut result);
    if cache.is_file() {
        let db = open_index(cache)?;
        if let Some(meta) = store::read_meta(&db)? {
            result.indexed_at = Some(meta.indexed_at);
            read_index(root, &db, &mut result).map_err(|e| e.to_string())?;
        }
    }
    Ok(result)
}

#[tauri::command]
pub async fn development_graph_atlas(app: AppHandle, root: String) -> Result<ProjectAtlas, String> {
    let (root, cache) = root_and_cache(&app, &root)?;
    tauri::async_runtime::spawn_blocking(move || build(&root, &cache))
        .await
        .map_err(|e| e.to_string())?
}
