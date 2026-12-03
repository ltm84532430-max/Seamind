use super::index::{ensure_running, CachedFiles, Index};
use super::{
    chain, rollup, Evidence, GraphDetails, GraphLink, GraphMeta, GraphNode, GraphRelation,
    GraphSlice,
};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{de::DeserializeOwned, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

const SCHEMA: i32 = 1;
const SLICE_SIZE: usize = 72;
const RELATION_LIMIT: usize = 60;

fn db_error(error: rusqlite::Error) -> String {
    error.to_string()
}

fn encode<T: Serialize>(data: &T) -> Result<String, String> {
    serde_json::to_string(data).map_err(|err| err.to_string())
}

fn decode<T: DeserializeOwned>(data: &str) -> Result<T, String> {
    serde_json::from_str(data).map_err(|err| err.to_string())
}

pub(super) fn open_reader(path: &Path) -> Result<Connection, String> {
    let connection =
        Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(db_error)?;
    connection
        .busy_timeout(Duration::from_secs(4))
        .map_err(db_error)?;
    Ok(connection)
}

fn schema(connection: &Connection) -> Result<i32, String> {
    connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(db_error)
}

pub(super) fn read_meta(connection: &Connection) -> Result<Option<GraphMeta>, String> {
    if schema(connection)? != SCHEMA {
        return Ok(None);
    }
    let data: Option<String> = connection
        .query_row(
            "SELECT value FROM metadata WHERE key='summary'",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)?;
    data.as_deref().map(decode).transpose()
}

pub(super) fn read_sources(connection: &Connection) -> Result<CachedFiles, String> {
    if schema(connection)? != SCHEMA {
        return Ok(BTreeMap::new());
    }
    let mut statement = connection
        .prepare("SELECT path, hash, json FROM parse_cache")
        .map_err(db_error)?;
    let rows = statement
        .query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get::<_, String>(2)?))
        })
        .map_err(db_error)?;
    let mut result = BTreeMap::new();
    for row in rows {
        let (path, hash, data) = row.map_err(db_error)?;
        result.insert(path, (hash, decode(&data)?));
    }
    Ok(result)
}

pub(super) fn write_index(
    path: &Path,
    index: &Index,
    cancelled: &AtomicBool,
) -> Result<(), String> {
    let mut connection = Connection::open(path).map_err(db_error)?;
    connection
        .busy_timeout(Duration::from_secs(4))
        .map_err(db_error)?;
    connection
        .execute_batch("PRAGMA journal_mode=WAL;")
        .map_err(db_error)?;
    let previous_schema = schema(&connection)?;
    let transaction = connection.transaction().map_err(db_error)?;
    if previous_schema != SCHEMA {
        transaction.execute_batch("DROP TABLE IF EXISTS metadata; DROP TABLE IF EXISTS nodes; DROP TABLE IF EXISTS edges; DROP TABLE IF EXISTS rollups; DROP TABLE IF EXISTS parse_cache;").map_err(db_error)?;
    }
    transaction.execute_batch(
        "CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS nodes(id TEXT PRIMARY KEY, parent TEXT, name TEXT NOT NULL, path TEXT NOT NULL, kind TEXT NOT NULL, search TEXT NOT NULL, json TEXT NOT NULL);
         CREATE INDEX IF NOT EXISTS graph_node_parent ON nodes(parent,kind,name,id);
         CREATE INDEX IF NOT EXISTS graph_node_path ON nodes(path COLLATE NOCASE);
         CREATE TABLE IF NOT EXISTS parse_cache(path TEXT PRIMARY KEY, hash TEXT NOT NULL, json TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS edges(source TEXT NOT NULL, target TEXT, kind TEXT NOT NULL, quality TEXT NOT NULL, path TEXT NOT NULL, line INTEGER NOT NULL, label TEXT NOT NULL);
         CREATE INDEX IF NOT EXISTS graph_edge_source ON edges(source,target);
         CREATE INDEX IF NOT EXISTS graph_edge_target ON edges(target,source);
         CREATE TABLE IF NOT EXISTS rollups(scope_id TEXT NOT NULL, source TEXT NOT NULL, target TEXT NOT NULL, kind TEXT NOT NULL, quality TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(scope_id,source,target,kind,quality));
         DELETE FROM metadata; DELETE FROM nodes; DELETE FROM edges; DELETE FROM rollups; DELETE FROM parse_cache;"
    ).map_err(db_error)?;
    transaction
        .pragma_update(None, "user_version", SCHEMA)
        .map_err(db_error)?;
    transaction
        .execute(
            "INSERT INTO metadata VALUES('summary',?1)",
            [encode(&index.meta)?],
        )
        .map_err(db_error)?;
    {
        let mut nodes = transaction
            .prepare("INSERT INTO nodes VALUES(?1,?2,?3,?4,?5,?6,?7)")
            .map_err(db_error)?;
        for node in index.nodes.values() {
            ensure_running(cancelled)?;
            let searchable = format!(
                "{} {} {}",
                node.name,
                node.qualified_name.as_deref().unwrap_or(""),
                node.path
            )
            .to_lowercase();
            nodes
                .execute(params![
                    node.id,
                    node.parent_id,
                    node.name,
                    node.path,
                    node.kind,
                    searchable,
                    encode(node)?
                ])
                .map_err(db_error)?;
        }
        let mut cache = transaction
            .prepare("INSERT INTO parse_cache VALUES(?1,?2,?3)")
            .map_err(db_error)?;
        for (path, file) in &index.files {
            ensure_running(cancelled)?;
            if let Some(parsed) = file.parsed.as_ref() {
                cache
                    .execute(params![path, file.hash, encode(parsed)?])
                    .map_err(db_error)?;
            }
        }
        let mut ancestry = HashMap::new();
        let mut rollups: BTreeMap<(_, _, _, _, _), usize> = BTreeMap::new();
        let mut edges = transaction
            .prepare("INSERT INTO edges VALUES(?1,?2,?3,?4,?5,?6,?7)")
            .map_err(db_error)?;
        for edge in &index.edges {
            ensure_running(cancelled)?;
            edges
                .execute(params![
                    edge.source,
                    edge.target,
                    edge.kind,
                    edge.quality,
                    edge.evidence.path,
                    edge.evidence.line,
                    edge.evidence.label
                ])
                .map_err(db_error)?;
            let Some(target) = &edge.target else {
                continue;
            };
            ancestry
                .entry(edge.source.as_str())
                .or_insert_with(|| chain(&index.nodes, &edge.source));
            ancestry
                .entry(target.as_str())
                .or_insert_with(|| chain(&index.nodes, target));
            if let Some((scope, source, target)) =
                rollup(&ancestry[edge.source.as_str()], &ancestry[target.as_str()])
            {
                *rollups
                    .entry((
                        scope.to_owned(),
                        source.to_owned(),
                        target.to_owned(),
                        edge.kind.as_str(),
                        edge.quality.as_str(),
                    ))
                    .or_default() += 1;
            }
        }
        let mut aggregated = transaction
            .prepare("INSERT INTO rollups VALUES(?1,?2,?3,?4,?5,?6)")
            .map_err(db_error)?;
        for ((scope, source, target, kind, quality), count) in rollups {
            ensure_running(cancelled)?;
            aggregated
                .execute(params![scope, source, target, kind, quality, count])
                .map_err(db_error)?;
        }
    }
    ensure_running(cancelled)?;
    transaction.commit().map_err(db_error)
}

pub(super) fn get_node(connection: &Connection, id: &str) -> Result<GraphNode, String> {
    let data: String = connection
        .query_row("SELECT json FROM nodes WHERE id=?1", [id], |row| row.get(0))
        .optional()
        .map_err(db_error)?
        .ok_or("索引中没有该节点，请重新选择或更新索引。")?;
    decode(&data)
}

pub(super) fn nodes_for_path(
    connection: &Connection,
    path: &str,
) -> Result<Vec<GraphNode>, String> {
    let sql = if cfg!(windows) {
        "SELECT json FROM nodes WHERE path=?1 COLLATE NOCASE AND kind IN ('file','symbol')"
    } else {
        "SELECT json FROM nodes WHERE path=?1 AND kind IN ('file','symbol')"
    };
    let mut statement = connection.prepare_cached(sql).map_err(db_error)?;
    let rows = statement
        .query_map([path], |row| row.get::<_, String>(0))
        .map_err(db_error)?;
    rows.map(|row| decode(&row.map_err(db_error)?)).collect()
}

pub(super) fn ancestors(
    connection: &Connection,
    node: &GraphNode,
) -> Result<Vec<GraphNode>, String> {
    let mut result = vec![node.clone()];
    while let Some(parent) = result.last().and_then(|node| node.parent_id.as_deref()) {
        if result.len() > 100 {
            return Err("索引的包含关系异常。".into());
        }
        result.push(get_node(connection, parent)?);
    }
    result.reverse();
    Ok(result)
}

pub(super) fn read_slice(
    connection: &Connection,
    id: &str,
    offset: usize,
) -> Result<GraphSlice, String> {
    let focus = get_node(connection, id)?;
    let breadcrumbs = ancestors(connection, &focus)?;
    let mut statement = connection.prepare("SELECT json FROM nodes WHERE parent=?1 ORDER BY CASE kind WHEN 'module' THEN 0 WHEN 'file' THEN 1 ELSE 2 END, name COLLATE NOCASE, id LIMIT ?2 OFFSET ?3").map_err(db_error)?;
    let mut nodes = statement
        .query_map(params![id, SLICE_SIZE, offset.min(focus.children)], |row| {
            row.get::<_, String>(0)
        })
        .map_err(db_error)?
        .map(|data| decode(&data.map_err(db_error)?))
        .collect::<Result<Vec<GraphNode>, _>>()?;
    if focus.kind == "symbol" {
        let links = add_symbol_neighbours(connection, id, &mut nodes)?;
        return Ok(GraphSlice {
            focus,
            breadcrumbs,
            nodes,
            links,
        });
    }
    let visible: BTreeSet<_> = nodes
        .iter()
        .map(|node| node.id.as_str())
        .chain([id])
        .collect();
    let mut statement = connection.prepare("SELECT source,target,kind,quality,count FROM rollups WHERE scope_id=?1 ORDER BY count DESC,source,target,kind,quality").map_err(db_error)?;
    let rows = statement
        .query_map([id], |row| {
            Ok(GraphLink {
                source: row.get(0)?,
                target: row.get(1)?,
                kind: row.get(2)?,
                quality: row.get(3)?,
                count: row.get(4)?,
            })
        })
        .map_err(db_error)?;
    let mut links = Vec::new();
    for row in rows {
        let link = row.map_err(db_error)?;
        if visible.contains(link.source.as_str()) && visible.contains(link.target.as_str()) {
            links.push(link);
        }
    }
    Ok(GraphSlice {
        focus,
        breadcrumbs,
        nodes,
        links,
    })
}

pub(super) fn search(connection: &Connection, query: &str) -> Result<Vec<GraphNode>, String> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let mut statement = connection.prepare("SELECT json FROM nodes WHERE instr(search,?1)>0 ORDER BY CASE WHEN lower(name)=?1 THEN 0 WHEN lower(path)=?1 THEN 1 WHEN instr(lower(name),?1)=1 THEN 2 ELSE 3 END, length(path),name LIMIT 60").map_err(db_error)?;
    let rows = statement
        .query_map([query], |row| row.get::<_, String>(0))
        .map_err(db_error)?;
    rows.map(|row| decode(&row.map_err(db_error)?)).collect()
}

fn add_symbol_neighbours(
    connection: &Connection,
    id: &str,
    nodes: &mut Vec<GraphNode>,
) -> Result<Vec<GraphLink>, String> {
    let mut statement = connection
        .prepare(
            "SELECT source,target,kind,quality,COUNT(*) AS weight FROM edges
         WHERE target IS NOT NULL AND source<>target AND (source=?1 OR target=?1)
         GROUP BY source,target,kind,quality ORDER BY weight DESC,source,target LIMIT 432",
        )
        .map_err(db_error)?;
    let rows = statement
        .query_map([id], |row| {
            Ok(GraphLink {
                source: row.get(0)?,
                target: row.get(1)?,
                kind: row.get(2)?,
                quality: row.get(3)?,
                count: row.get(4)?,
            })
        })
        .map_err(db_error)?;
    let mut visible: BTreeSet<String> = nodes.iter().map(|node| node.id.clone()).collect();
    let mut links = Vec::new();
    for row in rows {
        let link = row.map_err(db_error)?;
        let other = if link.source == id {
            &link.target
        } else {
            &link.source
        };
        if !visible.contains(other) && nodes.len() < SLICE_SIZE {
            nodes.push(get_node(connection, other)?);
            visible.insert(other.clone());
        }
        if visible.contains(other) {
            links.push(link);
        }
    }
    Ok(links)
}

fn relation_rows(
    connection: &Connection,
    sql: &str,
    values: impl rusqlite::Params,
) -> Result<Vec<GraphRelation>, String> {
    let mut statement = connection.prepare(sql).map_err(db_error)?;
    let data = statement
        .query_map(values, |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                Evidence {
                    path: row.get(4)?,
                    line: row.get(5)?,
                    label: row.get(6)?,
                },
            ))
        })
        .map_err(db_error)?;
    data.map(|row| {
        let (source, target, kind, quality, evidence) = row.map_err(db_error)?;
        Ok(GraphRelation {
            source: decode(&source)?,
            target: target.as_deref().map(decode).transpose()?,
            kind,
            quality,
            evidence,
        })
    })
    .collect()
}

pub(super) fn details(connection: &Connection, id: &str) -> Result<GraphDetails, String> {
    let node = get_node(connection, id)?;
    let sql = |condition: &str| {
        format!(
        "WITH RECURSIVE scope(id) AS (SELECT ?1 UNION ALL SELECT nodes.id FROM nodes JOIN scope ON nodes.parent=scope.id)
         SELECT s.json,t.json,e.kind,e.quality,e.path,e.line,e.label FROM edges e JOIN nodes s ON s.id=e.source LEFT JOIN nodes t ON t.id=e.target
         WHERE {condition} ORDER BY e.path,e.line,e.kind LIMIT ?2"
    )
    };
    let outbound = relation_rows(connection, &sql("e.source IN (SELECT id FROM scope) AND e.target IS NOT NULL AND (?1=e.source OR e.target NOT IN (SELECT id FROM scope))"), params![id, RELATION_LIMIT])?;
    let inbound = relation_rows(connection, &sql("e.target IN (SELECT id FROM scope) AND (?1=e.target OR e.source NOT IN (SELECT id FROM scope))"), params![id, RELATION_LIMIT])?;
    let unresolved = relation_rows(
        connection,
        &sql("e.source IN (SELECT id FROM scope) AND e.target IS NULL"),
        params![id, RELATION_LIMIT],
    )?;
    Ok(GraphDetails {
        node,
        inbound,
        outbound,
        unresolved,
    })
}

pub(super) fn link_evidence(
    connection: &Connection,
    source: &str,
    target: &str,
    kind: &str,
    quality: &str,
) -> Result<Vec<GraphRelation>, String> {
    let a = ancestors(connection, &get_node(connection, source)?)?;
    let b = ancestors(connection, &get_node(connection, target)?)?;
    let left_contains_right = b.iter().any(|node| node.id == source);
    let right_contains_left = a.iter().any(|node| node.id == target);
    relation_rows(connection,
        "WITH RECURSIVE a(id) AS (SELECT ?1 UNION ALL SELECT nodes.id FROM nodes JOIN a ON nodes.parent=a.id WHERE NOT ?5),
         b(id) AS (SELECT ?2 UNION ALL SELECT nodes.id FROM nodes JOIN b ON nodes.parent=b.id WHERE NOT ?6)
         SELECT s.json,t.json,e.kind,e.quality,e.path,e.line,e.label FROM edges e JOIN nodes s ON s.id=e.source JOIN nodes t ON t.id=e.target
         WHERE e.source IN (SELECT id FROM a) AND e.target IN (SELECT id FROM b) AND e.kind=?3 AND e.quality=?4 ORDER BY e.path,e.line LIMIT ?7",
        params![source, target, kind, quality, left_contains_right, right_contains_left, RELATION_LIMIT])
}
