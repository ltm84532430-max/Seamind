use super::workspace_fs::{canonical_root, run_blocking, to_unix_relative};
use ignore::WalkBuilder;
use regex::Regex;
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::sync::OnceLock;
use tree_sitter::{Node, Parser};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IdeSymbolItem {
    pub name: String,
    pub kind: String,
    pub line: usize,
    pub end_line: usize,
    pub parent: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IdeWorkspaceSymbol {
    pub name: String,
    pub kind: String,
    pub relative_path: String,
    pub line: usize,
    pub parent: Option<String>,
}

fn node_text<'a>(node: Node<'a>, src: &'a [u8]) -> Option<String> {
    node.utf8_text(src)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn collect_python_symbols(
    node: Node<'_>,
    src: &[u8],
    parent: Option<&str>,
    out: &mut Vec<IdeSymbolItem>,
) {
    let kind = node.kind();
    if kind == "class_definition" || kind == "function_definition" {
        if let Some(name_node) = node.child_by_field_name("name") {
            if let Some(name) = node_text(name_node, src) {
                let sym_kind = if kind == "class_definition" {
                    "class"
                } else if parent.is_some() {
                    "method"
                } else {
                    "function"
                };
                out.push(IdeSymbolItem {
                    name: name.clone(),
                    kind: sym_kind.to_string(),
                    line: node.start_position().row + 1,
                    end_line: node.end_position().row + 1,
                    parent: parent.map(|s| s.to_string()),
                });
                let next_parent = if kind == "class_definition" {
                    Some(name)
                } else {
                    parent.map(|s| s.to_string())
                };
                let mut cursor = node.walk();
                for child in node.children(&mut cursor) {
                    collect_python_symbols(child, src, next_parent.as_deref(), out);
                }
                return;
            }
        }
    }
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        collect_python_symbols(child, src, parent, out);
    }
}

fn collect_ts_js_symbols(
    node: Node<'_>,
    src: &[u8],
    parent: Option<&str>,
    out: &mut Vec<IdeSymbolItem>,
) {
    let kind = node.kind();
    let mapped_kind = match kind {
        "class_declaration" => Some("class"),
        "interface_declaration" => Some("interface"),
        "type_alias_declaration" => Some("type"),
        "enum_declaration" => Some("enum"),
        "function_declaration" => Some("function"),
        "method_definition" => Some("method"),
        _ => None,
    };

    if let Some(sym_kind) = mapped_kind {
        if let Some(name_node) = node.child_by_field_name("name") {
            if let Some(name) = node_text(name_node, src) {
                out.push(IdeSymbolItem {
                    name: name.clone(),
                    kind: sym_kind.to_string(),
                    line: node.start_position().row + 1,
                    end_line: node.end_position().row + 1,
                    parent: parent.map(|s| s.to_string()),
                });
                let next_parent = if sym_kind == "class" || sym_kind == "interface" {
                    Some(name)
                } else {
                    parent.map(|s| s.to_string())
                };
                let mut cursor = node.walk();
                for child in node.children(&mut cursor) {
                    collect_ts_js_symbols(child, src, next_parent.as_deref(), out);
                }
                return;
            }
        }
    }
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        collect_ts_js_symbols(child, src, parent, out);
    }
}

fn collect_rust_symbols(
    node: Node<'_>,
    src: &[u8],
    parent: Option<&str>,
    out: &mut Vec<IdeSymbolItem>,
) {
    let kind = node.kind();
    if kind == "impl_item" {
        let impl_name = node
            .child_by_field_name("type")
            .and_then(|n| node_text(n, src));
        let mut cursor = node.walk();
        for child in node.children(&mut cursor) {
            collect_rust_symbols(child, src, impl_name.as_deref().or(parent), out);
        }
        return;
    }
    let mapped_kind = match kind {
        "struct_item" => Some("struct"),
        "enum_item" => Some("enum"),
        "trait_item" => Some("trait"),
        "function_item" => Some(if parent.is_some() { "method" } else { "function" }),
        _ => None,
    };
    if let Some(sym_kind) = mapped_kind {
        if let Some(name_node) = node.child_by_field_name("name") {
            if let Some(name) = node_text(name_node, src) {
                out.push(IdeSymbolItem {
                    name,
                    kind: sym_kind.to_string(),
                    line: node.start_position().row + 1,
                    end_line: node.end_position().row + 1,
                    parent: parent.map(|s| s.to_string()),
                });
            }
        }
    }
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        collect_rust_symbols(child, src, parent, out);
    }
}

fn collect_java_symbols(content: &str, out: &mut Vec<IdeSymbolItem>) {
    static JAVA_TYPE_RE: OnceLock<Regex> = OnceLock::new();
    static JAVA_METHOD_RE: OnceLock<Regex> = OnceLock::new();
    let type_re = JAVA_TYPE_RE.get_or_init(|| {
        Regex::new(r"^\s*(?:public\s+|private\s+|protected\s+|abstract\s+|final\s+|static\s+|sealed\s+)*(class|interface|enum|record)\s+([A-Za-z_]\w*)").unwrap()
    });
    let method_re = JAVA_METHOD_RE.get_or_init(|| {
        Regex::new(r"^\s*(?:public|private|protected|static|final|synchronized|abstract|default)(?:\s+(?:public|private|protected|static|final|synchronized|abstract|default))*\s+(?:<[^>]+>\s+)?[\w<>\[\]?.,\s]+\s+([A-Za-z_]\w*)\s*\([^;]*\)\s*(?:throws\s+[\w.,\s]+)?\{").unwrap()
    });

    let mut current_class: Option<String> = None;
    for (idx, line) in content.lines().enumerate() {
        let ln = idx + 1;
        if let Some(caps) = type_re.captures(line) {
            let raw_kind = caps.get(1).map(|m| m.as_str()).unwrap_or("class");
            let name = caps.get(2).map(|m| m.as_str()).unwrap_or("").to_string();
            if !name.is_empty() {
                current_class = Some(name.clone());
                let kind = if raw_kind == "record" { "class" } else { raw_kind };
                out.push(IdeSymbolItem {
                    name,
                    kind: kind.to_string(),
                    line: ln,
                    end_line: ln,
                    parent: None,
                });
            }
            continue;
        }
        if let Some(caps) = method_re.captures(line) {
            let name = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            if !name.is_empty() && !matches!(name, "if" | "for" | "while" | "switch" | "catch") {
                out.push(IdeSymbolItem {
                    name: name.to_string(),
                    kind: "method".to_string(),
                    line: ln,
                    end_line: ln,
                    parent: current_class.clone(),
                });
            }
        }
    }
}

fn collect_c_cpp_symbols(content: &str, out: &mut Vec<IdeSymbolItem>) {
    static TYPE_RE: OnceLock<Regex> = OnceLock::new();
    static FN_RE: OnceLock<Regex> = OnceLock::new();
    let type_re = TYPE_RE.get_or_init(|| {
        Regex::new(r"^\s*(?:typedef\s+)?(struct|class|enum(?:\s+class)?|union)\s+([A-Za-z_]\w*)").unwrap()
    });
    let fn_re = FN_RE.get_or_init(|| {
        Regex::new(r"^\s*(?:(?:static|inline|extern|virtual|constexpr|const|unsigned|signed)\s+)*[\w:*&<>]+\s+([A-Za-z_]\w*)\s*\([^;{}]*\)\s*(?:const\s*)?\{").unwrap()
    });

    for (idx, line) in content.lines().enumerate() {
        let ln = idx + 1;
        if let Some(caps) = type_re.captures(line) {
            let raw_kind = caps.get(1).map(|m| m.as_str()).unwrap_or("struct");
            let name = caps.get(2).map(|m| m.as_str()).unwrap_or("");
            if !name.is_empty() {
                let kind = if raw_kind.starts_with("enum") {
                    "enum"
                } else if raw_kind == "class" {
                    "class"
                } else {
                    "struct"
                };
                out.push(IdeSymbolItem {
                    name: name.to_string(),
                    kind: kind.to_string(),
                    line: ln,
                    end_line: ln,
                    parent: None,
                });
            }
            continue;
        }
        if let Some(caps) = fn_re.captures(line) {
            let name = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            if !name.is_empty() && !matches!(name, "if" | "for" | "while" | "switch" | "catch") {
                out.push(IdeSymbolItem {
                    name: name.to_string(),
                    kind: "function".to_string(),
                    line: ln,
                    end_line: ln,
                    parent: None,
                });
            }
        }
    }
}

fn collect_r_symbols(content: &str, out: &mut Vec<IdeSymbolItem>) {
    static R_FN_RE: OnceLock<Regex> = OnceLock::new();
    let fn_re = R_FN_RE.get_or_init(|| {
        Regex::new(r"^\s*([A-Za-z.][A-Za-z0-9_.]*)\s*(?:<-|=)\s*function\s*\(").unwrap()
    });
    for (idx, line) in content.lines().enumerate() {
        let ln = idx + 1;
        if let Some(caps) = fn_re.captures(line) {
            let name = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            if !name.is_empty() {
                out.push(IdeSymbolItem {
                    name: name.to_string(),
                    kind: "function".to_string(),
                    line: ln,
                    end_line: ln,
                    parent: None,
                });
            }
        }
    }
}

pub(crate) fn extract_symbols_sync(
    relative_path: &str,
    content: &str,
) -> Result<Vec<IdeSymbolItem>, String> {
    let ext = relative_path
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let mut parser = Parser::new();
    let mut out = Vec::new();
    let bytes = content.as_bytes();

    match ext.as_str() {
        "py" | "pyi" => {
            parser
                .set_language(&tree_sitter_python::LANGUAGE.into())
                .map_err(|e| e.to_string())?;
            if let Some(tree) = parser.parse(content, None) {
                collect_python_symbols(tree.root_node(), bytes, None, &mut out);
            }
        }
        "ts" => {
            parser
                .set_language(&tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into())
                .map_err(|e| e.to_string())?;
            if let Some(tree) = parser.parse(content, None) {
                collect_ts_js_symbols(tree.root_node(), bytes, None, &mut out);
            }
        }
        "tsx" => {
            parser
                .set_language(&tree_sitter_typescript::LANGUAGE_TSX.into())
                .map_err(|e| e.to_string())?;
            if let Some(tree) = parser.parse(content, None) {
                collect_ts_js_symbols(tree.root_node(), bytes, None, &mut out);
            }
        }
        "js" | "jsx" | "mjs" | "cjs" => {
            parser
                .set_language(&tree_sitter_javascript::LANGUAGE.into())
                .map_err(|e| e.to_string())?;
            if let Some(tree) = parser.parse(content, None) {
                collect_ts_js_symbols(tree.root_node(), bytes, None, &mut out);
            }
        }
        "rs" => {
            parser
                .set_language(&tree_sitter_rust::LANGUAGE.into())
                .map_err(|e| e.to_string())?;
            if let Some(tree) = parser.parse(content, None) {
                collect_rust_symbols(tree.root_node(), bytes, None, &mut out);
            }
        }
        "java" => collect_java_symbols(content, &mut out),
        "c" | "h" | "cpp" | "cc" | "cxx" | "hpp" | "hh" | "cu" | "cuh" => {
            collect_c_cpp_symbols(content, &mut out)
        }
        "r" | "rmd" => collect_r_symbols(content, &mut out),
        _ => {}
    }

    Ok(out)
}

#[tauri::command]
pub async fn ide_extract_symbols(
    relative_path: String,
    content: String,
) -> Result<Vec<IdeSymbolItem>, String> {
    run_blocking(move || extract_symbols_sync(&relative_path, &content)).await
}

fn is_indexable_source_ext(ext: &str) -> bool {
    matches!(
        ext,
        "py" | "pyi"
            | "ts"
            | "tsx"
            | "js"
            | "jsx"
            | "mjs"
            | "cjs"
            | "rs"
            | "java"
            | "c"
            | "h"
            | "cpp"
            | "cc"
            | "cxx"
            | "hpp"
            | "cu"
            | "r"
    )
}

fn index_project_symbols_sync(root: &str, max_symbols: usize) -> Result<Vec<IdeWorkspaceSymbol>, String> {
    let root_path = canonical_root(root)?;
    let max_files = 260usize;
    let max_file_bytes = 256 * 1024u64;

    let mut out = Vec::new();
    let mut seen_keys: HashSet<(String, String)> = HashSet::new();
    let mut files_scanned = 0usize;

    let walker = WalkBuilder::new(&root_path)
        .hidden(true)
        .git_ignore(true)
        .max_depth(Some(8))
        .build();

    for entry in walker.flatten() {
        if files_scanned >= max_files || out.len() >= max_symbols {
            break;
        }
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !is_indexable_source_ext(&ext) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.len() == 0 || meta.len() > max_file_bytes {
            continue;
        }
        let Ok(content) = fs::read_to_string(path) else {
            continue;
        };
        files_scanned += 1;
        let rel = to_unix_relative(&root_path, path);
        if let Ok(syms) = extract_symbols_sync(&rel, &content) {
            for sym in syms {
                if sym.name.starts_with('_') && sym.name != "__init__" {
                    continue;
                }
                if seen_keys.insert((sym.name.clone(), rel.clone())) {
                    out.push(IdeWorkspaceSymbol {
                        name: sym.name,
                        kind: sym.kind,
                        relative_path: rel.clone(),
                        line: sym.line,
                        parent: sym.parent,
                    });
                    if out.len() >= max_symbols {
                        break;
                    }
                }
            }
        }
    }

    Ok(out)
}

#[tauri::command]
pub async fn ide_index_project_symbols(
    root: String,
    limit: Option<usize>,
) -> Result<Vec<IdeWorkspaceSymbol>, String> {
    run_blocking(move || {
        let cap = limit.unwrap_or(1500).clamp(50, 4000);
        index_project_symbols_sync(&root, cap)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_symbols_for_java_c_r_and_python() {
        let java_src = r#"
public class OrderBook {
    public double calculateMidPrice(double bid, double ask) {
        return (bid + ask) / 2.0;
    }
}
"#;
        let java_syms = extract_symbols_sync("OrderBook.java", java_src).unwrap();
        assert!(java_syms.iter().any(|s| s.name == "OrderBook" && s.kind == "class"));
        assert!(java_syms.iter().any(|s| s.name == "calculateMidPrice" && s.kind == "method"));

        let c_src = r#"
typedef struct Tick {
    double price;
} Tick;

int compute_vwap(const double *prices, int n) {
    return n;
}
"#;
        let c_syms = extract_symbols_sync("vwap.c", c_src).unwrap();
        assert!(c_syms.iter().any(|s| s.name == "Tick" && s.kind == "struct"));
        assert!(c_syms.iter().any(|s| s.name == "compute_vwap" && s.kind == "function"));

        let r_src = r#"
compute_sharpe <- function(returns, rf = 0) {
  (mean(returns) - rf) / sd(returns)
}
"#;
        let r_syms = extract_symbols_sync("metrics.R", r_src).unwrap();
        assert!(r_syms.iter().any(|s| s.name == "compute_sharpe" && s.kind == "function"));

        let py_src = "class AlphaEngine:\n    def fit(self, x):\n        return x\n";
        let py_syms = extract_symbols_sync("alpha.py", py_src).unwrap();
        assert!(py_syms.iter().any(|s| s.name == "AlphaEngine" && s.kind == "class"));
        assert!(py_syms.iter().any(|s| s.name == "fit" && s.kind == "method"));
    }

    #[test]
    fn indexes_project_symbols_across_multiple_languages() {
        let dir = std::env::temp_dir().join(format!(
            "seamind_sym_idx_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("engine.py"), "def run_backtest():\n    return 1\n").unwrap();
        fs::write(dir.join("Main.java"), "public class Main {\n  public static void runApp() {}\n}\n").unwrap();
        fs::write(dir.join("stats.R"), "calc_beta <- function(x, y) { cov(x, y) / var(x) }\n").unwrap();

        let indexed = index_project_symbols_sync(dir.to_str().unwrap(), 200).unwrap();
        let _ = fs::remove_dir_all(&dir);

        assert!(indexed.iter().any(|s| s.name == "run_backtest" && s.relative_path == "engine.py"));
        assert!(indexed.iter().any(|s| s.name == "Main" && s.relative_path == "Main.java"));
        assert!(indexed.iter().any(|s| s.name == "calc_beta" && s.relative_path == "stats.R"));
    }
}
