use serde::{Deserialize, Serialize};
use std::path::Path;
use tree_sitter::{Language, Node, Parser};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(super) enum SourceLanguage {
    JavaScript,
    TypeScript,
    Tsx,
    Python,
    Rust,
}

impl SourceLanguage {
    pub fn detect(path: &Path) -> Option<Self> {
        Some(
            match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
                "js" | "jsx" | "mjs" | "cjs" => Self::JavaScript,
                "ts" | "mts" | "cts" => Self::TypeScript,
                "tsx" => Self::Tsx,
                "py" | "pyi" => Self::Python,
                "rs" => Self::Rust,
                _ => return None,
            },
        )
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::JavaScript => "JavaScript",
            Self::TypeScript => "TypeScript",
            Self::Tsx => "TSX",
            Self::Python => "Python",
            Self::Rust => "Rust",
        }
    }

    fn grammar(self) -> Language {
        match self {
            Self::JavaScript => tree_sitter_javascript::LANGUAGE.into(),
            Self::TypeScript => tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(),
            Self::Tsx => tree_sitter_typescript::LANGUAGE_TSX.into(),
            Self::Python => tree_sitter_python::LANGUAGE.into(),
            Self::Rust => tree_sitter_rust::LANGUAGE.into(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(super) struct Definition {
    pub name: String,
    pub kind: String,
    pub line: usize,
    pub end_line: usize,
    pub parent: Option<usize>,
    pub exported_as: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(super) struct Binding {
    pub name: String,
    pub alias: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(super) struct Import {
    pub specifier: String,
    pub line: usize,
    pub bindings: Vec<Binding>,
    pub reexport: bool,
    pub module_decl: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(super) struct CallSite {
    pub target: String,
    pub line: usize,
    pub owner: Option<usize>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(super) struct ParsedFile {
    pub definitions: Vec<Definition>,
    pub imports: Vec<Import>,
    pub calls: Vec<CallSite>,
    pub lines: usize,
    pub syntax_errors: bool,
    pub truncated: bool,
}

fn text<'a>(node: Node<'_>, code: &'a str) -> &'a str {
    node.utf8_text(code.as_bytes()).unwrap_or_default()
}

fn children(node: Node<'_>) -> Vec<Node<'_>> {
    let mut cursor = node.walk();
    node.named_children(&mut cursor).collect()
}

fn source_string(node: Node<'_>, code: &str) -> Option<String> {
    let value = text(node, code);
    if value.len() < 2 || !matches!(value.as_bytes()[0], b'\'' | b'"') {
        return None;
    }
    let inner = value.get(1..value.len() - 1)?;
    (!inner.is_empty() && inner.len() < 512 && !inner.contains('\\')).then(|| inner.to_owned())
}

fn line(node: Node<'_>) -> usize {
    node.start_position().row + 1
}

fn binding(name: &str, alias: &str) -> Binding {
    Binding {
        name: name.to_owned(),
        alias: alias.to_owned(),
    }
}

fn definition(
    node: Node<'_>,
    code: &str,
    language: SourceLanguage,
    parent: Option<usize>,
) -> Option<Definition> {
    let kind = match node.kind() {
        "function_declaration"
        | "generator_function_declaration"
        | "function_definition"
        | "function_item"
        | "function_signature_item" => "function",
        "method_definition" => "method",
        "class_declaration" | "abstract_class_declaration" | "class_definition" => "class",
        "interface_declaration" | "trait_item" => "interface",
        "enum_declaration" | "enum_item" => "enum",
        "type_alias_declaration" | "type_item" => "type",
        "struct_item" | "union_item" => "struct",
        "impl_item" => "implementation",
        "variable_declarator"
            if node.child_by_field_name("value").is_some_and(|value| {
                matches!(
                    value.kind(),
                    "arrow_function" | "function_expression" | "generator_function"
                )
            }) =>
        {
            "function"
        }
        _ => return None,
    };
    let is_default = matches!(
        language,
        SourceLanguage::JavaScript | SourceLanguage::TypeScript | SourceLanguage::Tsx
    ) && node.parent().is_some_and(|parent| {
        parent.kind() == "export_statement"
            && children(parent).iter().any(|_| {
                text(parent, code)
                    .trim_start()
                    .starts_with("export default")
            })
    });
    let name = node
        .child_by_field_name(if kind == "implementation" {
            "type"
        } else {
            "name"
        })
        .map(|name| text(name, code))
        .or_else(|| is_default.then_some("default"))?;
    if name.is_empty() || name.len() > 200 || name.contains('\n') {
        return None;
    }
    Some(Definition {
        name: name.to_owned(),
        kind: kind.to_owned(),
        line: line(node),
        end_line: node.end_position().row + 1,
        parent,
        exported_as: is_default.then(|| "default".to_owned()),
    })
}

fn js_import(node: Node<'_>, code: &str) -> Option<Import> {
    let specifier = source_string(node.child_by_field_name("source")?, code)?;
    let reexport = node.kind() == "export_statement";
    let mut bindings = Vec::new();
    let mut todo = children(node);
    while let Some(part) = todo.pop() {
        match part.kind() {
            "import_clause" | "named_imports" | "export_clause" => todo.extend(children(part)),
            "namespace_import" | "namespace_export" => {
                if let Some(alias) = children(part).last() {
                    bindings.push(binding("*", text(*alias, code)));
                }
            }
            "import_specifier" | "export_specifier" => {
                if let Some(name) = part.child_by_field_name("name") {
                    let alias = part.child_by_field_name("alias").unwrap_or(name);
                    bindings.push(binding(text(name, code), text(alias, code)));
                }
            }
            "identifier" if !reexport => bindings.push(binding("default", text(part, code))),
            _ => {}
        }
    }
    if reexport && bindings.is_empty() && text(node, code).trim_start().starts_with("export *") {
        bindings.push(binding("*", "*"));
    }
    Some(Import {
        specifier,
        line: line(node),
        bindings,
        reexport,
        module_decl: false,
    })
}

fn py_imports(node: Node<'_>, code: &str) -> Vec<Import> {
    let mut imports = Vec::new();
    let module = node.child_by_field_name("module_name");
    let items: Vec<_> = children(node)
        .into_iter()
        .filter(|part| Some(*part) != module)
        .collect();
    let specs: Vec<_> = items
        .into_iter()
        .filter_map(|part| match part.kind() {
            "aliased_import" => Some((
                text(part.child_by_field_name("name")?, code),
                Some(text(part.child_by_field_name("alias")?, code)),
            )),
            "dotted_name" | "wildcard_import" | "identifier" => Some((text(part, code), None)),
            _ => None,
        })
        .collect();
    if let Some(module) = module {
        imports.push(Import {
            specifier: text(module, code)
                .chars()
                .filter(|ch| !ch.is_whitespace())
                .collect(),
            line: line(node),
            bindings: specs
                .into_iter()
                .map(|(name, alias)| binding(name, alias.unwrap_or(name)))
                .collect(),
            reexport: false,
            module_decl: false,
        });
    } else {
        for (name, alias) in specs {
            let first = name.split('.').next().unwrap_or(name);
            imports.push(Import {
                specifier: name.to_owned(),
                line: line(node),
                bindings: vec![binding("*", alias.unwrap_or(first))],
                reexport: false,
                module_decl: false,
            });
        }
    }
    imports
}

fn rust_uses(
    prefix: &str,
    expression: &str,
    line: usize,
    reexport: bool,
    output: &mut Vec<Import>,
    depth: usize,
) {
    if depth > 20 {
        return;
    }
    let expression = expression.trim();
    if let Some((prefix_part, inside)) = expression.split_once('{') {
        let prefix = format!("{prefix}{}", prefix_part.trim());
        let inside = inside.strip_suffix('}').unwrap_or(inside);
        let mut nesting = 0usize;
        let mut start = 0;
        for (index, value) in inside.char_indices() {
            match value {
                '{' => nesting += 1,
                '}' => nesting = nesting.saturating_sub(1),
                ',' if nesting == 0 => {
                    rust_uses(
                        &prefix,
                        &inside[start..index],
                        line,
                        reexport,
                        output,
                        depth + 1,
                    );
                    start = index + 1;
                }
                _ => {}
            }
        }
        rust_uses(&prefix, &inside[start..], line, reexport, output, depth + 1);
        return;
    }
    if expression.is_empty() {
        return;
    }
    let mut parts = expression.split_whitespace();
    let name = parts.next().unwrap_or_default();
    let alias = if parts.next() == Some("as") {
        parts.next()
    } else {
        None
    };
    let specifier = format!("{prefix}{name}");
    let specifier = specifier.strip_suffix("::self").unwrap_or(&specifier);
    let last = specifier.rsplit("::").next().unwrap_or(specifier);
    if !specifier.is_empty() && specifier.len() < 512 {
        output.push(Import {
            specifier: specifier.to_owned(),
            line,
            bindings: vec![binding(last, alias.unwrap_or(last))],
            reexport,
            module_decl: false,
        });
    }
}

fn rust_module(node: Node<'_>, code: &str) -> Option<Import> {
    if node.child_by_field_name("body").is_some() {
        return None;
    }
    let name = text(node.child_by_field_name("name")?, code);
    let explicit = node
        .prev_named_sibling()
        .filter(|part| part.kind() == "attribute_item")
        .and_then(|part| {
            let (head, tail) = text(part, code).split_once('=')?;
            if !head.contains("path") {
                return None;
            }
            let (_, path) = tail.split_once('"')?;
            path.split_once('"').map(|(value, _)| value)
        });
    Some(Import {
        specifier: explicit.unwrap_or(name).to_owned(),
        line: line(node),
        bindings: vec![binding("*", name)],
        reexport: false,
        module_decl: true,
    })
}

fn gather(
    node: Node<'_>,
    code: &str,
    language: SourceLanguage,
    owner: Option<usize>,
    parsed: &mut ParsedFile,
) -> Option<usize> {
    let mut next_owner = owner;
    if let Some(symbol) = definition(node, code, language, owner) {
        if parsed.definitions.len() < 4000 {
            next_owner = Some(parsed.definitions.len());
            parsed.definitions.push(symbol);
        } else {
            parsed.truncated = true;
        }
    }
    if parsed.imports.len() < 3200 {
        match node.kind() {
            "import_statement" if language == SourceLanguage::Python => {
                parsed.imports.extend(py_imports(node, code))
            }
            "import_from_statement" => parsed.imports.extend(py_imports(node, code)),
            "import_statement" | "export_statement" => parsed.imports.extend(js_import(node, code)),
            "use_declaration" => {
                if let Some(argument) = node.child_by_field_name("argument") {
                    let is_public = children(node)
                        .iter()
                        .any(|part| part.kind() == "visibility_modifier");
                    rust_uses(
                        "",
                        text(argument, code),
                        line(node),
                        is_public,
                        &mut parsed.imports,
                        0,
                    );
                }
            }
            "mod_item" => parsed.imports.extend(rust_module(node, code)),
            _ => {}
        }
    } else {
        parsed.truncated = true;
    }
    if matches!(node.kind(), "call_expression" | "call") {
        if let Some(callee) = node.child_by_field_name("function") {
            let target = text(callee, code);
            if matches!(
                language,
                SourceLanguage::JavaScript | SourceLanguage::TypeScript | SourceLanguage::Tsx
            ) && matches!(target, "import" | "require")
            {
                if let Some(specifier) = node.child_by_field_name("arguments").and_then(|args| {
                    children(args)
                        .first()
                        .and_then(|arg| source_string(*arg, code))
                }) {
                    let bindings = node
                        .parent()
                        .filter(|part| part.kind() == "variable_declarator")
                        .and_then(|part| part.child_by_field_name("name"))
                        .filter(|part| part.kind() == "identifier")
                        .map(|part| vec![binding("*", text(part, code))])
                        .unwrap_or_default();
                    if parsed.imports.len() < 3200 {
                        parsed.imports.push(Import {
                            specifier,
                            line: line(node),
                            bindings,
                            reexport: false,
                            module_decl: false,
                        });
                    }
                    return next_owner;
                }
            }
            if parsed.calls.len() < 12_000 {
                let mut target = target.split_whitespace().collect::<String>();
                if target.len() > 240 {
                    target = target.chars().take(100).collect::<String>() + "…";
                }
                parsed.calls.push(CallSite {
                    target,
                    line: line(node),
                    owner,
                });
            } else {
                parsed.truncated = true;
            }
        }
    }
    next_owner
}

pub(super) fn parse_file(language: SourceLanguage, code: &str) -> Result<ParsedFile, String> {
    let mut parser = Parser::new();
    parser
        .set_language(&language.grammar())
        .map_err(|err| err.to_string())?;
    let tree = parser.parse(code, None).ok_or("源码解析未完成。")?;
    let root = tree.root_node();
    let mut result = ParsedFile {
        definitions: Vec::new(),
        imports: Vec::new(),
        calls: Vec::new(),
        lines: code.lines().count().max(1),
        syntax_errors: root.has_error(),
        truncated: false,
    };
    let mut todo = vec![(root, None)];
    let mut processed = 0usize;
    while let Some((node, owner)) = todo.pop() {
        if processed == 160_000 {
            result.truncated = true;
            break;
        }
        processed += 1;
        let owner = gather(node, code, language, owner, &mut result);
        todo.extend(children(node).into_iter().rev().map(|child| (child, owner)));
    }
    Ok(result)
}
