use super::*;
use std::fs;

struct Workspace(PathBuf);

impl Workspace {
    fn temporary() -> Self {
        let path = std::env::temp_dir().join(format!("seamind-架构-{}", Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn file(&self, path: &str, text: &str) {
        let path = self.0.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }
}

impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn fixture() -> Workspace {
    let workspace = Workspace::temporary();
    workspace.file("project/.gitignore", "ignored/\n");
    workspace.file("project/ignored/leak.py", "def should_be_ignored(): pass\n");
    workspace.file("project/apps/web/package.json", r#"{"name":"@demo/web"}"#);
    workspace.file(
        "project/apps/web/tsconfig.json",
        r#"{"compilerOptions":{"baseUrl":".","paths":{"@local/*":["src/*"],},},}"#,
    );
    workspace.file("project/apps/web/src/start.ts", "import { run as execute } from '@local/worker.js';\nimport { util } from '@demo/shared';\nexport const main = () => { execute(); util(); unknown(); };\n");
    workspace.file(
        "project/apps/web/src/worker.ts",
        "export { solve as run } from './solve';\n",
    );
    workspace.file(
        "project/apps/web/src/solve.ts",
        "export function solve() { return 2; }\n",
    );
    workspace.file(
        "project/packages/shared/package.json",
        r#"{"name":"@demo/shared","exports":"./src/index.ts"}"#,
    );
    workspace.file(
        "project/packages/shared/src/index.ts",
        "export function util() { return 3; }\n",
    );
    workspace.file(
        "project/pipeline/pyproject.toml",
        "[project]\nname = 'pipeline'\n",
    );
    workspace.file("project/pipeline/pkg/__init__.py", "");
    workspace.file(
        "project/pipeline/pkg/main.py",
        "from .worker import run as calculate\ndef main():\n    return calculate()\n",
    );
    workspace.file(
        "project/pipeline/pkg/worker.py",
        "def run():\n    return 2\n",
    );
    workspace.file(
        "project/crates/core/Cargo.toml",
        "[package]\nname = 'core'\n",
    );
    workspace.file("project/crates/core/src/lib.rs", "#[path = \"parts/work.rs\"]\nmod worker;\nuse crate::worker::{calc as run};\npub fn main() { run(); }\n");
    workspace.file(
        "project/crates/core/src/parts/work.rs",
        "pub fn calc() {}\n",
    );
    workspace
}

#[test]
fn resolves_modules_symbols_and_evidence_in_a_non_git_directory() {
    let workspace = fixture();
    let root = workspace.0.join("project");
    let cancel = AtomicBool::new(false);
    let index = index::scan(&root, "临时项目".into(), BTreeMap::new(), &cancel, &|_| {}).unwrap();
    assert!(!index
        .nodes
        .values()
        .any(|node| node.path.contains("ignored")));
    assert!(index.nodes.contains_key("module:apps/web"));
    for (caller, expected) in [
        ("execute", "symbol:apps/web/src/solve.ts::solve#1"),
        ("util", "symbol:packages/shared/src/index.ts::util#1"),
        ("calculate", "symbol:pipeline/pkg/worker.py::run#1"),
        ("run", "symbol:crates/core/src/parts/work.rs::calc#1"),
    ] {
        assert!(
            index.edges.iter().any(|edge| edge.kind == "call"
                && edge.evidence.label == caller
                && edge.target.as_deref() == Some(expected)),
            "{caller} target missing: {:?}",
            index
                .edges
                .iter()
                .filter(|edge| edge.evidence.label == caller)
                .map(|edge| &edge.target)
                .collect::<Vec<_>>()
        );
    }
    assert!(index
        .edges
        .iter()
        .any(|edge| edge.evidence.label == "unknown" && edge.target.is_none()));
    let cache = workspace.0.join("test.sqlite");
    store::write_index(&cache, &index, &cancel).unwrap();
    let db = store::open_reader(&cache).unwrap();
    let root_slice = store::read_slice(&db, ROOT_ID, 0).unwrap();
    let cross_package = root_slice
        .links
        .iter()
        .find(|edge| {
            edge.source == "module:apps/web"
                && edge.target == "module:packages/shared"
                && edge.kind == "call"
        })
        .unwrap();
    let rows = store::link_evidence(
        &db,
        &cross_package.source,
        &cross_package.target,
        &cross_package.kind,
        &cross_package.quality,
    )
    .unwrap();
    assert_eq!(rows[0].evidence.path, "apps/web/src/start.ts");
    assert_eq!(rows[0].evidence.line, 3);
    let callee = "symbol:packages/shared/src/index.ts::util#1";
    let neighborhood = store::read_slice(&db, callee, 0).unwrap();
    assert!(neighborhood.nodes.iter().any(|node| node.name == "main"));
    assert!(neighborhood.links.iter().any(|edge| edge.target == callee));
    assert!(store::search(&db, "calculate").unwrap().is_empty());
    assert_eq!(store::search(&db, "solve").unwrap()[0].name, "solve");
    let previous = store::read_sources(&db).unwrap();
    let repeat = index::scan(&root, "临时项目".into(), previous, &cancel, &|_| {}).unwrap();
    assert_eq!(
        repeat.meta.reused_files,
        index.meta.languages.values().sum::<usize>()
    );
    cancel.store(true, Ordering::Relaxed);
    assert!(store::write_index(&cache, &repeat, &cancel).is_err());
    assert!(store::read_meta(&db).unwrap().is_some());
    assert!(store::get_node(&db, "module:apps/web").is_ok());
}

#[test]
fn maps_runtime_calls_to_nodes_and_rejects_a_stale_entry_source() {
    let workspace = fixture();
    let root = workspace.0.join("project");
    let cancel = AtomicBool::new(false);
    let index = index::scan(&root, "临时项目".into(), BTreeMap::new(), &cancel, &|_| {}).unwrap();
    let cache = workspace.0.join("test.sqlite");
    store::write_index(&cache, &index, &cancel).unwrap();
    let root = path_text(&root).replace('\\', "/");
    let input = serde_json::json!({
        "sourceRoot": root,
        "sourcePath": "apps/web/src/start.ts",
        "sourceHash": index.files["apps/web/src/start.ts"].hash,
        "points": [
            {"path":"apps/web/src/start.ts", "name":"main", "line":3, "count":2},
            {"path":"packages/shared/src/index.ts", "name":"util", "line":1, "count":2}
        ],
        "calls": [{"source":0,"target":1,"count":2}]
    });
    let db = store::open_reader(&cache).unwrap();
    let result = serde_json::to_value(
        overlay::match_runtime(&db, &root, serde_json::from_value(input.clone()).unwrap()).unwrap(),
    )
    .unwrap();
    assert_eq!(result["matchedSymbols"], 4);
    assert_eq!(result["links"][0]["scope"], "project");
    let mut revised = input;
    revised["sourceHash"] = "old-hash".into();
    let result = serde_json::to_value(
        overlay::match_runtime(&db, &root, serde_json::from_value(revised).unwrap()).unwrap(),
    )
    .unwrap();
    assert_eq!(result["unmatched"], 2);
    assert_eq!(result["links"].as_array().unwrap().len(), 0);
}

#[test]
#[ignore = "set SEAMIND_ARCHITECTURE_SAMPLE to a local project"]
fn scans_a_real_project_and_reads_its_stored_graph() {
    let root = PathBuf::from(std::env::var("SEAMIND_ARCHITECTURE_SAMPLE").unwrap());
    let workspace = Workspace::temporary();
    let cache = workspace.0.join("verification.sqlite");
    let cancel = AtomicBool::new(false);
    let started = std::time::Instant::now();
    let index = index::scan(&root, "本地样本".into(), BTreeMap::new(), &cancel, &|_| {}).unwrap();
    assert!(index.meta.file_count > 10);
    assert!(index.meta.symbol_count > 10);
    assert!(index.meta.import_count > 1);
    assert!(index.meta.call_count > 1);
    store::write_index(&cache, &index, &cancel).unwrap();
    let db = store::open_reader(&cache).unwrap();
    let slice = store::read_slice(&db, ROOT_ID, 0).unwrap();
    assert!(slice.nodes.len() > 2);
    let atlas = atlas::build(&root, &cache).unwrap();
    if let Some(output) = std::env::var_os("SEAMIND_VERIFY_ATLAS_OUTPUT") {
        let file = fs::File::create_new(output).unwrap();
        serde_json::to_writer(file, &atlas).unwrap();
    }
    println!(
        "indexed in {:?}: {}. Cache {} bytes, root links {}",
        started.elapsed(),
        serde_json::to_string(&index.meta).unwrap(),
        fs::metadata(&cache).unwrap().len(),
        slice.links.len()
    );
}

#[test]
fn atlas_connects_files_across_pages_and_attaches_existing_semantic_graphs() {
    let workspace = fixture();
    let root = workspace.0.join("project");
    for i in 0..80 {
        workspace.file(&format!("project/a{i}/index.ts"), "export const one = 1;");
    }
    workspace.file(
        "project/.understand-anything/knowledge-graph.json",
        "legacy",
    );
    workspace.file("project/.ua/knowledge-graph.json", "current");
    workspace.file("project/.ua/domain-graph.json", "domains");
    workspace.file(
        "project/apps/web/src/ipc.ts",
        "export function load(){ return invoke('list_notes'); }",
    );
    workspace.file(
        "project/native/lib.rs",
        "#[tauri::command]\npub fn list_notes() {}",
    );
    let cache = workspace.0.join("atlas.sqlite");
    let cancel = AtomicBool::new(false);
    let index = index::scan(&root, "Demo".into(), BTreeMap::new(), &cancel, &|_| {}).unwrap();
    store::write_index(&cache, &index, &cancel).unwrap();
    let data = serde_json::to_value(atlas::build(&root, &cache).unwrap()).unwrap();
    let files = data["files"].as_array().unwrap();
    assert_eq!(files.len(), index.meta.file_count);
    assert!(files.len() > 80);
    assert!(files
        .iter()
        .all(|f| !f["path"].as_str().unwrap().contains("graph.json")));
    assert_eq!(data["graphs"][0][1], "current");
    assert_eq!(data["graphs"][1][1], "domains");
    let edges = data["edges"].as_array().unwrap();
    assert!(edges.iter().any(|edge| edge["kind"] == "call"
        && edge["line"] == 3
        && files[edge["from"].as_u64().unwrap() as usize]["path"] == "apps/web/src/start.ts"));
    assert!(edges.iter().any(|edge| edge["kind"] == "ipc"
        && edge["label"] == "list_notes"
        && edge["inferred"] == true));
    workspace.file("project/apps/web/src/ipc.ts", "export const nothing = 1;");
    let changed = serde_json::to_value(atlas::build(&root, &cache).unwrap()).unwrap();
    assert!(changed["edges"]
        .as_array()
        .unwrap()
        .iter()
        .all(|e| e["kind"] != "ipc"));
}

#[test]
fn atlas_reads_legacy_graph_before_indexing() {
    let workspace = Workspace::temporary();
    workspace.file(".understand-anything/knowledge-graph.json", "{}");
    let data = serde_json::to_value(
        atlas::build(&workspace.0, &workspace.0.join("missing.sqlite")).unwrap(),
    )
    .unwrap();
    assert!(data["indexedAt"].is_null());
    assert_eq!(
        data["graphs"][0][0],
        ".understand-anything/knowledge-graph.json"
    );
}
