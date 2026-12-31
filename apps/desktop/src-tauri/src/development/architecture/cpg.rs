use serde::{Deserialize, Serialize};
use sqlparser::ast::{
    Expr, Query, Select, SelectItem, SetExpr, Statement, TableFactor, TableWithJoins,
};
use sqlparser::dialect::{GenericDialect, PostgreSqlDialect};
use sqlparser::parser::Parser as SqlParser;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::time::Instant;
use tree_sitter::{Language, Node, Parser as TsParser};

/* ==========================================================================
   Seamind Code Logic Intelligence 2.0 — Rust CPG & SQL Lineage Engine
   Deterministic AST + Basic-Block CFG + Def-Use / Mutation DFG + Call Graph
   + SQL Column-Level Lineage (sqlparser-rs), zero LLM latency (<15ms).
   ========================================================================== */

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CpgCellInput {
    pub id: String,
    pub cell_index: usize,
    pub language: String,
    pub source: String,
    #[serde(default)]
    #[allow(dead_code)]
    pub group_id: Option<String>,
    #[serde(default)]
    pub group_title: Option<String>,
    #[serde(default)]
    pub sql_result_var: Option<String>,
    #[serde(default)]
    pub sql_connection_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CpgAnalyzeRequest {
    pub cells: Vec<CpgCellInput>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CpgColumnLink {
    pub source: String,
    pub target: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transform: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CpgDataContract {
    pub reads: Vec<String>,
    pub writes: Vec<String>,
    pub mutates: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub columns: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CpgGroupOutput {
    pub id: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    pub color: String,
    pub suggested_collapsed: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CpgNodeOutput {
    pub id: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_id: Option<String>,
    pub title: String,
    pub summary: String,
    pub language: String,
    pub cell_id: String,
    pub cell_index: usize,
    pub start_line: usize,
    pub end_line: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub symbol_name: Option<String>,
    pub evidence: String,
    pub inputs: Vec<String>,
    pub outputs: Vec<String>,
    pub mutates: Vec<String>,
    pub data_contract: CpgDataContract,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub column_lineage: Vec<CpgColumnLink>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CpgEdgeOutput {
    pub id: String,
    pub source_node_id: String,
    pub target_node_id: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub contract_note: Option<String>,
    pub evidence: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub column_links: Vec<CpgColumnLink>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CpgAnalyzeResponse {
    pub engine: String,
    pub duration_ms: f64,
    pub groups: Vec<CpgGroupOutput>,
    pub nodes: Vec<CpgNodeOutput>,
    pub edges: Vec<CpgEdgeOutput>,
}

const GROUP_COLORS: &[&str] = &[
    "#2d7a5e", "#3b7ea1", "#4f66b8", "#b87025", "#7a5ca8", "#1b8a85",
];

const PY_BUILTINS: &[&str] = &[
    "abs", "all", "any", "bool", "bytes", "callable", "chr", "dict", "dir", "divmod",
    "enumerate", "eval", "exec", "filter", "float", "format", "frozenset", "getattr",
    "globals", "hasattr", "hash", "hex", "id", "input", "int", "isinstance", "issubclass",
    "iter", "len", "list", "locals", "map", "max", "min", "next", "object", "oct", "open",
    "ord", "pow", "print", "range", "repr", "reversed", "round", "set", "setattr", "slice",
    "sorted", "str", "sum", "super", "tuple", "type", "vars", "zip", "True", "False", "None",
    "Exception", "ValueError", "TypeError", "KeyError", "RuntimeError", "IndexError",
    "self", "cls", "pd", "np", "plt", "sns", "os", "sys", "re", "json", "math", "time",
    "datetime", "pathlib", "Path", "sm_load", "sm_save", "sm_sql", "sm_db_query",
    "sm_db_to_bus", "sm_plot", "sm_table", "display", "sm_param", "sm_form", "sm_files",
];

fn truncate_chars(text: &str, max_chars: usize) -> String {
    let single: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut out = String::new();
    for (idx, ch) in single.chars().enumerate() {
        if idx >= max_chars {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

fn dedup_vec(items: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            continue;
        }
        if seen.insert(trimmed.to_owned()) {
            out.push(trimmed.to_owned());
        }
    }
    out
}

fn node_text<'a>(node: Node<'_>, code: &'a str) -> &'a str {
    node.utf8_text(code.as_bytes()).unwrap_or_default()
}

fn named_children(node: Node<'_>) -> Vec<Node<'_>> {
    let mut cursor = node.walk();
    node.named_children(&mut cursor).collect()
}

fn start_line(node: Node<'_>) -> usize {
    node.start_position().row + 1
}

fn end_line(node: Node<'_>) -> usize {
    node.end_position().row + 1
}

struct BuildContext {
    groups: Vec<CpgGroupOutput>,
    nodes: Vec<CpgNodeOutput>,
    edges: Vec<CpgEdgeOutput>,
    edge_dedup: HashSet<(String, String, String, String)>,
    bus_producers: HashMap<String, String>,
    global_var_producers: HashMap<String, String>,
    global_fn_defs: HashMap<String, String>,
    node_seq: usize,
    edge_seq: usize,
}

impl BuildContext {
    fn new() -> Self {
        Self {
            groups: Vec::new(),
            nodes: Vec::new(),
            edges: Vec::new(),
            edge_dedup: HashSet::new(),
            bus_producers: HashMap::new(),
            global_var_producers: HashMap::new(),
            global_fn_defs: HashMap::new(),
            node_seq: 0,
            edge_seq: 0,
        }
    }

    fn next_node_id(&mut self, prefix: &str) -> String {
        self.node_seq += 1;
        format!("{prefix}-{}", self.node_seq)
    }

    fn push_edge(
        &mut self,
        source_node_id: &str,
        target_node_id: &str,
        kind: &str,
        label: Option<String>,
        contract_note: Option<String>,
        column_links: Vec<CpgColumnLink>,
    ) {
        if source_node_id == target_node_id {
            return;
        }
        let key = (
            source_node_id.to_owned(),
            target_node_id.to_owned(),
            kind.to_owned(),
            label.clone().unwrap_or_default(),
        );
        if !self.edge_dedup.insert(key) {
            return;
        }
        self.edge_seq += 1;
        self.edges.push(CpgEdgeOutput {
            id: format!("cpg-e-{}", self.edge_seq),
            source_node_id: source_node_id.to_owned(),
            target_node_id: target_node_id.to_owned(),
            kind: kind.to_owned(),
            label,
            contract_note,
            evidence: "static_ast".to_owned(),
            column_links,
        });
    }
}

/* ==========================================================================
   1. Python Tree-Sitter CPG Extractor (AST + CFG + DFG + Mutation Coalescing)
   ========================================================================== */

#[derive(Clone, Debug)]
struct PyStmtFacts {
    kind: String,
    title: String,
    summary: String,
    start_line: usize,
    end_line: usize,
    symbol_name: Option<String>,
    reads: Vec<String>,
    writes: Vec<String>,
    mutates: Vec<String>,
    calls: Vec<String>,
    bus_reads: Vec<String>,
    bus_writes: Vec<String>,
    coalesce_bucket: Option<String>,
    has_else_branch: bool,
    has_exception_handler: bool,
}

fn is_py_builtin(name: &str, imported_aliases: &HashSet<String>) -> bool {
    PY_BUILTINS.contains(&name) || imported_aliases.contains(name)
}

fn extract_py_string_literal(node: Node<'_>, code: &str) -> Option<String> {
    let raw = node_text(node, code).trim();
    let stripped = raw.trim_start_matches(['r', 'R', 'f', 'F', 'u', 'U', 'b', 'B']);
    if stripped.len() >= 2 {
        let bytes = stripped.as_bytes();
        if (bytes[0] == b'"' && bytes[stripped.len() - 1] == b'"')
            || (bytes[0] == b'\'' && bytes[stripped.len() - 1] == b'\'')
        {
            return Some(stripped[1..stripped.len() - 1].to_owned());
        }
    }
    None
}

fn root_identifier_of_expr<'a>(mut node: Node<'a>, code: &'a str) -> Option<String> {
    loop {
        match node.kind() {
            "identifier" => return Some(node_text(node, code).to_owned()),
            "subscript" => {
                node = node.child_by_field_name("value")?;
            }
            "attribute" => {
                node = node.child_by_field_name("object")?;
            }
            "parenthesized_expression" => {
                node = named_children(node).into_iter().next()?;
            }
            _ => return None,
        }
    }
}

fn collect_py_lhs_targets(
    lhs: Node<'_>,
    code: &str,
    writes: &mut Vec<String>,
    mutates: &mut Vec<String>,
    mutation_keys: &mut Vec<String>,
) {
    match lhs.kind() {
        "identifier" => {
            writes.push(node_text(lhs, code).to_owned());
        }
        "pattern_list" | "tuple_pattern" | "list_pattern" => {
            for child in named_children(lhs) {
                collect_py_lhs_targets(child, code, writes, mutates, mutation_keys);
            }
        }
        "subscript" => {
            if let Some(root) = root_identifier_of_expr(lhs, code) {
                mutates.push(root.clone());
                if let Some(sub) = lhs.child_by_field_name("subscript") {
                    let key = extract_py_string_literal(sub, code)
                        .unwrap_or_else(|| truncate_chars(node_text(sub, code), 24));
                    mutation_keys.push(format!("{root}[{key}]"));
                } else {
                    mutation_keys.push(root);
                }
            }
        }
        "attribute" => {
            if let Some(root) = root_identifier_of_expr(lhs, code) {
                mutates.push(root.clone());
                let attr = lhs
                    .child_by_field_name("attribute")
                    .map(|n| node_text(n, code))
                    .unwrap_or_default();
                if !attr.is_empty() {
                    mutation_keys.push(format!("{root}.{attr}"));
                }
            }
        }
        _ => {}
    }
}

fn collect_py_reads_and_calls(
    node: Node<'_>,
    code: &str,
    imported_aliases: &HashSet<String>,
    reads: &mut Vec<String>,
    calls: &mut Vec<String>,
    bus_reads: &mut Vec<String>,
    bus_writes: &mut Vec<String>,
) {
    match node.kind() {
        "call" => {
            if let Some(func) = node.child_by_field_name("function") {
                let fn_text = node_text(func, code).trim();
                let short_fn = fn_text.rsplit('.').next().unwrap_or(fn_text);
                if !short_fn.is_empty() {
                    calls.push(fn_text.to_owned());
                }
                // Detect Seamind DataBus sm_load("key") / sm_save("key", val)
                if short_fn == "sm_load" || short_fn == "sm_save" {
                    if let Some(args) = node.child_by_field_name("arguments") {
                        if let Some(first_arg) = named_children(args).into_iter().next() {
                            if let Some(key) = extract_py_string_literal(first_arg, code) {
                                if short_fn == "sm_load" {
                                    bus_reads.push(key);
                                } else {
                                    bus_writes.push(key);
                                }
                            }
                        }
                    }
                }
                // Receiver object of method call (e.g. world.dropna(...) reads `world`)
                if func.kind() == "attribute" {
                    if let Some(obj) = func.child_by_field_name("object") {
                        collect_py_reads_and_calls(
                            obj,
                            code,
                            imported_aliases,
                            reads,
                            calls,
                            bus_reads,
                            bus_writes,
                        );
                    }
                }
            }
            if let Some(args) = node.child_by_field_name("arguments") {
                for child in named_children(args) {
                    if child.kind() == "keyword_argument" {
                        if let Some(val) = child.child_by_field_name("value") {
                            collect_py_reads_and_calls(
                                val,
                                code,
                                imported_aliases,
                                reads,
                                calls,
                                bus_reads,
                                bus_writes,
                            );
                        }
                    } else {
                        collect_py_reads_and_calls(
                            child,
                            code,
                            imported_aliases,
                            reads,
                            calls,
                            bus_reads,
                            bus_writes,
                        );
                    }
                }
            }
            return;
        }
        "attribute" => {
            if let Some(obj) = node.child_by_field_name("object") {
                collect_py_reads_and_calls(
                    obj,
                    code,
                    imported_aliases,
                    reads,
                    calls,
                    bus_reads,
                    bus_writes,
                );
            }
            return;
        }
        "identifier" => {
            let name = node_text(node, code);
            if !is_py_builtin(name, imported_aliases) {
                reads.push(name.to_owned());
            }
            return;
        }
        "assignment" => {
            if let Some(rhs) = node.child_by_field_name("right") {
                collect_py_reads_and_calls(
                    rhs,
                    code,
                    imported_aliases,
                    reads,
                    calls,
                    bus_reads,
                    bus_writes,
                );
            }
            // Subscript index on LHS may also read variables (e.g. arr[idx] = 1)
            if let Some(lhs) = node.child_by_field_name("left") {
                if lhs.kind() == "subscript" {
                    if let Some(sub) = lhs.child_by_field_name("subscript") {
                        collect_py_reads_and_calls(
                            sub,
                            code,
                            imported_aliases,
                            reads,
                            calls,
                            bus_reads,
                            bus_writes,
                        );
                    }
                }
            }
            return;
        }
        _ => {}
    }

    for child in named_children(node) {
        collect_py_reads_and_calls(
            child,
            code,
            imported_aliases,
            reads,
            calls,
            bus_reads,
            bus_writes,
        );
    }
}

fn is_py_source_call(call: &str) -> bool {
    let lower = call.to_ascii_lowercase();
    let short = lower.rsplit('.').next().unwrap_or(&lower);
    matches!(
        short,
        "read_csv"
            | "read_parquet"
            | "read_excel"
            | "read_json"
            | "read_sql"
            | "read_sql_query"
            | "read_feather"
            | "read_table"
            | "sm_db_query"
            | "sm_db_to_bus"
            | "sm_sql"
            | "urlopen"
            | "get"
    ) || lower.ends_with(".read_csv")
        || lower.ends_with(".read_parquet")
        || lower.ends_with(".read_excel")
        || lower.ends_with(".read_sql")
}

fn is_py_plot_call(call: &str) -> bool {
    let lower = call.to_ascii_lowercase();
    lower.starts_with("plt.")
        || lower.starts_with("ax.")
        || lower.starts_with("fig.")
        || lower.starts_with("sns.")
        || matches!(
            lower.as_str(),
            "sm_plot" | "sm_candlestick" | "sm_heatmap" | "sm_show_image"
        )
}

fn is_py_sink_call(call: &str) -> bool {
    if is_py_plot_call(call) {
        return true;
    }
    let lower = call.to_ascii_lowercase();
    let short = lower.rsplit('.').next().unwrap_or(&lower);
    matches!(
        short,
        "savefig" | "show" | "to_csv" | "to_parquet" | "to_excel" | "to_json" | "display" | "print"
    )
}

fn is_py_rc_config(node: Node<'_>, code: &str) -> bool {
    let text = node_text(node, code).trim();
    text.starts_with("plt.rcParams") || text.starts_with("matplotlib.rcParams")
}

fn collect_py_imports(root: Node<'_>, code: &str) -> HashSet<String> {
    let mut aliases = HashSet::new();
    for stmt in named_children(root) {
        match stmt.kind() {
            "import_statement" => {
                for child in named_children(stmt) {
                    if child.kind() == "aliased_import" {
                        if let Some(alias) = child.child_by_field_name("alias") {
                            aliases.insert(node_text(alias, code).to_owned());
                        }
                    } else if child.kind() == "dotted_name" {
                        let first = node_text(child, code).split('.').next().unwrap_or_default();
                        if !first.is_empty() {
                            aliases.insert(first.to_owned());
                        }
                    }
                }
            }
            "import_from_statement" => {
                let mut seen_import = false;
                let mut cursor = stmt.walk();
                for child in stmt.children(&mut cursor) {
                    if !child.is_named() && node_text(child, code) == "import" {
                        seen_import = true;
                        continue;
                    }
                    if !seen_import || !child.is_named() {
                        continue;
                    }
                    if child.kind() == "aliased_import" {
                        if let Some(alias) = child.child_by_field_name("alias") {
                            aliases.insert(node_text(alias, code).to_owned());
                        }
                    } else if child.kind() == "dotted_name" || child.kind() == "identifier" {
                        let last = node_text(child, code).rsplit('.').next().unwrap_or_default();
                        if !last.is_empty() {
                            aliases.insert(last.to_owned());
                        }
                    }
                }
            }
            _ => {}
        }
    }
    aliases
}

fn analyze_py_statement(
    stmt: Node<'_>,
    code: &str,
    imported_aliases: &HashSet<String>,
) -> Option<PyStmtFacts> {
    let kind = stmt.kind();
    if matches!(
        kind,
        "comment" | "import_statement" | "import_from_statement" | "pass_statement"
    ) {
        return None;
    }

    // Unwrap decorated function/class
    let effective = if kind == "decorated_definition" {
        stmt.child_by_field_name("definition").unwrap_or(stmt)
    } else {
        stmt
    };

    if is_py_rc_config(effective, code) {
        return None;
    }

    let sl = start_line(stmt);
    let el = end_line(stmt);

    match effective.kind() {
        "function_definition" => {
            let name = effective
                .child_by_field_name("name")
                .map(|n| node_text(n, code).to_owned())
                .unwrap_or_else(|| "anonymous".to_owned());
            let mut params = Vec::new();
            if let Some(p_node) = effective.child_by_field_name("parameters") {
                for p in named_children(p_node) {
                    let pname = match p.kind() {
                        "identifier" => Some(node_text(p, code).to_owned()),
                        "typed_parameter" | "default_parameter" | "typed_default_parameter" => p
                            .child_by_field_name("name")
                            .or_else(|| named_children(p).into_iter().next())
                            .map(|n| node_text(n, code).to_owned()),
                        _ => None,
                    };
                    if let Some(pn) = pname {
                        if pn != "self" && pn != "cls" {
                            params.push(pn);
                        }
                    }
                }
            }
            let mut reads = Vec::new();
            let mut calls = Vec::new();
            let mut bus_reads = Vec::new();
            let mut bus_writes = Vec::new();
            let mut mutates = Vec::new();
            let mut writes = vec![name.clone()];
            if let Some(body) = effective.child_by_field_name("body") {
                collect_py_reads_and_calls(
                    body,
                    code,
                    imported_aliases,
                    &mut reads,
                    &mut calls,
                    &mut bus_reads,
                    &mut bus_writes,
                );
                // Detect parameter mutations inside function body (e.g. df['margin'] = ...)
                let mut stack = vec![body];
                let mut mkeys = Vec::new();
                while let Some(cur) = stack.pop() {
                    if cur.kind() == "assignment" {
                        if let Some(lhs) = cur.child_by_field_name("left") {
                            if lhs.kind() == "subscript" || lhs.kind() == "attribute" {
                                collect_py_lhs_targets(lhs, code, &mut writes, &mut mutates, &mut mkeys);
                            }
                        }
                    }
                    for ch in named_children(cur) {
                        stack.push(ch);
                    }
                }
            }
            let param_set: HashSet<String> = params.iter().cloned().collect();
            let external_reads = dedup_vec(
                reads
                    .into_iter()
                    .filter(|r| !param_set.contains(r) && r != &name)
                    .collect(),
            );
            let mut inputs = params.clone();
            inputs.extend(external_reads);
            let sig = format!("def {name}({})", params.join(", "));
            Some(PyStmtFacts {
                kind: "function".to_owned(),
                title: format!("函数 {name}()"),
                summary: truncate_chars(&sig, 72),
                start_line: sl,
                end_line: el,
                symbol_name: Some(name),
                reads: dedup_vec(inputs),
                writes: dedup_vec(writes),
                mutates: dedup_vec(mutates),
                calls: dedup_vec(calls),
                bus_reads: dedup_vec(bus_reads),
                bus_writes: dedup_vec(bus_writes),
                coalesce_bucket: None,
                has_else_branch: false,
                has_exception_handler: false,
            })
        }
        "class_definition" => {
            let name = effective
                .child_by_field_name("name")
                .map(|n| node_text(n, code).to_owned())
                .unwrap_or_else(|| "Class".to_owned());
            let mut reads = Vec::new();
            let mut calls = Vec::new();
            let mut bus_reads = Vec::new();
            let mut bus_writes = Vec::new();
            collect_py_reads_and_calls(
                effective,
                code,
                imported_aliases,
                &mut reads,
                &mut calls,
                &mut bus_reads,
                &mut bus_writes,
            );
            Some(PyStmtFacts {
                kind: "function".to_owned(),
                title: format!("类定义 {name}"),
                summary: format!("class {name}"),
                start_line: sl,
                end_line: el,
                symbol_name: Some(name.clone()),
                reads: dedup_vec(reads),
                writes: vec![name],
                mutates: Vec::new(),
                calls: dedup_vec(calls),
                bus_reads: dedup_vec(bus_reads),
                bus_writes: dedup_vec(bus_writes),
                coalesce_bucket: None,
                has_else_branch: false,
                has_exception_handler: false,
            })
        }
        "if_statement" => {
            let cond = effective
                .child_by_field_name("condition")
                .map(|c| truncate_chars(node_text(c, code), 48))
                .unwrap_or_else(|| "条件判断".to_owned());
            let mut reads = Vec::new();
            let mut writes = Vec::new();
            let mut mutates = Vec::new();
            let mut mkeys = Vec::new();
            let mut calls = Vec::new();
            let mut bus_reads = Vec::new();
            let mut bus_writes = Vec::new();
            collect_py_reads_and_calls(
                effective,
                code,
                imported_aliases,
                &mut reads,
                &mut calls,
                &mut bus_reads,
                &mut bus_writes,
            );
            // Collect writes/mutates inside consequence/alternative
            let mut stack = vec![effective];
            while let Some(cur) = stack.pop() {
                if cur.kind() == "assignment" {
                    if let Some(lhs) = cur.child_by_field_name("left") {
                        collect_py_lhs_targets(lhs, code, &mut writes, &mut mutates, &mut mkeys);
                    }
                }
                for ch in named_children(cur) {
                    stack.push(ch);
                }
            }
            let has_source = calls.iter().any(|c| is_py_source_call(c));
            let is_cache_guard = cond.contains("not in dir()")
                || cond.contains("not in globals()")
                || cond.contains("is None");
            let has_else = named_children(effective)
                .iter()
                .any(|c| c.kind() == "else_clause" || c.kind() == "elif_clause");
            let node_kind = if has_source && is_cache_guard {
                "guard"
            } else if has_source {
                "source"
            } else {
                "branch"
            };
            let title = if has_source && is_cache_guard {
                if let Some(w) = writes.first() {
                    format!("缓存守卫与数据加载 · {w}")
                } else {
                    "缓存守卫与数据加载".to_owned()
                }
            } else {
                format!("条件分支: {cond}")
            };
            let write_set: HashSet<String> = writes.iter().cloned().collect();
            let clean_reads = dedup_vec(
                reads
                    .into_iter()
                    .filter(|r| !write_set.contains(r) || mutates.contains(r))
                    .collect(),
            );
            Some(PyStmtFacts {
                kind: node_kind.to_owned(),
                title: truncate_chars(&title, 44),
                summary: truncate_chars(&format!("if {cond}"), 72),
                start_line: sl,
                end_line: el,
                symbol_name: writes.first().cloned(),
                reads: clean_reads,
                writes: dedup_vec(writes),
                mutates: dedup_vec(mutates),
                calls: dedup_vec(calls),
                bus_reads: dedup_vec(bus_reads),
                bus_writes: dedup_vec(bus_writes),
                coalesce_bucket: None,
                has_else_branch: has_else,
                has_exception_handler: false,
            })
        }
        "for_statement" | "while_statement" => {
            let header = truncate_chars(
                node_text(effective, code).lines().next().unwrap_or("循环迭代"),
                56,
            );
            let mut reads = Vec::new();
            let mut writes = Vec::new();
            let mut mutates = Vec::new();
            let mut mkeys = Vec::new();
            let mut calls = Vec::new();
            let mut bus_reads = Vec::new();
            let mut bus_writes = Vec::new();
            let mut loop_vars = HashSet::new();
            if let Some(left) = effective.child_by_field_name("left") {
                let mut l_writes = Vec::new();
                collect_py_lhs_targets(left, code, &mut l_writes, &mut mutates, &mut mkeys);
                for lv in l_writes {
                    loop_vars.insert(lv);
                }
            }
            collect_py_reads_and_calls(
                effective,
                code,
                imported_aliases,
                &mut reads,
                &mut calls,
                &mut bus_reads,
                &mut bus_writes,
            );
            if let Some(body) = effective.child_by_field_name("body") {
                let mut stack = vec![body];
                while let Some(cur) = stack.pop() {
                    if cur.kind() == "assignment" {
                        if let Some(lhs) = cur.child_by_field_name("left") {
                            collect_py_lhs_targets(lhs, code, &mut writes, &mut mutates, &mut mkeys);
                        }
                    }
                    for ch in named_children(cur) {
                        stack.push(ch);
                    }
                }
            }
            let clean_reads = dedup_vec(
                reads
                    .into_iter()
                    .filter(|r| !loop_vars.contains(r))
                    .collect(),
            );
            let is_plot_loop = !calls.is_empty() && calls.iter().all(|c| is_py_plot_call(c));
            Some(PyStmtFacts {
                kind: "loop".to_owned(),
                title: if is_plot_loop {
                    "循环批量图层标注".to_owned()
                } else {
                    format!("循环迭代 · {}", truncate_chars(&header, 32))
                },
                summary: header,
                start_line: sl,
                end_line: el,
                symbol_name: None,
                reads: clean_reads,
                writes: dedup_vec(writes),
                mutates: dedup_vec(mutates),
                calls: dedup_vec(calls),
                bus_reads: dedup_vec(bus_reads),
                bus_writes: dedup_vec(bus_writes),
                coalesce_bucket: None,
                has_else_branch: false,
                has_exception_handler: false,
            })
        }
        "try_statement" => {
            let mut reads = Vec::new();
            let mut writes = Vec::new();
            let mut mutates = Vec::new();
            let mut mkeys = Vec::new();
            let mut calls = Vec::new();
            let mut bus_reads = Vec::new();
            let mut bus_writes = Vec::new();
            collect_py_reads_and_calls(
                effective,
                code,
                imported_aliases,
                &mut reads,
                &mut calls,
                &mut bus_reads,
                &mut bus_writes,
            );
            let mut stack = vec![effective];
            while let Some(cur) = stack.pop() {
                if cur.kind() == "assignment" {
                    if let Some(lhs) = cur.child_by_field_name("left") {
                        collect_py_lhs_targets(lhs, code, &mut writes, &mut mutates, &mut mkeys);
                    }
                }
                for ch in named_children(cur) {
                    stack.push(ch);
                }
            }
            Some(PyStmtFacts {
                kind: "guard".to_owned(),
                title: "异常防护边界 (try/except)".to_owned(),
                summary: truncate_chars(node_text(effective, code), 72),
                start_line: sl,
                end_line: el,
                symbol_name: writes.first().cloned(),
                reads: dedup_vec(reads),
                writes: dedup_vec(writes),
                mutates: dedup_vec(mutates),
                calls: dedup_vec(calls),
                bus_reads: dedup_vec(bus_reads),
                bus_writes: dedup_vec(bus_writes),
                coalesce_bucket: None,
                has_else_branch: false,
                has_exception_handler: true,
            })
        }
        "expression_statement" => {
            let expr = named_children(effective).into_iter().next()?;
            // Skip bare docstring string literals
            if expr.kind() == "string" {
                return None;
            }
            let mut reads = Vec::new();
            let mut writes = Vec::new();
            let mut mutates = Vec::new();
            let mut mkeys = Vec::new();
            let mut calls = Vec::new();
            let mut bus_reads = Vec::new();
            let mut bus_writes = Vec::new();

            if expr.kind() == "assignment" || expr.kind() == "augmented_assignment" {
                if let Some(lhs) = expr.child_by_field_name("left") {
                    collect_py_lhs_targets(lhs, code, &mut writes, &mut mutates, &mut mkeys);
                }
                if let Some(rhs) = expr.child_by_field_name("right") {
                    collect_py_reads_and_calls(
                        rhs,
                        code,
                        imported_aliases,
                        &mut reads,
                        &mut calls,
                        &mut bus_reads,
                        &mut bus_writes,
                    );
                }
                if expr.kind() == "augmented_assignment" {
                    for w in &writes {
                        mutates.push(w.clone());
                    }
                }
            } else {
                collect_py_reads_and_calls(
                    expr,
                    code,
                    imported_aliases,
                    &mut reads,
                    &mut calls,
                    &mut bus_reads,
                    &mut bus_writes,
                );
            }

            let raw_preview = truncate_chars(node_text(expr, code), 74);
            let is_bus = !bus_reads.is_empty() || !bus_writes.is_empty();
            let is_source = calls.iter().any(|c| is_py_source_call(c));
            let is_plot = calls.iter().any(|c| is_py_plot_call(c));
            let is_sink = calls.iter().any(|c| is_py_sink_call(c));

            let (node_kind, title, coalesce_bucket) = if is_bus {
                let bus_name = bus_writes
                    .first()
                    .or_else(|| bus_reads.first())
                    .cloned()
                    .unwrap_or_else(|| "bus".to_owned());
                let title = if !bus_writes.is_empty() {
                    format!("写入共享总线 · {bus_name}")
                } else {
                    format!("读取共享总线 · {bus_name}")
                };
                ("bus", title, None)
            } else if is_source {
                let target = writes.first().cloned().unwrap_or_else(|| "外部数据".to_owned());
                ("source", format!("外部数据加载 · {target}"), None)
            } else if is_plot && writes.is_empty() {
                ("sink", format!("图表绘制 · {}", calls.first().cloned().unwrap_or_default()), Some("plot_chain".to_owned()))
            } else if is_plot && !writes.is_empty() {
                ("sink", format!("画布初始化 · {}", writes.join(", ")), Some("plot_chain".to_owned()))
            } else if is_sink && writes.is_empty() {
                ("sink", format!("结果输出 · {}", calls.first().cloned().unwrap_or_default()), Some("sink_chain".to_owned()))
            } else if !mutates.is_empty() && writes.is_empty() {
                let target = mutates[0].clone();
                let label = mkeys.first().cloned().unwrap_or_else(|| target.clone());
                (
                    "transform",
                    format!("字段衍生与更新 · {label}"),
                    Some(format!("mutate:{target}")),
                )
            } else if !writes.is_empty() {
                (
                    "transform",
                    format!("数据计算 · {}", writes.join(", ")),
                    None,
                )
            } else if !calls.is_empty() {
                ("transform", format!("调用 {}", calls[0]), None)
            } else {
                return None;
            };

            let mut outputs = dedup_vec(writes);
            outputs.extend(dedup_vec(mkeys));
            outputs = dedup_vec(outputs);
            let mutates = dedup_vec(mutates);
            let reads = dedup_vec(reads);

            Some(PyStmtFacts {
                kind: node_kind.to_owned(),
                title: truncate_chars(&title, 44),
                summary: raw_preview,
                start_line: sl,
                end_line: el,
                symbol_name: outputs.first().or_else(|| mutates.first()).cloned(),
                reads,
                writes: outputs,
                mutates,
                calls: dedup_vec(calls),
                bus_reads: dedup_vec(bus_reads),
                bus_writes: dedup_vec(bus_writes),
                coalesce_bucket,
                has_else_branch: false,
                has_exception_handler: false,
            })
        }
        _ => None,
    }
}

/// Coalesces consecutive homogeneous Python statements (e.g., 4x `world["col"] = ...`
/// or 6x `ax.plot/axvline/scatter`) into single clean Basic Blocks so large scripts
/// stay crisp and readable instead of exploding vertically.
fn coalesce_py_statements(stmts: Vec<PyStmtFacts>) -> Vec<PyStmtFacts> {
    let mut out: Vec<PyStmtFacts> = Vec::new();
    let mut run_counts: Vec<usize> = Vec::new();

    for stmt in stmts {
        let can_merge = match (out.last(), &stmt.coalesce_bucket) {
            (Some(prev), Some(bucket)) => {
                prev.coalesce_bucket.as_deref() == Some(bucket.as_str())
                    && stmt.start_line <= prev.end_line + 3
            }
            _ => false,
        };

        if can_merge {
            let prev = out.last_mut().unwrap();
            let count = run_counts.last_mut().unwrap();
            *count += 1;
            prev.end_line = prev.end_line.max(stmt.end_line);
            prev.reads.extend(stmt.reads);
            prev.reads = dedup_vec(std::mem::take(&mut prev.reads));
            prev.writes.extend(stmt.writes);
            prev.writes = dedup_vec(std::mem::take(&mut prev.writes));
            prev.mutates.extend(stmt.mutates);
            prev.mutates = dedup_vec(std::mem::take(&mut prev.mutates));
            prev.calls.extend(stmt.calls);
            prev.calls = dedup_vec(std::mem::take(&mut prev.calls));
            prev.bus_reads.extend(stmt.bus_reads);
            prev.bus_reads = dedup_vec(std::mem::take(&mut prev.bus_reads));
            prev.bus_writes.extend(stmt.bus_writes);
            prev.bus_writes = dedup_vec(std::mem::take(&mut prev.bus_writes));

            if let Some(bucket) = &prev.coalesce_bucket {
                if let Some(target) = bucket.strip_prefix("mutate:") {
                    prev.title = format!("列衍生与单位变换 · {target} ({count} 项)");
                    let cols: Vec<String> = prev.writes.iter().take(4).cloned().collect();
                    prev.summary = format!("原地更新 {}", cols.join(", "));
                } else if bucket == "plot_chain" {
                    prev.title = format!("图表图层构建与样式渲染 ({count} 步)");
                    let calls: Vec<String> = prev.calls.iter().take(4).cloned().collect();
                    prev.summary = calls.join(" · ");
                } else if bucket == "sink_chain" {
                    prev.title = format!("结果输出与持久化 ({count} 步)");
                }
            }
        } else {
            out.push(stmt);
            run_counts.push(1);
        }
    }

    out
}

fn analyze_python_cell(cell: &CpgCellInput, ctx: &mut BuildContext, single_cell_mode: bool) {
    let mut parser = TsParser::new();
    let lang: Language = tree_sitter_python::LANGUAGE.into();
    if parser.set_language(&lang).is_err() {
        return;
    }
    let Some(tree) = parser.parse(&cell.source, None) else {
        return;
    };
    let root = tree.root_node();
    let imported_aliases = collect_py_imports(root, &cell.source);

    let mut raw_stmts = Vec::new();
    for stmt in named_children(root) {
        if let Some(facts) = analyze_py_statement(stmt, &cell.source, &imported_aliases) {
            raw_stmts.push(facts);
        }
    }

    let stmts = coalesce_py_statements(raw_stmts);
    if stmts.is_empty() {
        return;
    }

    // Create semantic phase groups when single-cell script is rich (>= 5 steps), else per-cell group
    let use_phase_groups = single_cell_mode && stmts.len() >= 5;
    let default_group_id = format!("grp-cell-{}", cell.id);
    if !use_phase_groups {
        let color = GROUP_COLORS[ctx.groups.len() % GROUP_COLORS.len()].to_owned();
        let title = cell
            .group_title
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("PYTHON (格 {})", cell.cell_index));
        ctx.groups.push(CpgGroupOutput {
            id: default_group_id.clone(),
            title,
            subtitle: Some(format!("{} 个逻辑步骤", stmts.len())),
            color,
            suggested_collapsed: false,
        });
    }

    let mut phase_group_ids: BTreeMap<&'static str, String> = BTreeMap::new();
    let mut phase_counts: BTreeMap<&'static str, usize> = BTreeMap::new();
    let mut local_node_ids: Vec<(String, PyStmtFacts)> = Vec::new();

    for facts in stmts {
        let group_id = if use_phase_groups {
            let (phase_key, phase_title, phase_sub, color) = match facts.kind.as_str() {
                "source" | "guard" => (
                    "1_ingest",
                    "数据加载与守卫",
                    "外部输入、缓存防护与环境边界",
                    "#2b6a8c",
                ),
                "function" => (
                    "2_defs",
                    "核心函数定义",
                    "可复用计算逻辑与封装单元",
                    "#3f579a",
                ),
                "sink" => (
                    "4_output",
                    "可视化与结果产出",
                    "图表渲染、标注与结果导出",
                    "#67508f",
                ),
                _ => (
                    "3_transform",
                    "数据清洗与指标计算",
                    "特征衍生、筛选与核心逻辑流",
                    "#2a7562",
                ),
            };
            *phase_counts.entry(phase_key).or_default() += 1;
            phase_group_ids
                .entry(phase_key)
                .or_insert_with(|| {
                    let gid = format!("grp-phase-{phase_key}");
                    ctx.groups.push(CpgGroupOutput {
                        id: gid.clone(),
                        title: phase_title.to_owned(),
                        subtitle: Some(phase_sub.to_owned()),
                        color: color.to_owned(),
                        suggested_collapsed: false,
                    });
                    gid
                })
                .clone()
        } else {
            default_group_id.clone()
        };

        let nid = ctx.next_node_id(&format!("py-c{}", cell.cell_index));
        let writes_display = facts.writes.clone();
        let node = CpgNodeOutput {
            id: nid.clone(),
            kind: facts.kind.clone(),
            group_id: Some(group_id),
            title: facts.title.clone(),
            summary: facts.summary.clone(),
            language: "python".to_owned(),
            cell_id: cell.id.clone(),
            cell_index: cell.cell_index,
            start_line: facts.start_line,
            end_line: facts.end_line,
            symbol_name: facts.symbol_name.clone(),
            evidence: "static_ast".to_owned(),
            inputs: facts.reads.iter().take(6).cloned().collect(),
            outputs: writes_display.iter().take(6).cloned().collect(),
            mutates: facts.mutates.clone(),
            data_contract: CpgDataContract {
                reads: facts.reads.clone(),
                writes: facts.writes.clone(),
                mutates: facts.mutates.clone(),
                columns: Vec::new(),
            },
            column_lineage: Vec::new(),
        };
        if facts.kind == "function" {
            if let Some(sym) = &facts.symbol_name {
                ctx.global_fn_defs.insert(sym.clone(), nid.clone());
            }
        }
        ctx.nodes.push(node);
        local_node_ids.push((nid, facts));
    }

    // Mark large output phase as suggested_collapsed when total nodes >= 11
    if use_phase_groups && local_node_ids.len() >= 11 {
        if let Some(out_gid) = phase_group_ids.get("4_output") {
            if phase_counts.get("4_output").copied().unwrap_or(0) >= 4 {
                if let Some(grp) = ctx.groups.iter_mut().find(|g| &g.id == out_gid) {
                    grp.suggested_collapsed = true;
                }
            }
        }
    }

    // Stitch Dataflow, Mutation, Call, DataBus, and Control-Flow edges
    let mut prev_exec_id: Option<(String, bool, bool)> = None;
    for (nid, facts) in &local_node_ids {
        let mut linked_from_any = false;

        // 1. Cross-cell DataBus reads (`sm_load`)
        for bus_key in &facts.bus_reads {
            if let Some(src_id) = ctx.bus_producers.get(bus_key).cloned() {
                ctx.push_edge(
                    &src_id,
                    nid,
                    "bus_transfer",
                    Some(bus_key.clone()),
                    Some(format!("共享总线变量 `{bus_key}` 跨单元读取")),
                    Vec::new(),
                );
                linked_from_any = true;
            }
        }

        // 2. Variable Reads (Def-Use Dataflow)
        let mut read_set: BTreeSet<&String> = facts.reads.iter().collect();
        for m in &facts.mutates {
            read_set.insert(m);
        }
        for var in read_set {
            if let Some(prod_id) = ctx.global_var_producers.get(var).cloned() {
                if &prod_id != nid {
                    let is_mutation = facts.mutates.contains(var);
                    let edge_kind = if is_mutation { "mutates" } else { "data_flow" };
                    let note = if is_mutation {
                        format!("原地修改变量 `{var}`")
                    } else {
                        format!("数据变量 `{var}` 流向本步骤")
                    };
                    ctx.push_edge(
                        &prod_id,
                        nid,
                        edge_kind,
                        Some(var.clone()),
                        Some(note),
                        Vec::new(),
                    );
                    linked_from_any = true;
                }
            }
        }

        // 3. Function Calls
        for call in &facts.calls {
            let short = call.rsplit('.').next().unwrap_or(call);
            if let Some(fn_nid) = ctx.global_fn_defs.get(short).cloned() {
                if &fn_nid != nid {
                    ctx.push_edge(
                        nid,
                        &fn_nid,
                        "call",
                        Some(format!("{short}()")),
                        Some(format!("调用已定义函数 `{short}()`")),
                        Vec::new(),
                    );
                    linked_from_any = true;
                }
            }
        }

        // 4. Control-Flow fallback when step has no upstream data link inside this cell
        if !linked_from_any && facts.kind != "function" {
            if let Some((prev_id, prev_has_else, prev_has_exc)) = &prev_exec_id {
                let kind = if *prev_has_exc {
                    "exception_flow"
                } else if *prev_has_else {
                    "branch_true"
                } else {
                    "control_flow"
                };
                ctx.push_edge(prev_id, nid, kind, None, None, Vec::new());
            }
        }

        // Register outputs, mutations, and DataBus writes for downstream steps
        for w in &facts.writes {
            let root = w.split(['[', '.']).next().unwrap_or(w);
            if !root.is_empty() {
                ctx.global_var_producers
                    .insert(root.to_owned(), nid.clone());
            }
        }
        for m in &facts.mutates {
            ctx.global_var_producers.insert(m.clone(), nid.clone());
        }
        for bus_key in &facts.bus_writes {
            ctx.bus_producers.insert(bus_key.clone(), nid.clone());
        }

        if facts.kind != "function" {
            prev_exec_id = Some((
                nid.clone(),
                facts.has_else_branch,
                facts.has_exception_handler,
            ));
        }
    }
}

/* ==========================================================================
   2. SQL AST & Column-Level Lineage Extractor (sqlparser-rs v0.53)
   ========================================================================== */

fn find_line_of_token(source: &str, token: &str) -> usize {
    let lower_tok = token.to_ascii_lowercase();
    for (idx, line) in source.lines().enumerate() {
        let stripped = line.split("--").next().unwrap_or("");
        if stripped.to_ascii_lowercase().contains(&lower_tok) {
            return idx + 1;
        }
    }
    1
}

fn find_cte_line_span(source: &str, cte_name: &str) -> (usize, usize) {
    let lines: Vec<&str> = source.lines().collect();
    let lower_name = cte_name.to_ascii_lowercase();
    let mut start = 1usize;
    for (idx, line) in lines.iter().enumerate() {
        let stripped = line.split("--").next().unwrap_or("").to_ascii_lowercase();
        let needle_as = format!("{lower_name} as");
        if stripped.contains(&needle_as) {
            start = idx + 1;
            break;
        }
    }
    // Balance parentheses from `start` to find the end line of the CTE body
    let mut depth: i32 = 0;
    let mut saw_open = false;
    let mut end = start;
    for (idx, line) in lines.iter().enumerate().skip(start.saturating_sub(1)) {
        let stripped = line.split("--").next().unwrap_or("");
        for ch in stripped.chars() {
            if ch == '(' {
                depth += 1;
                saw_open = true;
            } else if ch == ')' {
                depth -= 1;
            }
        }
        end = idx + 1;
        if saw_open && depth <= 0 {
            break;
        }
    }
    (start, end.max(start))
}

fn collect_sql_expr_refs(
    expr: &Expr,
    alias_to_table: &HashMap<String, String>,
    default_table: Option<&str>,
    refs: &mut Vec<String>,
    has_window: &mut bool,
) {
    match expr {
        Expr::Identifier(ident) => {
            if let Some(tbl) = default_table {
                refs.push(format!("{tbl}.{}", ident.value));
            } else {
                refs.push(ident.value.clone());
            }
        }
        Expr::CompoundIdentifier(idents) => {
            if idents.len() >= 2 {
                let prefix = &idents[0].value;
                let col = &idents[idents.len() - 1].value;
                let resolved = alias_to_table
                    .get(&prefix.to_ascii_lowercase())
                    .cloned()
                    .unwrap_or_else(|| prefix.clone());
                refs.push(format!("{resolved}.{col}"));
            } else if let Some(first) = idents.first() {
                refs.push(first.value.clone());
            }
        }
        Expr::BinaryOp { left, right, .. } => {
            collect_sql_expr_refs(left, alias_to_table, default_table, refs, has_window);
            collect_sql_expr_refs(right, alias_to_table, default_table, refs, has_window);
        }
        Expr::UnaryOp { expr: inner, .. }
        | Expr::Nested(inner)
        | Expr::Cast { expr: inner, .. } => {
            collect_sql_expr_refs(inner, alias_to_table, default_table, refs, has_window);
        }
        Expr::Case {
            operand,
            conditions,
            results,
            else_result,
        } => {
            if let Some(op) = operand {
                collect_sql_expr_refs(op, alias_to_table, default_table, refs, has_window);
            }
            for c in conditions {
                collect_sql_expr_refs(c, alias_to_table, default_table, refs, has_window);
            }
            for r in results {
                collect_sql_expr_refs(r, alias_to_table, default_table, refs, has_window);
            }
            if let Some(el) = else_result {
                collect_sql_expr_refs(el, alias_to_table, default_table, refs, has_window);
            }
        }
        Expr::Function(func) => {
            if func.over.is_some() {
                *has_window = true;
            }
            if let sqlparser::ast::FunctionArguments::List(arg_list) = &func.args {
                for arg in &arg_list.args {
                    if let sqlparser::ast::FunctionArg::Unnamed(
                        sqlparser::ast::FunctionArgExpr::Expr(e),
                    )
                    | sqlparser::ast::FunctionArg::Named {
                        arg: sqlparser::ast::FunctionArgExpr::Expr(e),
                        ..
                    } = arg
                    {
                        collect_sql_expr_refs(e, alias_to_table, default_table, refs, has_window);
                    }
                }
            }
            if let Some(filter) = &func.filter {
                collect_sql_expr_refs(filter, alias_to_table, default_table, refs, has_window);
            }
        }
        _ => {}
    }
}

fn collect_tables_from_factor(
    factor: &TableFactor,
    tables: &mut Vec<(String, Option<String>)>,
) {
    match factor {
        TableFactor::Table { name, alias, .. } => {
            let full_name = name.to_string();
            let alias_name = alias.as_ref().map(|a| a.name.value.clone());
            tables.push((full_name, alias_name));
        }
        TableFactor::Derived { subquery, .. } => {
            collect_tables_from_query(subquery, tables);
        }
        TableFactor::NestedJoin {
            table_with_joins, ..
        } => {
            collect_tables_from_twj(table_with_joins, tables);
        }
        _ => {}
    }
}

fn collect_tables_from_twj(twj: &TableWithJoins, tables: &mut Vec<(String, Option<String>)>) {
    collect_tables_from_factor(&twj.relation, tables);
    for join in &twj.joins {
        collect_tables_from_factor(&join.relation, tables);
    }
}

fn collect_tables_from_select(select: &Select, tables: &mut Vec<(String, Option<String>)>) {
    for twj in &select.from {
        collect_tables_from_twj(twj, tables);
    }
}

fn collect_tables_from_query(query: &Query, tables: &mut Vec<(String, Option<String>)>) {
    match query.body.as_ref() {
        SetExpr::Select(sel) => collect_tables_from_select(sel, tables),
        SetExpr::Query(inner) => collect_tables_from_query(inner, tables),
        SetExpr::SetOperation { left, right, .. } => {
            if let SetExpr::Select(s) = left.as_ref() {
                collect_tables_from_select(s, tables);
            }
            if let SetExpr::Select(s) = right.as_ref() {
                collect_tables_from_select(s, tables);
            }
        }
        _ => {}
    }
}

fn extract_select_column_lineage(
    query: &Query,
    target_prefix: &str,
    tables: &[(String, Option<String>)],
) -> (Vec<String>, Vec<CpgColumnLink>, bool) {
    let mut alias_to_table = HashMap::new();
    for (tbl, alias) in tables {
        alias_to_table.insert(tbl.to_ascii_lowercase(), tbl.clone());
        if let Some(a) = alias {
            alias_to_table.insert(a.to_ascii_lowercase(), tbl.clone());
        }
    }
    let default_table = if tables.len() == 1 {
        Some(tables[0].0.as_str())
    } else {
        None
    };

    let mut out_cols = Vec::new();
    let mut lineage = Vec::new();
    let mut has_window = false;

    if let SetExpr::Select(sel) = query.body.as_ref() {
        for item in &sel.projection {
            match item {
                SelectItem::UnnamedExpr(expr) => {
                    let mut refs = Vec::new();
                    collect_sql_expr_refs(
                        expr,
                        &alias_to_table,
                        default_table,
                        &mut refs,
                        &mut has_window,
                    );
                    let col_name = match expr {
                        Expr::Identifier(id) => id.value.clone(),
                        Expr::CompoundIdentifier(ids) => ids
                            .last()
                            .map(|i| i.value.clone())
                            .unwrap_or_else(|| truncate_chars(&expr.to_string(), 24)),
                        _ => truncate_chars(&expr.to_string(), 24),
                    };
                    out_cols.push(col_name.clone());
                    for r in dedup_vec(refs) {
                        lineage.push(CpgColumnLink {
                            source: r,
                            target: format!("{target_prefix}.{col_name}"),
                            transform: None,
                        });
                    }
                }
                SelectItem::ExprWithAlias { expr, alias } => {
                    let mut refs = Vec::new();
                    collect_sql_expr_refs(
                        expr,
                        &alias_to_table,
                        default_table,
                        &mut refs,
                        &mut has_window,
                    );
                    let target_col = alias.value.clone();
                    out_cols.push(target_col.clone());
                    let expr_str = truncate_chars(&expr.to_string(), 42);
                    let is_computed = !matches!(expr, Expr::Identifier(_) | Expr::CompoundIdentifier(_));
                    for r in dedup_vec(refs) {
                        lineage.push(CpgColumnLink {
                            source: r,
                            target: format!("{target_prefix}.{target_col}"),
                            transform: is_computed.then(|| expr_str.clone()),
                        });
                    }
                }
                SelectItem::Wildcard(_) => {
                    out_cols.push("*".to_owned());
                }
                SelectItem::QualifiedWildcard(name, _) => {
                    out_cols.push(format!("{name}.*"));
                }
            }
        }
    }
    (dedup_vec(out_cols), lineage, has_window)
}

fn analyze_sql_cell(cell: &CpgCellInput, ctx: &mut BuildContext) {
    let stmts = SqlParser::parse_sql(&PostgreSqlDialect {}, &cell.source)
        .or_else(|_| SqlParser::parse_sql(&GenericDialect {}, &cell.source));
    let Ok(stmts) = stmts else {
        return;
    };
    if stmts.is_empty() {
        return;
    }

    let group_id = format!("grp-sql-{}", cell.id);
    let color = GROUP_COLORS[ctx.groups.len() % GROUP_COLORS.len()].to_owned();
    let total_lines = cell.source.lines().count().max(1);
    ctx.groups.push(CpgGroupOutput {
        id: group_id.clone(),
        title: cell
            .group_title
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("SQL 查询 (格 {})", cell.cell_index)),
        subtitle: cell
            .sql_connection_id
            .as_ref()
            .map(|c| format!("连接: {c}")),
        color,
        suggested_collapsed: false,
    });

    let mut last_query_node_id: Option<String> = None;

    for stmt in stmts {
        let query_ref: Option<&Query> = match &stmt {
            Statement::Query(q) => Some(q.as_ref()),
            Statement::CreateTable(ct) => ct.query.as_deref(),
            Statement::Insert(ins) => ins.source.as_deref(),
            _ => None,
        };
        let Some(query) = query_ref else {
            continue;
        };

        let mut cte_names: HashSet<String> = HashSet::new();
        let mut cte_node_ids: HashMap<String, String> = HashMap::new();
        let mut source_node_ids: HashMap<String, String> = HashMap::new();

        if let Some(with) = &query.with {
            for cte in &with.cte_tables {
                cte_names.insert(cte.alias.name.value.to_ascii_lowercase());
            }
        }

        // Helper closure to ensure a base table source node exists
        let mut ensure_source = |table_name: &str, ctx: &mut BuildContext| -> String {
            let key = table_name.to_ascii_lowercase();
            if let Some(id) = source_node_ids.get(&key) {
                return id.clone();
            }
            let line = find_line_of_token(&cell.source, table_name);
            let nid = ctx.next_node_id(&format!("sql-src-c{}", cell.cell_index));
            ctx.nodes.push(CpgNodeOutput {
                id: nid.clone(),
                kind: "source".to_owned(),
                group_id: Some(group_id.clone()),
                title: table_name.to_owned(),
                summary: format!("数据源表 `{table_name}`"),
                language: "sql".to_owned(),
                cell_id: cell.id.clone(),
                cell_index: cell.cell_index,
                start_line: line,
                end_line: line,
                symbol_name: Some(table_name.to_owned()),
                evidence: "static_ast".to_owned(),
                inputs: Vec::new(),
                outputs: vec![table_name.to_owned()],
                mutates: Vec::new(),
                data_contract: CpgDataContract {
                    reads: Vec::new(),
                    writes: vec![table_name.to_owned()],
                    mutates: Vec::new(),
                    columns: Vec::new(),
                },
                column_lineage: Vec::new(),
            });
            source_node_ids.insert(key, nid.clone());
            nid
        };

        // 1. CTE nodes + column-level lineage
        if let Some(with) = &query.with {
            for cte in &with.cte_tables {
                let cte_name = cte.alias.name.value.clone();
                let mut tables = Vec::new();
                collect_tables_from_query(&cte.query, &mut tables);
                let (cols, col_lineage, has_window) =
                    extract_select_column_lineage(&cte.query, &cte_name, &tables);
                let (sl, el) = find_cte_line_span(&cell.source, &cte_name);
                let nid = ctx.next_node_id(&format!("sql-cte-c{}", cell.cell_index));

                let table_names: Vec<String> = dedup_vec(tables.iter().map(|(t, _)| t.clone()).collect());
                let summary = format!(
                    "CTE{} · 输出 {} 列",
                    if has_window { " (窗口函数)" } else { "" },
                    cols.len().max(1)
                );

                ctx.nodes.push(CpgNodeOutput {
                    id: nid.clone(),
                    kind: "cte".to_owned(),
                    group_id: Some(group_id.clone()),
                    title: format!("CTE · {cte_name}"),
                    summary,
                    language: "sql".to_owned(),
                    cell_id: cell.id.clone(),
                    cell_index: cell.cell_index,
                    start_line: sl,
                    end_line: el,
                    symbol_name: Some(cte_name.clone()),
                    evidence: "static_ast".to_owned(),
                    inputs: table_names.clone(),
                    outputs: cols.iter().take(6).cloned().collect(),
                    mutates: Vec::new(),
                    data_contract: CpgDataContract {
                        reads: table_names.clone(),
                        writes: vec![cte_name.clone()],
                        mutates: Vec::new(),
                        columns: cols,
                    },
                    column_lineage: col_lineage.clone(),
                });

                for tbl in &table_names {
                    let key = tbl.to_ascii_lowercase();
                    let src_nid = if cte_names.contains(&key) {
                        cte_node_ids
                            .get(&key)
                            .cloned()
                            .unwrap_or_else(|| ensure_source(tbl, ctx))
                    } else {
                        ensure_source(tbl, ctx)
                    };
                    let matching_cols: Vec<CpgColumnLink> = col_lineage
                        .iter()
                        .filter(|cl| {
                            cl.source
                                .to_ascii_lowercase()
                                .starts_with(&format!("{key}."))
                        })
                        .cloned()
                        .collect();
                    let label = if matching_cols.is_empty() {
                        Some(tbl.clone())
                    } else {
                        Some(format!("{} ({} 列)", tbl, matching_cols.len()))
                    };
                    ctx.push_edge(
                        &src_nid,
                        &nid,
                        "data_flow",
                        label,
                        Some(format!("SQL 血缘: {tbl} → {cte_name}")),
                        matching_cols,
                    );
                }

                cte_node_ids.insert(cte_name.to_ascii_lowercase(), nid);
            }
        }

        // 2. Final SELECT query node + column lineage
        let mut main_tables = Vec::new();
        collect_tables_from_query(query, &mut main_tables);
        let out_name = cell
            .sql_result_var
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "result".to_owned());
        let (final_cols, final_lineage, has_window) =
            extract_select_column_lineage(query, &out_name, &main_tables);
        let final_tables = dedup_vec(main_tables.iter().map(|(t, _)| t.clone()).collect());
        let select_line = if query.with.is_some() {
            // Find the final SELECT after the last CTE
            let last_cte_end = ctx
                .nodes
                .iter()
                .filter(|n| n.cell_id == cell.id && n.kind == "cte")
                .map(|n| n.end_line)
                .max()
                .unwrap_or(1);
            cell.source
                .lines()
                .enumerate()
                .skip(last_cte_end)
                .find(|(_, l)| {
                    l.split("--")
                        .next()
                        .unwrap_or("")
                        .to_ascii_uppercase()
                        .contains("SELECT")
                })
                .map(|(i, _)| i + 1)
                .unwrap_or(last_cte_end)
        } else {
            find_line_of_token(&cell.source, "select")
        };

        let final_nid = ctx.next_node_id(&format!("sql-out-c{}", cell.cell_index));
        let has_bus = cell
            .sql_result_var
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty());
        ctx.nodes.push(CpgNodeOutput {
            id: final_nid.clone(),
            kind: if has_bus { "transform" } else { "sink" }.to_owned(),
            group_id: Some(group_id.clone()),
            title: if main_tables.len() > 1 {
                format!("关联聚合查询 ({} 表)", final_tables.len())
            } else {
                format!("查询投影 · {out_name}")
            },
            summary: format!(
                "SELECT {}{}",
                final_cols
                    .iter()
                    .take(5)
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(", "),
                if has_window { " · OVER()" } else { "" }
            ),
            language: "sql".to_owned(),
            cell_id: cell.id.clone(),
            cell_index: cell.cell_index,
            start_line: select_line,
            end_line: total_lines,
            symbol_name: Some(out_name.clone()),
            evidence: "static_ast".to_owned(),
            inputs: final_tables.clone(),
            outputs: final_cols.iter().take(6).cloned().collect(),
            mutates: Vec::new(),
            data_contract: CpgDataContract {
                reads: final_tables.clone(),
                writes: vec![out_name.clone()],
                mutates: Vec::new(),
                columns: final_cols,
            },
            column_lineage: final_lineage.clone(),
        });

        for tbl in &final_tables {
            let key = tbl.to_ascii_lowercase();
            let src_nid = if cte_names.contains(&key) {
                cte_node_ids
                    .get(&key)
                    .cloned()
                    .unwrap_or_else(|| ensure_source(tbl, ctx))
            } else {
                ensure_source(tbl, ctx)
            };
            let matching_cols: Vec<CpgColumnLink> = final_lineage
                .iter()
                .filter(|cl| {
                    cl.source
                        .to_ascii_lowercase()
                        .starts_with(&format!("{key}."))
                })
                .cloned()
                .collect();
            let label = if matching_cols.is_empty() {
                Some(tbl.clone())
            } else {
                Some(format!("{} ({} 列)", tbl, matching_cols.len()))
            };
            ctx.push_edge(
                &src_nid,
                &final_nid,
                "data_flow",
                label,
                Some(format!("查询读取 `{tbl}`")),
                matching_cols,
            );
        }

        last_query_node_id = Some(final_nid);
    }

    // 3. Emit shared DataBus node if sql_result_var is configured
    if let (Some(bus_var), Some(src_nid)) = (
        cell.sql_result_var
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
        last_query_node_id,
    ) {
        let bus_nid = ctx.next_node_id(&format!("sql-bus-c{}", cell.cell_index));
        ctx.nodes.push(CpgNodeOutput {
            id: bus_nid.clone(),
            kind: "bus".to_owned(),
            group_id: Some(group_id),
            title: format!("总线导出 · {bus_var}"),
            summary: format!("SQL 结果写入共享总线 `{bus_var}`"),
            language: "sql".to_owned(),
            cell_id: cell.id.clone(),
            cell_index: cell.cell_index,
            start_line: total_lines,
            end_line: total_lines,
            symbol_name: Some(bus_var.to_owned()),
            evidence: "static_ast".to_owned(),
            inputs: vec![bus_var.to_owned()],
            outputs: vec![bus_var.to_owned()],
            mutates: Vec::new(),
            data_contract: CpgDataContract {
                reads: vec![bus_var.to_owned()],
                writes: vec![bus_var.to_owned()],
                mutates: Vec::new(),
                columns: Vec::new(),
            },
            column_lineage: Vec::new(),
        });
        ctx.push_edge(
            &src_nid,
            &bus_nid,
            "bus_transfer",
            Some(bus_var.to_owned()),
            Some(format!("SQL 结果集写入 DataBus `{bus_var}`")),
            Vec::new(),
        );
        ctx.bus_producers.insert(bus_var.to_owned(), bus_nid);
    }
}

/* ==========================================================================
   3. JS / TS / TSX / Rust Tree-Sitter CPG Extractor (CFG + Call Graph + DFG)
   ========================================================================== */

fn collect_generic_calls(node: Node<'_>, code: &str, calls: &mut Vec<String>) {
    if node.kind() == "call_expression" {
        if let Some(func) = node.child_by_field_name("function") {
            let text = node_text(func, code).trim();
            let short = text.rsplit(['.', ':']).next().unwrap_or(text);
            if !short.is_empty() {
                calls.push(short.to_owned());
            }
        }
    }
    for ch in named_children(node) {
        collect_generic_calls(ch, code, calls);
    }
}

fn analyze_ts_js_rust_cell(cell: &CpgCellInput, ctx: &mut BuildContext) {
    let lang_lower = cell.language.to_ascii_lowercase();
    let ts_lang: Language = match lang_lower.as_str() {
        "javascript" | "js" | "jsx" => tree_sitter_javascript::LANGUAGE.into(),
        "typescript" | "ts" => tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(),
        "tsx" => tree_sitter_typescript::LANGUAGE_TSX.into(),
        "rust" | "rs" => tree_sitter_rust::LANGUAGE.into(),
        _ => return,
    };

    let mut parser = TsParser::new();
    if parser.set_language(&ts_lang).is_err() {
        return;
    }
    let Some(tree) = parser.parse(&cell.source, None) else {
        return;
    };
    let root = tree.root_node();

    let group_id = format!("grp-code-{}", cell.id);
    let color = GROUP_COLORS[ctx.groups.len() % GROUP_COLORS.len()].to_owned();
    let mut created_group = false;
    let mut local_entries: Vec<(String, Vec<String>)> = Vec::new();
    let mut prev_id: Option<String> = None;

    for stmt in named_children(root) {
        let unwrapped = if stmt.kind() == "export_statement" {
            named_children(stmt).into_iter().next().unwrap_or(stmt)
        } else {
            stmt
        };
        let (kind, title, sym) = match unwrapped.kind() {
            "function_declaration" | "function_item" => {
                let name = unwrapped
                    .child_by_field_name("name")
                    .map(|n| node_text(n, &cell.source).to_owned())
                    .unwrap_or_else(|| "fn".to_owned());
                ("function", format!("函数 {name}()"), Some(name))
            }
            "class_declaration" | "struct_item" | "impl_item" => {
                let name = unwrapped
                    .child_by_field_name("name")
                    .or_else(|| unwrapped.child_by_field_name("type"))
                    .map(|n| node_text(n, &cell.source).to_owned())
                    .unwrap_or_else(|| "Type".to_owned());
                ("function", format!("结构 {name}"), Some(name))
            }
            "if_statement" | "if_expression" | "match_expression" | "switch_statement" => {
                ("branch", "条件分支".to_owned(), None)
            }
            "for_statement" | "for_expression" | "while_statement" | "while_expression"
            | "loop_expression" => ("loop", "循环迭代".to_owned(), None),
            "try_statement" => ("guard", "异常边界 (try/catch)".to_owned(), None),
            "lexical_declaration" | "variable_declaration" | "let_declaration" => {
                let first_id = named_children(unwrapped)
                    .into_iter()
                    .find_map(|c| {
                        c.child_by_field_name("name")
                            .or_else(|| c.child_by_field_name("pattern"))
                            .map(|n| node_text(n, &cell.source).to_owned())
                    })
                    .unwrap_or_else(|| "变量".to_owned());
                ("transform", format!("定义 · {first_id}"), Some(first_id))
            }
            "expression_statement" => {
                let txt = truncate_chars(node_text(unwrapped, &cell.source), 36);
                if txt.is_empty() {
                    continue;
                }
                ("transform", txt, None)
            }
            _ => continue,
        };

        if !created_group {
            ctx.groups.push(CpgGroupOutput {
                id: group_id.clone(),
                title: cell
                    .group_title
                    .clone()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| {
                        format!("{} (格 {})", cell.language.to_uppercase(), cell.cell_index)
                    }),
                subtitle: None,
                color: color.clone(),
                suggested_collapsed: false,
            });
            created_group = true;
        }

        let mut calls = Vec::new();
        collect_generic_calls(unwrapped, &cell.source, &mut calls);
        calls = dedup_vec(calls);

        let nid = ctx.next_node_id(&format!("ts-c{}", cell.cell_index));
        if kind == "function" {
            if let Some(s) = &sym {
                ctx.global_fn_defs.insert(s.clone(), nid.clone());
            }
        }
        ctx.nodes.push(CpgNodeOutput {
            id: nid.clone(),
            kind: kind.to_owned(),
            group_id: Some(group_id.clone()),
            title,
            summary: truncate_chars(node_text(unwrapped, &cell.source), 72),
            language: cell.language.clone(),
            cell_id: cell.id.clone(),
            cell_index: cell.cell_index,
            start_line: start_line(stmt),
            end_line: end_line(stmt),
            symbol_name: sym.clone(),
            evidence: "static_ast".to_owned(),
            inputs: Vec::new(),
            outputs: sym.into_iter().collect(),
            mutates: Vec::new(),
            data_contract: CpgDataContract::default(),
            column_lineage: Vec::new(),
        });
        if let Some(prev) = &prev_id {
            if kind != "function" {
                ctx.push_edge(prev, &nid, "control_flow", None, None, Vec::new());
            }
        }
        if kind != "function" {
            prev_id = Some(nid.clone());
        }
        local_entries.push((nid, calls));
    }

    for (nid, calls) in local_entries {
        for c in calls {
            if let Some(target_fn) = ctx.global_fn_defs.get(&c).cloned() {
                ctx.push_edge(
                    &nid,
                    &target_fn,
                    "call",
                    Some(format!("{c}()")),
                    Some(format!("调用 `{c}()`")),
                    Vec::new(),
                );
            }
        }
    }
}

pub fn analyze_code_cpg(request: CpgAnalyzeRequest) -> CpgAnalyzeResponse {
    let started = Instant::now();
    let mut ctx = BuildContext::new();
    let non_empty_code_cells: Vec<&CpgCellInput> = request
        .cells
        .iter()
        .filter(|c| !c.source.trim().is_empty() && c.language.to_ascii_lowercase() != "markdown")
        .collect();
    let single_cell_mode = non_empty_code_cells.len() == 1;

    for cell in non_empty_code_cells {
        match cell.language.to_ascii_lowercase().as_str() {
            "python" | "py" => analyze_python_cell(cell, &mut ctx, single_cell_mode),
            "sql" => analyze_sql_cell(cell, &mut ctx),
            "javascript" | "js" | "jsx" | "typescript" | "ts" | "tsx" | "rust" | "rs" => {
                analyze_ts_js_rust_cell(cell, &mut ctx);
            }
            _ => {}
        }
    }

    CpgAnalyzeResponse {
        engine: "rust-tree-sitter-cpg-v2".to_owned(),
        duration_ms: (started.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0,
        groups: ctx.groups,
        nodes: ctx.nodes,
        edges: ctx.edges,
    }
}

#[tauri::command(async)]
pub fn development_analyze_code_cpg(
    request: CpgAnalyzeRequest,
) -> Result<CpgAnalyzeResponse, String> {
    if request.cells.len() > 256 {
        return Err("单次分析的代码单元数量超出上限（256）。".into());
    }
    Ok(analyze_code_cpg(request))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn analyzes_python_population_script_with_mutation_coalescing_and_plot_coalescing() {
        let code = r#"
import pandas as pd
import matplotlib.pyplot as plt

plt.rcParams["font.sans-serif"] = ["Microsoft YaHei"]

if "df_population_with_un_projections" not in dir():
    df_population_with_un_projections = pd.read_csv(r"C:\data\pop.csv")

world = (df_population_with_un_projections
    .query("Entity == 'World'")
    .sort_values("Year")
    .copy())

world["历史人口"] = world["Population"]
world["预测人口"] = world["Population (Projected)"]
world["总人口"] = world["历史人口"].fillna(world["预测人口"])
world["十亿"] = world["总人口"] / 1e9

hist = world.dropna(subset=["历史人口"])
proj = world.dropna(subset=["预测人口"])
proj_line = pd.concat([hist.tail(1), proj])

fig, ax = plt.subplots(figsize=(12, 6.3))
ax.fill_between(world["Year"], world["十亿"])
ax.plot(hist["Year"], hist["十亿"])
ax.plot(proj_line["Year"], proj_line["十亿"])
ax.axvline(2023)
ax.scatter([2084], [10.3])
"#;
        let res = analyze_code_cpg(CpgAnalyzeRequest {
            cells: vec![CpgCellInput {
                id: "c1".into(),
                cell_index: 1,
                language: "python".into(),
                source: code.into(),
                group_id: None,
                group_title: None,
                sql_result_var: None,
                sql_connection_id: None,
            }],
        });

        assert_eq!(res.engine, "rust-tree-sitter-cpg-v2");
        // Coalescing collapses 4 world[...] mutations into 1 node and 6 plt/ax calls into 1 node!
        assert!(res.nodes.len() <= 8, "expected compact coalesced graph, got {}", res.nodes.len());
        assert!(res.nodes.iter().any(|n| n.kind == "guard"));
        assert!(res.nodes.iter().any(|n| n.mutates.iter().any(|m| m == "world")));
        assert!(res.edges.iter().any(|e| e.kind == "mutates" && e.label.as_deref() == Some("world")));
        assert!(res.edges.iter().any(|e| e.kind == "data_flow" && e.label.as_deref() == Some("hist")));
    }

    #[test]
    fn analyzes_sql_cte_window_join_with_column_lineage_and_polyglot_bus() {
        let sql = r#"
WITH r AS (
  SELECT b.security_id, b.trading_date, b.adjusted_close,
         row_number() OVER (PARTITION BY b.security_id ORDER BY b.trading_date) AS rn
  FROM market.daily_bars AS b
  WHERE b.trading_date >= DATE '2025-01-01'
)
SELECT s.symbol,
       max(r.adjusted_close) AS p_start
FROM r
JOIN reference.securities AS s ON s.security_id = r.security_id
GROUP BY s.symbol;
"#;
        let py = r#"
def compute_alpha(df):
    return df

raw = sm_load("us_returns")
alpha = compute_alpha(raw)
"#;
        let res = analyze_code_cpg(CpgAnalyzeRequest {
            cells: vec![
                CpgCellInput {
                    id: "sql-1".into(),
                    cell_index: 1,
                    language: "sql".into(),
                    source: sql.into(),
                    group_id: Some("g1".into()),
                    group_title: Some("SQL + PY".into()),
                    sql_result_var: Some("us_returns".into()),
                    sql_connection_id: Some("duckdb".into()),
                },
                CpgCellInput {
                    id: "py-2".into(),
                    cell_index: 2,
                    language: "python".into(),
                    source: py.into(),
                    group_id: Some("g1".into()),
                    group_title: Some("SQL + PY".into()),
                    sql_result_var: None,
                    sql_connection_id: None,
                },
            ],
        });

        assert!(res.nodes.iter().any(|n| n.kind == "source" && n.title == "market.daily_bars"));
        assert!(res.nodes.iter().any(|n| n.kind == "source" && n.title == "reference.securities"));
        let cte = res.nodes.iter().find(|n| n.kind == "cte").expect("CTE node");
        assert!(cte.column_lineage.iter().any(|c| c.source == "market.daily_bars.adjusted_close"));
        assert!(res.edges.iter().any(|e| e.kind == "bus_transfer" && e.label.as_deref() == Some("us_returns")));
        assert!(res.edges.iter().any(|e| e.kind == "call" && e.label.as_deref() == Some("compute_alpha()")));
    }

    #[test]
    fn analyzes_typescript_and_rust_calls_and_cfg() {
        let ts = r#"
function helper(x: number) { return x * 2; }
const out = helper(21);
if (out > 10) { console.log(out); }
"#;
        let res = analyze_code_cpg(CpgAnalyzeRequest {
            cells: vec![CpgCellInput {
                id: "ts-1".into(),
                cell_index: 1,
                language: "typescript".into(),
                source: ts.into(),
                group_id: None,
                group_title: None,
                sql_result_var: None,
                sql_connection_id: None,
            }],
        });
        assert!(res.nodes.iter().any(|n| n.kind == "function" && n.symbol_name.as_deref() == Some("helper")));
        assert!(res.nodes.iter().any(|n| n.kind == "branch"));
        assert!(res.edges.iter().any(|e| e.kind == "call" && e.label.as_deref() == Some("helper()")));
    }
}
