use super::syntax::{Import, ParsedFile, SourceLanguage};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone)]
struct TsPaths {
    directory: String,
    base: String,
    paths: BTreeMap<String, Vec<String>>,
}

#[derive(Clone)]
struct Package {
    directory: String,
    entries: Vec<String>,
}

#[derive(Default)]
pub(super) struct ProjectConfig {
    pub packages: BTreeMap<String, String>,
    javascript: BTreeMap<String, Package>,
    ts_paths: Vec<TsPaths>,
    rust_roots: BTreeSet<String>,
    python_roots: BTreeSet<String>,
}

pub(super) fn parent(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(parent, _)| parent)
}

pub(super) fn under(path: &str, prefix: &str) -> bool {
    prefix.is_empty()
        || path == prefix
        || path
            .strip_prefix(prefix)
            .is_some_and(|suffix| suffix.starts_with('/'))
}

fn join(base: &str, suffix: &str) -> Option<String> {
    if suffix.starts_with(['/', '\\']) || suffix.contains(':') {
        return None;
    }
    let suffix = suffix.replace('\\', "/");
    let mut parts: Vec<_> = base.split('/').filter(|part| !part.is_empty()).collect();
    for part in suffix.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            value => parts.push(value),
        }
    }
    Some(parts.join("/"))
}

fn exported_entries(value: &Value, paths: &mut Vec<String>) {
    match value {
        Value::String(path) if path.starts_with("./") => paths.push(path.to_owned()),
        Value::Object(values) => {
            if let Some(root) = values.get(".") {
                exported_entries(root, paths);
            } else {
                for condition in ["types", "import", "default", "require", "source"] {
                    if let Some(entry) = values.get(condition) {
                        exported_entries(entry, paths);
                    }
                }
            }
        }
        Value::Array(values) => values
            .iter()
            .for_each(|value| exported_entries(value, paths)),
        _ => {}
    }
}

fn manifest_name(text: &str, table: &str) -> Option<String> {
    let mut in_table = false;
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            in_table = line == table;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        if in_table && key.trim() == "name" {
            let token = value.trim();
            if token.starts_with(['"', '\'']) {
                let delimiter = token.chars().next()?;
                return token[1..].split(delimiter).next().map(str::to_owned);
            }
        }
    }
    None
}

impl ProjectConfig {
    pub fn read(&mut self, files: &BTreeMap<String, String>) {
        for (path, text) in files {
            let directory = parent(path);
            let name = path.rsplit('/').next().unwrap_or(path);
            match name {
                "package.json" => {
                    let Ok(value) = serde_json::from_str::<Value>(text) else {
                        continue;
                    };
                    let Some(name) = value["name"].as_str() else {
                        continue;
                    };
                    self.packages.insert(directory.to_owned(), name.to_owned());
                    let mut entries = Vec::new();
                    for name in ["source", "types", "typings", "module", "main"] {
                        if let Some(path) = value[name].as_str() {
                            entries.push(path.to_owned());
                        }
                    }
                    exported_entries(&value["exports"], &mut entries);
                    entries.extend(["src/index".into(), "index".into()]);
                    self.javascript.insert(
                        name.to_owned(),
                        Package {
                            directory: directory.to_owned(),
                            entries,
                        },
                    );
                }
                "Cargo.toml" => {
                    if let Some(name) = manifest_name(text, "[package]") {
                        self.packages.insert(directory.to_owned(), name);
                        if let Some(root) = join(directory, "src") {
                            self.rust_roots.insert(root);
                        }
                    }
                }
                "pyproject.toml" => {
                    if let Some(name) = manifest_name(text, "[project]")
                        .or_else(|| manifest_name(text, "[tool.poetry]"))
                    {
                        self.packages.insert(directory.to_owned(), name);
                        self.python_roots.insert(directory.to_owned());
                        if let Some(root) = join(directory, "src") {
                            self.python_roots.insert(root);
                        }
                    }
                }
                "tsconfig.json" | "jsconfig.json" => {
                    if let Some((base, paths)) = read_ts_config(files, path, 0) {
                        self.ts_paths.push(TsPaths {
                            directory: directory.to_owned(),
                            base,
                            paths,
                        });
                    }
                }
                _ => {}
            }
        }
        self.ts_paths
            .sort_by_key(|config| std::cmp::Reverse(config.directory.len()));
    }

    fn crate_root<'a>(&'a self, file: &'a str) -> &'a str {
        self.rust_roots
            .iter()
            .filter(|root| under(file, root))
            .max_by_key(|root| root.len())
            .map(String::as_str)
            .unwrap_or_else(|| if file.starts_with("src/") { "src" } else { "" })
    }
}

fn read_ts_config(
    files: &BTreeMap<String, String>,
    path: &str,
    depth: usize,
) -> Option<(String, BTreeMap<String, Vec<String>>)> {
    if depth > 8 {
        return None;
    }
    let raw = files.get(path)?;
    let value: Value = json5::from_str(raw).ok()?;
    let directory = parent(path);
    let inherited = value["extends"]
        .as_str()
        .filter(|name| name.starts_with('.'))
        .and_then(|name| {
            let base = join(directory, name)?;
            read_ts_config(files, &base, depth + 1)
                .or_else(|| read_ts_config(files, &format!("{base}.json"), depth + 1))
        });
    let options = &value["compilerOptions"];
    let own_base = options["baseUrl"]
        .as_str()
        .and_then(|name| join(directory, name));
    let base = own_base
        .clone()
        .or_else(|| inherited.as_ref().map(|(base, _)| base.clone()))
        .unwrap_or_else(|| directory.to_owned());
    let paths = match options["paths"].as_object() {
        Some(paths) => paths
            .iter()
            .filter_map(|(key, values)| {
                let paths = values
                    .as_array()?
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect();
                Some((key.to_owned(), paths))
            })
            .collect(),
        None => inherited.map(|(_, paths)| paths).unwrap_or_default(),
    };
    Some((base, paths))
}

pub(super) struct SourceFile {
    pub language: Option<SourceLanguage>,
    pub hash: String,
    pub parsed: Option<ParsedFile>,
    pub lines: usize,
}

#[derive(Clone, Debug)]
pub(super) struct ImportTarget {
    pub path: String,
    pub symbol: Option<String>,
}

pub(super) struct Resolver<'a> {
    pub files: &'a BTreeMap<String, SourceFile>,
    pub config: &'a ProjectConfig,
}

impl Resolver<'_> {
    fn existing(&self, candidate: &str, extensions: &[&str], indexes: &[&str]) -> Option<String> {
        if self.files.contains_key(candidate) {
            return Some(candidate.to_owned());
        }
        for ext in extensions {
            let qualified = format!("{candidate}.{ext}");
            if self.files.contains_key(&qualified) {
                return Some(qualified);
            }
        }
        for index in indexes {
            let Some(qualified) = join(candidate, index) else {
                continue;
            };
            if self.files.contains_key(&qualified) {
                return Some(qualified);
            }
        }
        None
    }

    fn js_file(&self, candidate: &str) -> Option<String> {
        let extensions = ["ts", "tsx", "js", "jsx", "mts", "cts", "mjs", "cjs", "json"];
        let indexes = [
            "index.ts",
            "index.tsx",
            "index.js",
            "index.jsx",
            "index.mts",
            "index.cts",
            "index.mjs",
            "index.cjs",
        ];
        self.existing(candidate, &extensions, &indexes).or_else(|| {
            let (base, extension) = candidate.rsplit_once('.')?;
            match extension {
                "js" | "jsx" => self.existing(base, &["ts", "tsx"], &[]),
                "mjs" => self.existing(base, &["mts"], &[]),
                "cjs" => self.existing(base, &["cts"], &[]),
                _ => None,
            }
        })
    }

    fn js_import(&self, file: &str, request: &str) -> Option<String> {
        if request.starts_with('.') {
            return join(parent(file), request).and_then(|name| self.js_file(&name));
        }
        if let Some(config) = self
            .config
            .ts_paths
            .iter()
            .find(|config| under(file, &config.directory))
        {
            let mut routes = config.paths.iter().collect::<Vec<_>>();
            routes.sort_by_key(|(pattern, _)| {
                (pattern.contains('*'), std::cmp::Reverse(pattern.len()))
            });
            for (pattern, targets) in routes {
                let capture = if let Some((start, end)) = pattern.split_once('*') {
                    request
                        .strip_prefix(start)
                        .and_then(|candidate| candidate.strip_suffix(end))
                } else {
                    (request == pattern).then_some("")
                };
                if let Some(capture) = capture {
                    for target in targets {
                        if let Some(found) = join(&config.base, &target.replace('*', capture))
                            .and_then(|path| self.js_file(&path))
                        {
                            return Some(found);
                        }
                    }
                }
            }
            if let Some(found) =
                join(&config.base, request).and_then(|candidate| self.js_file(&candidate))
            {
                return Some(found);
            }
        }
        let package = self
            .config
            .javascript
            .iter()
            .filter(|(name, _)| under(request, name))
            .max_by_key(|(name, _)| name.len())?;
        if request == package.0 {
            return package.1.entries.iter().find_map(|entry| {
                join(&package.1.directory, entry).and_then(|path| self.js_file(&path))
            });
        }
        let subpath = request.strip_prefix(package.0)?.strip_prefix('/')?;
        join(&package.1.directory, subpath)
            .and_then(|path| self.js_file(&path))
            .or_else(|| {
                join(&package.1.directory, &format!("src/{subpath}"))
                    .and_then(|path| self.js_file(&path))
            })
    }

    fn py_file(&self, candidate: &str) -> Option<String> {
        self.existing(candidate, &["py", "pyi"], &["__init__.py", "__init__.pyi"])
    }

    fn py_import(&self, file: &str, request: &str) -> Option<String> {
        let dots = request.chars().take_while(|ch| *ch == '.').count();
        let suffix = request[dots..].replace('.', "/");
        if dots > 0 {
            let mut base = parent(file);
            for _ in 1..dots {
                if base.is_empty() {
                    return None;
                }
                base = parent(base);
            }
            return join(base, &suffix).and_then(|name| self.py_file(&name));
        }
        let mut roots = self
            .config
            .python_roots
            .iter()
            .filter(|root| under(file, root))
            .map(String::as_str)
            .collect::<Vec<_>>();
        roots.sort_by_key(|root| std::cmp::Reverse(root.len()));
        roots.extend(["", "src", parent(file)]);
        roots
            .into_iter()
            .find_map(|base| join(base, &suffix).and_then(|name| self.py_file(&name)))
    }

    pub fn python_submodule(&self, base: &str, name: &str) -> Option<String> {
        if !base
            .rsplit('/')
            .next()
            .is_some_and(|file| file.starts_with("__init__."))
        {
            return None;
        }
        join(parent(base), &name.replace('.', "/")).and_then(|path| self.py_file(&path))
    }

    fn rust_dir(file: &str) -> String {
        let (parent, stem) = file.rsplit_once('/').unwrap_or(("", file));
        if matches!(stem, "mod.rs" | "main.rs" | "lib.rs") {
            parent.to_owned()
        } else {
            join(parent, stem.strip_suffix(".rs").unwrap_or(stem)).unwrap_or_default()
        }
    }

    fn rust_module(&self, file: &str, import: &Import) -> Option<String> {
        let explicit_path = import.specifier.ends_with(".rs");
        let base = if explicit_path {
            parent(file).to_owned()
        } else {
            Self::rust_dir(file)
        };
        join(&base, &import.specifier).and_then(|name| self.existing(&name, &["rs"], &["mod.rs"]))
    }

    pub fn rust_path(&self, file: &str, request: &str) -> Option<ImportTarget> {
        let mut parts: Vec<&str> = request
            .split("::")
            .filter(|part| !part.is_empty())
            .collect();
        let mut base = match parts.first().copied()? {
            "crate" => {
                parts.remove(0);
                self.config.crate_root(file).to_owned()
            }
            "self" => {
                parts.remove(0);
                Self::rust_dir(file)
            }
            "super" => {
                let mut base = Self::rust_dir(file);
                while parts.first() == Some(&"super") {
                    parts.remove(0);
                    base = parent(&base).to_owned();
                }
                base
            }
            _ => Self::rust_dir(file),
        };
        if parts.is_empty() {
            return None;
        }

        for length in (1..=parts.len()).rev() {
            let Some(candidate) = join(&base, &parts[..length].join("/")) else {
                continue;
            };
            if let Some(path) = self.existing(&candidate, &["rs"], &["mod.rs"]) {
                return Some(ImportTarget {
                    path,
                    symbol: (length < parts.len()).then(|| parts[length..].join("::")),
                });
            }
        }
        for root_file in ["lib.rs", "main.rs", "mod.rs"] {
            let Some(path) = join(&base, root_file) else {
                continue;
            };
            let Some(parsed) = self.files.get(&path).and_then(|file| file.parsed.as_ref()) else {
                continue;
            };
            if let Some(module) = parsed.imports.iter().find(|import| {
                import.module_decl
                    && import
                        .bindings
                        .iter()
                        .any(|binding| binding.alias == parts[0])
            }) {
                let resolved = self.rust_module(&path, module)?;
                return Some(ImportTarget {
                    path: resolved,
                    symbol: (parts.len() > 1).then(|| parts[1..].join("::")),
                });
            }
        }
        if parts.len() == 1 {
            base = join(&base, "lib.rs")?;
            if self
                .files
                .get(&base)
                .and_then(|entry| entry.parsed.as_ref())
                .is_some_and(|parsed| parsed.definitions.iter().any(|item| item.name == parts[0]))
            {
                return Some(ImportTarget {
                    path: base,
                    symbol: Some(parts[0].to_owned()),
                });
            }
        }
        None
    }

    pub fn import(
        &self,
        file: &str,
        language: SourceLanguage,
        import: &Import,
    ) -> Option<ImportTarget> {
        let path = match language {
            SourceLanguage::JavaScript | SourceLanguage::TypeScript | SourceLanguage::Tsx => {
                self.js_import(file, &import.specifier)
            }
            SourceLanguage::Python => self.py_import(file, &import.specifier),
            SourceLanguage::Rust if import.module_decl => self.rust_module(file, import),
            SourceLanguage::Rust => {
                return self.rust_path(file, import.specifier.trim_end_matches("::*"))
            }
        }?;
        Some(ImportTarget { path, symbol: None })
    }
}
