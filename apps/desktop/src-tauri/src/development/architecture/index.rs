use super::resolve::{parent, ImportTarget, ProjectConfig, Resolver, SourceFile};
use super::syntax::{parse_file, Import, ParsedFile, SourceLanguage};
use super::{Evidence, GraphEdge, GraphMeta, GraphNode, Progress, ROOT_ID};
use crate::development::files::{is_code, read_bounded};
use ignore::WalkBuilder;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

const MAX_FILE: u64 = 2 * 1024 * 1024;
const MAX_FILES: usize = 12_000;
const MAX_BYTES: usize = 192 * 1024 * 1024;
const MAX_EDGES: usize = 350_000;

pub(super) type CachedFiles = BTreeMap<String, (String, ParsedFile)>;

pub(super) struct Index {
    pub meta: GraphMeta,
    pub files: BTreeMap<String, SourceFile>,
    pub nodes: BTreeMap<String, GraphNode>,
    pub edges: Vec<GraphEdge>,
}

pub(super) fn ensure_running(cancelled: &AtomicBool) -> Result<(), String> {
    if cancelled.load(Ordering::Relaxed) {
        Err("索引已取消。".into())
    } else {
        Ok(())
    }
}

fn include_entry(entry: &ignore::DirEntry) -> bool {
    if entry.depth() == 0 {
        return true;
    }
    if entry.file_type().is_some_and(|kind| kind.is_symlink()) {
        return false;
    }
    let name = entry.file_name().to_string_lossy();
    !matches!(
        name.as_ref(),
        ".git"
            | ".seamind"
            | ".ua"
            | ".understand-anything"
            | ".venv"
            | "venv"
            | "node_modules"
            | "target"
            | "dist"
            | "__pycache__"
            | "coverage"
            | "site-packages"
    )
}

fn slash_path(path: &Path) -> Option<String> {
    path.to_str().map(|path| path.replace('\\', "/"))
}

fn module_node(path: &str, parent_id: &str, project: &ProjectConfig) -> GraphNode {
    let name = path.rsplit('/').next().unwrap_or(path);
    GraphNode {
        id: format!("module:{path}"),
        parent_id: Some(parent_id.to_owned()),
        name: name.to_owned(),
        kind: "module".into(),
        path: path.to_owned(),
        qualified_name: project.packages.get(path).cloned(),
        language: None,
        symbol_kind: None,
        line: None,
        end_line: None,
        lines: 0,
        source_hash: None,
        children: 0,
    }
}

fn paths_in_module<'a>(path: &'a str, compact: &BTreeSet<&str>) -> Vec<&'a str> {
    let mut folders = Vec::new();
    let folder = parent(path);
    for (index, part) in folder.char_indices() {
        if part == '/' && !compact.contains(&folder[..index]) {
            folders.push(&folder[..index]);
        }
    }
    if !folder.is_empty() {
        folders.push(folder);
    }
    folders
}

fn add_nodes(
    index: &mut Index,
    config: &ProjectConfig,
    title: &str,
) -> HashMap<String, Vec<String>> {
    index.nodes.insert(
        ROOT_ID.into(),
        GraphNode {
            id: ROOT_ID.into(),
            parent_id: None,
            name: title.to_owned(),
            kind: "project".into(),
            path: String::new(),
            qualified_name: None,
            language: None,
            symbol_kind: None,
            line: None,
            end_line: None,
            lines: 0,
            source_hash: None,
            children: 0,
        },
    );
    let compact: BTreeSet<_> = ["apps", "packages", "crates", "libs"]
        .into_iter()
        .filter(|group| {
            config.packages.keys().any(|path| {
                path.strip_prefix(group)
                    .is_some_and(|suffix| suffix.starts_with('/'))
            })
        })
        .collect();
    let mut symbols = HashMap::new();
    for (path, file) in &index.files {
        let mut parent_id = ROOT_ID.to_owned();
        let folders = paths_in_module(path, &compact);
        for folder in folders {
            let key = format!("module:{folder}");
            index
                .nodes
                .entry(key.clone())
                .or_insert_with(|| module_node(folder, &parent_id, config))
                .lines += file.lines;
            parent_id = key;
        }
        index
            .nodes
            .get_mut(ROOT_ID)
            .expect("root node exists")
            .lines += file.lines;
        let file_node_id = format!("file:{path}");
        index.nodes.insert(
            file_node_id.clone(),
            GraphNode {
                id: file_node_id.clone(),
                parent_id: Some(parent_id),
                name: path.rsplit('/').next().unwrap_or(path).to_owned(),
                kind: "file".into(),
                path: path.to_owned(),
                qualified_name: None,
                language: file.language.map(|language| language.label().into()),
                symbol_kind: None,
                line: None,
                end_line: Some(file.lines),
                lines: file.lines,
                source_hash: Some(file.hash.clone()),
                children: 0,
            },
        );
        let Some(parsed) = &file.parsed else {
            continue;
        };
        let mut ids: Vec<String> = Vec::with_capacity(parsed.definitions.len());
        let mut qualified: Vec<String> = Vec::with_capacity(parsed.definitions.len());
        let mut duplicates: HashMap<String, usize> = HashMap::new();
        for item in &parsed.definitions {
            let name = item
                .parent
                .and_then(|position| qualified.get(position))
                .map_or_else(
                    || item.name.clone(),
                    |prefix| format!("{prefix}.{}", item.name),
                );
            let number = duplicates.entry(name.clone()).or_default();
            *number += 1;
            let identity = format!("symbol:{path}::{name}#{number}");
            let parent_id = item
                .parent
                .and_then(|position| ids.get(position))
                .unwrap_or(&file_node_id)
                .clone();
            index.nodes.insert(
                identity.clone(),
                GraphNode {
                    id: identity.clone(),
                    parent_id: Some(parent_id),
                    name: item.name.clone(),
                    kind: "symbol".into(),
                    path: path.to_owned(),
                    qualified_name: Some(name.clone()),
                    language: file.language.map(|language| language.label().into()),
                    symbol_kind: Some(item.kind.clone()),
                    line: Some(item.line),
                    end_line: Some(item.end_line),
                    lines: item.end_line.saturating_sub(item.line) + 1,
                    source_hash: Some(file.hash.clone()),
                    children: 0,
                },
            );
            ids.push(identity);
            qualified.push(name);
        }
        symbols.insert(path.clone(), ids);
    }
    let parents: Vec<_> = index
        .nodes
        .values()
        .filter_map(|node| node.parent_id.clone())
        .collect();
    for id in parents {
        if let Some(node) = index.nodes.get_mut(&id) {
            node.children += 1;
        }
    }
    index.meta.symbol_count = symbols.values().map(Vec::len).sum();
    index.meta.module_count = index
        .nodes
        .values()
        .filter(|node| node.kind == "module")
        .count();
    symbols
}

struct ResolvedImport<'a> {
    syntax: &'a Import,
    target: Option<ImportTarget>,
}

struct CallResolver<'a> {
    paths: Resolver<'a>,
    imports: HashMap<&'a str, Vec<ResolvedImport<'a>>>,
    symbols: &'a HashMap<String, Vec<String>>,
    nodes: &'a BTreeMap<String, GraphNode>,
}

fn function_kind(kind: &str) -> bool {
    matches!(kind, "function" | "method" | "class" | "struct")
}

impl<'a> CallResolver<'a> {
    fn definition(&self, path: &str, name: &str, owner: Option<usize>) -> Option<&'a str> {
        let parsed = self.paths.files.get(path)?.parsed.as_ref()?;
        let ids = self.symbols.get(path)?;
        let name = name.replace("::", ".");
        let mut scope = vec![None];
        let mut parent = owner;
        while let Some(symbol) = parent {
            scope.push(Some(symbol));
            parent = parsed.definitions.get(symbol).and_then(|item| item.parent);
        }
        if let Some(member) = name
            .strip_prefix("self.")
            .or_else(|| name.strip_prefix("this."))
        {
            let class = scope.iter().rev().flatten().find(|symbol| {
                parsed
                    .definitions
                    .get(**symbol)
                    .is_some_and(|item| matches!(item.kind.as_str(), "class" | "implementation"))
            })?;
            return unique(
                parsed
                    .definitions
                    .iter()
                    .enumerate()
                    .filter(|(_, item)| {
                        item.name == member
                            && item.parent == Some(*class)
                            && function_kind(&item.kind)
                    })
                    .filter_map(|(i, _)| ids.get(i).map(String::as_str)),
            );
        }
        if name.contains('.') {
            return unique(ids.iter().filter_map(|id| {
                self.nodes
                    .get(id)
                    .filter(|node| {
                        node.qualified_name.as_deref() == Some(name.as_str())
                            && node.symbol_kind.as_deref().is_some_and(function_kind)
                    })
                    .map(|_| id.as_str())
            }));
        }
        for scope in scope.into_iter().rev() {
            let found: Vec<_> = parsed
                .definitions
                .iter()
                .enumerate()
                .filter(|(_, item)| {
                    item.parent == scope
                        && function_kind(&item.kind)
                        && (item.name == name || item.exported_as.as_deref() == Some(name.as_str()))
                })
                .filter_map(|(i, _)| ids.get(i).map(String::as_str))
                .take(2)
                .collect();
            if !found.is_empty() {
                return (found.len() == 1).then_some(found[0]);
            }
        }
        None
    }

    fn follow_export(
        &self,
        path: &str,
        name: &str,
        visited: &mut BTreeSet<(String, String)>,
        depth: usize,
    ) -> Option<&'a str> {
        if depth > 6 || !visited.insert((path.to_owned(), name.to_owned())) {
            return None;
        }
        if let Some(id) = self.definition(path, name, None) {
            return Some(id);
        }
        let language = self.paths.files.get(path)?.language?;
        let mut candidates = BTreeSet::new();
        for import in self.imports.get(path)? {
            let Some(target) = &import.target else {
                continue;
            };
            if !import.syntax.reexport && language != SourceLanguage::Python {
                continue;
            }
            for binding in &import.syntax.bindings {
                let result = if binding.alias == name {
                    self.follow_export(
                        &target.path,
                        target.symbol.as_deref().unwrap_or(&binding.name),
                        visited,
                        depth + 1,
                    )
                } else if binding.alias == "*" {
                    self.follow_export(&target.path, name, visited, depth + 1)
                } else {
                    None
                };
                candidates.extend(result);
            }
        }
        unique(candidates.into_iter())
    }

    fn call(
        &self,
        file: &str,
        name: &str,
        owner: Option<usize>,
        language: SourceLanguage,
    ) -> Option<(&'a str, &'static str)> {
        if let Some(id) = self.definition(file, name, owner) {
            return Some((
                id,
                if name.starts_with("self.") || name.starts_with("this.") {
                    "inferred"
                } else {
                    "direct"
                },
            ));
        }
        let mut candidates = BTreeSet::new();
        let (head, suffix) = name
            .split_once('.')
            .or_else(|| name.split_once("::"))
            .map_or((name, None), |(head, rest)| (head, Some(rest)));
        if let Some(imports) = self.imports.get(file) {
            for import in imports {
                let Some(target) = &import.target else {
                    continue;
                };
                for binding in &import.syntax.bindings {
                    if binding.alias != head {
                        continue;
                    }
                    let target_name =
                        match (binding.name.as_str(), target.symbol.as_deref(), suffix) {
                            ("*", _, Some(rest)) => Some(rest.to_owned()),
                            ("*", _, None) => None,
                            (name, Some(symbol), None) => Some(if symbol.is_empty() {
                                name.to_owned()
                            } else {
                                symbol.to_owned()
                            }),
                            (name, _, None) => Some(name.to_owned()),
                            (name, _, Some(rest)) => Some(format!("{name}.{rest}")),
                        };
                    if let Some(name) = target_name {
                        candidates.extend(self.follow_export(
                            &target.path,
                            &name,
                            &mut BTreeSet::new(),
                            0,
                        ));
                    }
                    if let Some(rest) = suffix {
                        if language == SourceLanguage::Python {
                            if let Some(sub) =
                                self.paths.python_submodule(&target.path, &binding.name)
                            {
                                candidates.extend(self.follow_export(
                                    &sub,
                                    rest,
                                    &mut BTreeSet::new(),
                                    0,
                                ));
                            }
                        }
                        if language == SourceLanguage::Rust && target.symbol.is_none() {
                            candidates.extend(self.follow_export(
                                &target.path,
                                rest,
                                &mut BTreeSet::new(),
                                0,
                            ));
                        }
                    }
                }
            }
        }
        if language == SourceLanguage::Rust && name.contains("::") {
            if let Some(target) = self.paths.rust_path(file, name) {
                if let Some(name) = target.symbol {
                    candidates.extend(self.follow_export(
                        &target.path,
                        &name,
                        &mut BTreeSet::new(),
                        0,
                    ));
                }
            }
        }
        unique(candidates.into_iter()).map(|id| (id, "inferred"))
    }
}

fn unique<T>(mut iter: impl Iterator<Item = T>) -> Option<T> {
    let item = iter.next()?;
    iter.next().is_none().then_some(item)
}

fn add_edges(
    index: &mut Index,
    config: &ProjectConfig,
    symbols: &HashMap<String, Vec<String>>,
    cancelled: &AtomicBool,
) -> Result<(), String> {
    let paths = Resolver {
        files: &index.files,
        config,
    };
    let mut imports = HashMap::new();
    for (path, file) in &index.files {
        ensure_running(cancelled)?;
        let (Some(parsed), Some(language)) = (&file.parsed, file.language) else {
            continue;
        };
        imports.insert(
            path.as_str(),
            parsed
                .imports
                .iter()
                .map(|syntax| ResolvedImport {
                    syntax,
                    target: paths.import(path, language, syntax),
                })
                .collect::<Vec<_>>(),
        );
    }
    let resolver = CallResolver {
        paths,
        imports,
        symbols,
        nodes: &index.nodes,
    };
    for (path, file) in &index.files {
        ensure_running(cancelled)?;
        let (Some(parsed), Some(language)) = (&file.parsed, file.language) else {
            continue;
        };
        let file_id = format!("file:{path}");
        for import in resolver.imports.get(path.as_str()).into_iter().flatten() {
            let evidence = Evidence {
                path: path.clone(),
                line: import.syntax.line,
                label: import.syntax.specifier.clone(),
            };
            let destinations: BTreeSet<_> = import
                .target
                .iter()
                .map(|target| target.path.clone())
                .chain(
                    import
                        .target
                        .iter()
                        .filter(|_| language == SourceLanguage::Python)
                        .flat_map(|target| {
                            import.syntax.bindings.iter().filter_map(|binding| {
                                resolver.paths.python_submodule(&target.path, &binding.name)
                            })
                        }),
                )
                .filter(|target| target != path)
                .collect();
            if destinations.is_empty() {
                index.edges.push(GraphEdge {
                    source: file_id.clone(),
                    target: None,
                    kind: "import".into(),
                    quality: "unresolved".into(),
                    evidence,
                });
            } else {
                index
                    .edges
                    .extend(destinations.into_iter().map(|target| GraphEdge {
                        source: file_id.clone(),
                        target: Some(format!("file:{target}")),
                        kind: "import".into(),
                        quality: "direct".into(),
                        evidence: evidence.clone(),
                    }));
            }
        }
        for call in &parsed.calls {
            if index.edges.len() >= MAX_EDGES {
                index.meta.truncated = true;
                break;
            }
            let source = call
                .owner
                .and_then(|owner| resolver.symbols.get(path)?.get(owner))
                .unwrap_or(&file_id)
                .clone();
            let resolved = resolver.call(path, &call.target, call.owner, language);
            index.edges.push(GraphEdge {
                source,
                target: resolved.map(|(target, _)| target.to_owned()),
                kind: "call".into(),
                quality: resolved.map_or("unresolved", |(_, quality)| quality).into(),
                evidence: Evidence {
                    path: path.clone(),
                    line: call.line,
                    label: call.target.clone(),
                },
            });
        }
        if index.edges.len() >= MAX_EDGES {
            index.meta.truncated = true;
            break;
        }
    }
    for edge in &index.edges {
        if edge.target.is_none() {
            index.meta.unresolved_count += 1;
        } else if edge.kind == "import" {
            index.meta.import_count += 1;
        } else {
            index.meta.call_count += 1;
        }
    }
    Ok(())
}

pub(super) fn scan(
    root: &Path,
    root_label: String,
    previous: CachedFiles,
    cancelled: &AtomicBool,
    progress: &impl Fn(Progress),
) -> Result<Index, String> {
    let mut meta = GraphMeta {
        indexed_at: chrono::Utc::now().timestamp_millis(),
        engine: "Tree-sitter".into(),
        ..GraphMeta::default()
    };
    let walk = WalkBuilder::new(root)
        .require_git(false)
        .parents(false)
        .git_global(false)
        .follow_links(false)
        .max_depth(Some(80))
        .filter_entry(include_entry)
        .build();
    let mut files = BTreeMap::new();
    let mut configs = BTreeMap::new();
    let mut total = 0usize;
    let mut visited = 0usize;
    for entry in walk {
        ensure_running(cancelled)?;
        let Ok(entry) = entry else {
            meta.skipped_count += 1;
            continue;
        };
        if !entry.file_type().is_some_and(|kind| kind.is_file()) {
            continue;
        }
        visited += 1;
        if visited > 180_000 || files.len() >= MAX_FILES || total > MAX_BYTES {
            meta.truncated = true;
            break;
        }
        let file = entry.path();
        let name = entry.file_name().to_string_lossy();
        let config = matches!(
            name.as_ref(),
            "package.json" | "Cargo.toml" | "pyproject.toml" | "jsconfig.json"
        ) || (name.starts_with("tsconfig") && name.ends_with(".json"));
        let language = SourceLanguage::detect(file);
        if language.is_none() && !config && !is_code(file) {
            continue;
        }
        let Some(path) = file.strip_prefix(root).ok().and_then(slash_path) else {
            meta.skipped_count += 1;
            continue;
        };
        let Ok(code) = read_bounded(file, MAX_FILE) else {
            meta.skipped_count += 1;
            continue;
        };
        total += code.len();
        let hash = format!("{:x}", Sha256::digest(code.as_bytes()));
        if config {
            configs.insert(path.clone(), code.trim_start_matches('\u{feff}').to_owned());
        }
        let parsed = if let Some(language) = language {
            let cached = previous.get(&path).filter(|(prior, _)| prior == &hash);
            let parsed = if let Some((_, cached)) = cached {
                meta.reused_files += 1;
                Some(cached.clone())
            } else {
                match parse_file(language, &code) {
                    Ok(parsed) => Some(parsed),
                    Err(_) => {
                        meta.skipped_count += 1;
                        None
                    }
                }
            };
            if let Some(result) = &parsed {
                meta.syntax_errors += usize::from(result.syntax_errors);
                meta.truncated |= result.truncated;
                *meta
                    .languages
                    .entry(language.label().to_owned())
                    .or_default() += 1;
            }
            parsed
        } else {
            None
        };
        let lines = parsed
            .as_ref()
            .map_or_else(|| code.lines().count().max(1), |file| file.lines);
        files.insert(
            path,
            SourceFile {
                language,
                parsed,
                hash,
                lines,
            },
        );
        if files.len() % 48 == 0 {
            progress(Progress {
                phase: "scan".into(),
                files: files.len(),
            });
        }
    }
    meta.file_count = files.len();
    let mut project = ProjectConfig::default();
    project.read(&configs);
    progress(Progress {
        phase: "resolve".into(),
        files: files.len(),
    });
    let mut index = Index {
        meta,
        files,
        nodes: BTreeMap::new(),
        edges: Vec::new(),
    };
    let symbols = add_nodes(&mut index, &project, &root_label);
    add_edges(&mut index, &project, &symbols, cancelled)?;
    Ok(index)
}
