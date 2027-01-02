//! Multi-Language `tree-sitter` AST -> Control-Flow Graph (CFG) Extractor.
//!
//! Uses OOP Strategy trait (`LanguageFlowExtractor`) so Python, Rust, TypeScript,
//! TSX, and JavaScript share a unified CFG builder while isolating grammar-specific rules.

use crate::model::{FlowEdge, FlowNode, FlowNodeKind};
use tree_sitter::{Language, Node, Parser};

pub trait LanguageFlowExtractor: Send + Sync {
    fn language_name(&self) -> &'static str;
    fn grammar(&self) -> Language;
    fn is_function_node(&self, kind: &str) -> bool;
    fn is_branch_node(&self, kind: &str) -> bool;
    fn is_loop_node(&self, kind: &str) -> bool;
    fn is_return_node(&self, kind: &str) -> bool;
    fn is_statement_node(&self, kind: &str) -> bool;
}

pub struct PythonFlowExtractor;
impl LanguageFlowExtractor for PythonFlowExtractor {
    fn language_name(&self) -> &'static str {
        "python"
    }
    fn grammar(&self) -> Language {
        tree_sitter_python::LANGUAGE.into()
    }
    fn is_function_node(&self, kind: &str) -> bool {
        matches!(kind, "function_definition" | "decorated_definition")
    }
    fn is_branch_node(&self, kind: &str) -> bool {
        matches!(kind, "if_statement" | "match_statement" | "try_statement")
    }
    fn is_loop_node(&self, kind: &str) -> bool {
        matches!(kind, "for_statement" | "while_statement")
    }
    fn is_return_node(&self, kind: &str) -> bool {
        matches!(kind, "return_statement" | "raise_statement")
    }
    fn is_statement_node(&self, kind: &str) -> bool {
        matches!(
            kind,
            "expression_statement" | "assignment" | "import_statement" | "import_from_statement"
        )
    }
}

pub struct RustFlowExtractor;
impl LanguageFlowExtractor for RustFlowExtractor {
    fn language_name(&self) -> &'static str {
        "rust"
    }
    fn grammar(&self) -> Language {
        tree_sitter_rust::LANGUAGE.into()
    }
    fn is_function_node(&self, kind: &str) -> bool {
        matches!(kind, "function_item")
    }
    fn is_branch_node(&self, kind: &str) -> bool {
        matches!(kind, "if_expression" | "match_expression")
    }
    fn is_loop_node(&self, kind: &str) -> bool {
        matches!(kind, "for_expression" | "while_expression" | "loop_expression")
    }
    fn is_return_node(&self, kind: &str) -> bool {
        matches!(kind, "return_expression")
    }
    fn is_statement_node(&self, kind: &str) -> bool {
        matches!(kind, "let_declaration" | "expression_statement")
    }
}

pub struct JsTsFlowExtractor {
    tsx: bool,
    javascript: bool,
}

impl JsTsFlowExtractor {
    pub fn typescript() -> Self {
        Self {
            tsx: false,
            javascript: false,
        }
    }
    pub fn tsx() -> Self {
        Self {
            tsx: true,
            javascript: false,
        }
    }
    pub fn javascript() -> Self {
        Self {
            tsx: false,
            javascript: true,
        }
    }
}

impl LanguageFlowExtractor for JsTsFlowExtractor {
    fn language_name(&self) -> &'static str {
        if self.javascript {
            "javascript"
        } else if self.tsx {
            "tsx"
        } else {
            "typescript"
        }
    }
    fn grammar(&self) -> Language {
        if self.javascript {
            tree_sitter_javascript::LANGUAGE.into()
        } else if self.tsx {
            tree_sitter_typescript::LANGUAGE_TSX.into()
        } else {
            tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into()
        }
    }
    fn is_function_node(&self, kind: &str) -> bool {
        matches!(
            kind,
            "function_declaration" | "method_definition" | "arrow_function"
        )
    }
    fn is_branch_node(&self, kind: &str) -> bool {
        matches!(kind, "if_statement" | "switch_statement" | "try_statement")
    }
    fn is_loop_node(&self, kind: &str) -> bool {
        matches!(
            kind,
            "for_statement" | "for_in_statement" | "while_statement" | "do_statement"
        )
    }
    fn is_return_node(&self, kind: &str) -> bool {
        matches!(kind, "return_statement" | "throw_statement")
    }
    fn is_statement_node(&self, kind: &str) -> bool {
        matches!(
            kind,
            "lexical_declaration" | "variable_declaration" | "expression_statement"
        )
    }
}

pub fn create_extractor(language: &str) -> Box<dyn LanguageFlowExtractor> {
    match language.trim().to_ascii_lowercase().as_str() {
        "python" | "py" => Box::new(PythonFlowExtractor),
        "rust" | "rs" => Box::new(RustFlowExtractor),
        "tsx" | "jsx" => Box::new(JsTsFlowExtractor::tsx()),
        "javascript" | "js" => Box::new(JsTsFlowExtractor::javascript()),
        _ => Box::new(JsTsFlowExtractor::typescript()),
    }
}

pub struct CfgBuilder<'a> {
    extractor: &'a dyn LanguageFlowExtractor,
    source: &'a [u8],
    nodes: Vec<FlowNode>,
    edges: Vec<FlowEdge>,
    next_id: usize,
    edge_seq: usize,
}

impl<'a> CfgBuilder<'a> {
    pub fn extract(
        extractor: &'a dyn LanguageFlowExtractor,
        source: &'a str,
    ) -> Result<(Vec<FlowNode>, Vec<FlowEdge>), String> {
        let mut parser = Parser::new();
        parser
            .set_language(&extractor.grammar())
            .map_err(|e| format!("Failed to load tree-sitter grammar: {e}"))?;
        let tree = parser
            .parse(source, None)
            .ok_or_else(|| "Tree-sitter failed to parse source".to_string())?;

        let mut builder = Self {
            extractor,
            source: source.as_bytes(),
            nodes: Vec::new(),
            edges: Vec::new(),
            next_id: 1,
            edge_seq: 1,
        };

        let entry_id = builder.push_node(
            "Start".to_string(),
            FlowNodeKind::Entry,
            1,
            1,
            124.0,
            38.0,
        );
        let tails = builder.walk_children(tree.root_node(), vec![entry_id], 0);
        let last_line = (source.lines().count().max(1)) as u32;
        let exit_id = builder.push_node(
            "End".to_string(),
            FlowNodeKind::Exit,
            last_line,
            last_line,
            124.0,
            38.0,
        );
        for t in tails {
            builder.push_edge(t, exit_id.clone(), None, false);
        }
        Ok((builder.nodes, builder.edges))
    }

    fn push_node(
        &mut self,
        label: String,
        kind: FlowNodeKind,
        start_line: u32,
        end_line: u32,
        width: f32,
        height: f32,
    ) -> String {
        let id = format!("n{}", self.next_id);
        self.next_id += 1;
        self.nodes.push(FlowNode {
            id: id.clone(),
            label,
            kind,
            start_line,
            end_line,
            width,
            height,
        });
        id
    }

    fn push_edge(&mut self, source: String, target: String, label: Option<String>, is_back: bool) {
        let id = format!("e{}", self.edge_seq);
        self.edge_seq += 1;
        self.edges.push(FlowEdge {
            id,
            source,
            target,
            label,
            is_back_edge: is_back,
        });
    }

    fn snippet(&self, node: Node<'_>, max_chars: usize) -> String {
        let raw = node
            .utf8_text(self.source)
            .unwrap_or("")
            .lines()
            .next()
            .unwrap_or("")
            .trim();
        let chars: Vec<char> = raw.chars().collect();
        if chars.len() <= max_chars {
            raw.to_string()
        } else {
            let mut s: String = chars[..max_chars.saturating_sub(1)].iter().collect();
            s.push('…');
            s
        }
    }

    fn walk_children(
        &mut self,
        parent: Node<'_>,
        mut incoming: Vec<String>,
        depth: usize,
    ) -> Vec<String> {
        if depth > 14 || self.nodes.len() > 140 {
            return incoming;
        }
        let mut cursor = parent.walk();
        for child in parent.named_children(&mut cursor) {
            if self.nodes.len() > 140 {
                break;
            }
            let kind = child.kind();
            let s_line = (child.start_position().row + 1) as u32;
            let e_line = (child.end_position().row + 1) as u32;

            if self.extractor.is_function_node(kind) {
                let label = self.snippet(child, 32);
                let fn_id = self.push_node(label, FlowNodeKind::Function, s_line, e_line, 210.0, 44.0);
                for prev in incoming {
                    self.push_edge(prev, fn_id.clone(), None, false);
                }
                let body = child
                    .child_by_field_name("body")
                    .or_else(|| child.named_child(child.named_child_count().saturating_sub(1)));
                incoming = if let Some(b) = body {
                    self.walk_children(b, vec![fn_id], depth + 1)
                } else {
                    vec![fn_id]
                };
            } else if self.extractor.is_branch_node(kind) {
                let label = self.snippet(child, 30);
                let br_id = self.push_node(label, FlowNodeKind::Branch, s_line, e_line, 198.0, 46.0);
                for prev in incoming {
                    self.push_edge(prev, br_id.clone(), None, false);
                }
                let mut branch_exits = Vec::new();
                if let Some(cons) = child.child_by_field_name("consequence") {
                    let yes_tails = self.walk_children(cons, vec![br_id.clone()], depth + 1);
                    branch_exits.extend(yes_tails);
                } else {
                    branch_exits.push(br_id.clone());
                }
                if let Some(alt) = child.child_by_field_name("alternative") {
                    let no_tails = self.walk_children(alt, vec![br_id.clone()], depth + 1);
                    branch_exits.extend(no_tails);
                } else {
                    branch_exits.push(br_id);
                }
                incoming = branch_exits;
            } else if self.extractor.is_loop_node(kind) {
                let label = self.snippet(child, 30);
                let loop_id = self.push_node(label, FlowNodeKind::Loop, s_line, e_line, 198.0, 46.0);
                for prev in incoming {
                    self.push_edge(prev, loop_id.clone(), None, false);
                }
                if let Some(body) = child.child_by_field_name("body") {
                    let body_tails = self.walk_children(body, vec![loop_id.clone()], depth + 1);
                    for t in body_tails {
                        if t != loop_id {
                            self.push_edge(t, loop_id.clone(), Some("loop".into()), true);
                        }
                    }
                }
                incoming = vec![loop_id];
            } else if self.extractor.is_return_node(kind) {
                let label = self.snippet(child, 30);
                let ret_id = self.push_node(label, FlowNodeKind::Return, s_line, e_line, 188.0, 40.0);
                for prev in incoming {
                    self.push_edge(prev, ret_id.clone(), None, false);
                }
                incoming = vec![ret_id];
            } else if self.extractor.is_statement_node(kind) {
                let label = self.snippet(child, 32);
                if label.is_empty() {
                    continue;
                }
                let nkind = if label.contains('(') && label.contains(')') {
                    FlowNodeKind::Call
                } else {
                    FlowNodeKind::Statement
                };
                let st_id = self.push_node(label, nkind, s_line, e_line, 192.0, 40.0);
                for prev in incoming {
                    self.push_edge(prev, st_id.clone(), None, false);
                }
                incoming = vec![st_id];
            } else if matches!(kind, "block" | "statement_block" | "module" | "program" | "source_file" | "else_clause") {
                incoming = self.walk_children(child, incoming, depth + 1);
            }
        }
        incoming
    }
}
