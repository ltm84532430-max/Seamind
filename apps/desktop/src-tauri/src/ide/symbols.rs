use super::workspace_fs::run_blocking;
use serde::Serialize;
use tree_sitter::{Node, Parser};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeSymbolItem {
    pub name: String,
    pub kind: String,
    pub line: usize,
    pub end_line: usize,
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

#[tauri::command]
pub async fn ide_extract_symbols(
    relative_path: String,
    content: String,
) -> Result<Vec<IdeSymbolItem>, String> {
    run_blocking(move || {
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
                if let Some(tree) = parser.parse(&content, None) {
                    collect_python_symbols(tree.root_node(), bytes, None, &mut out);
                }
            }
            "ts" => {
                parser
                    .set_language(&tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into())
                    .map_err(|e| e.to_string())?;
                if let Some(tree) = parser.parse(&content, None) {
                    collect_ts_js_symbols(tree.root_node(), bytes, None, &mut out);
                }
            }
            "tsx" => {
                parser
                    .set_language(&tree_sitter_typescript::LANGUAGE_TSX.into())
                    .map_err(|e| e.to_string())?;
                if let Some(tree) = parser.parse(&content, None) {
                    collect_ts_js_symbols(tree.root_node(), bytes, None, &mut out);
                }
            }
            "js" | "jsx" | "mjs" | "cjs" => {
                parser
                    .set_language(&tree_sitter_javascript::LANGUAGE.into())
                    .map_err(|e| e.to_string())?;
                if let Some(tree) = parser.parse(&content, None) {
                    collect_ts_js_symbols(tree.root_node(), bytes, None, &mut out);
                }
            }
            "rs" => {
                parser
                    .set_language(&tree_sitter_rust::LANGUAGE.into())
                    .map_err(|e| e.to_string())?;
                if let Some(tree) = parser.parse(&content, None) {
                    collect_rust_symbols(tree.root_node(), bytes, None, &mut out);
                }
            }
            _ => {}
        }

        Ok(out)
    })
    .await
}
