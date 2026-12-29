use std::collections::{BTreeSet, HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::model::EdaComponentKind;
use crate::propagator::EdaSession;
use crate::value::WireVisualState;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TruthCell {
    Zero,
    One,
    DontCare,
    Error,
}

impl TruthCell {
    pub fn symbol(self) -> &'static str {
        match self {
            Self::Zero => "0",
            Self::One => "1",
            Self::DontCare => "X",
            Self::Error => "E",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TruthTableOutput {
    pub name: String,
    pub cells: Vec<TruthCell>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Implicant {
    /// Bit mask of active (non-eliminated) input variables; MSB = inputs[0], LSB = inputs[n-1]
    pub mask: u32,
    /// Required values on active bits
    pub bits: u32,
    /// Human-readable product/sum term (e.g. "A'B")
    pub term: String,
    /// Minterm row indices covered by this implicant
    pub cells: Vec<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KMapCell {
    pub row_index: usize,
    pub value: TruthCell,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KMapLoop {
    pub implicant_index: usize,
    pub color_index: usize,
    pub term: String,
    pub row_start: usize,
    pub row_span: usize,
    pub col_start: usize,
    pub col_span: usize,
    pub wraps_row: bool,
    pub wraps_col: bool,
    pub cell_indices: Vec<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KMapGrid {
    pub row_vars: Vec<String>,
    pub col_vars: Vec<String>,
    pub row_labels: Vec<String>,
    pub col_labels: Vec<String>,
    pub cells: Vec<Vec<KMapCell>>,
    pub loops: Vec<KMapLoop>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputAnalysis {
    pub name: String,
    pub sop_expression: String,
    pub pos_expression: String,
    pub nand_expression: String,
    pub sop_implicants: Vec<Implicant>,
    pub pos_implicants: Vec<Implicant>,
    pub kmap: Option<KMapGrid>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CombinationalAnalysis {
    pub inputs: Vec<String>,
    pub outputs: Vec<TruthTableOutput>,
    pub results: Vec<OutputAnalysis>,
    pub source_circuit_id: Option<String>,
    pub truncated: bool,
}

/// Evaluates truth table -> Quine-McCluskey minimal SOP / POS / Pure-NAND + Gray-code K-Map.
pub fn analyze_truth_table(
    inputs: Vec<String>,
    outputs: Vec<TruthTableOutput>,
    source_circuit_id: Option<String>,
    truncated: bool,
) -> Result<CombinationalAnalysis, String> {
    let n = inputs.len();
    if n == 0 || n > 6 {
        return Err(format!("组合分析支持 1~6 个布尔输入变量，当前为 {n} 个"));
    }
    let expected_rows = 1usize << n;
    for out in &outputs {
        if out.cells.len() != expected_rows {
            return Err(format!(
                "输出 {} 的真值表行数 {} 与 2^{}={} 不匹配",
                out.name,
                out.cells.len(),
                n,
                expected_rows
            ));
        }
    }

    let mut results = Vec::with_capacity(outputs.len());
    for out in &outputs {
        let sop_imps = quine_mccluskey_minimize(n, &out.cells, true);
        let pos_imps = quine_mccluskey_minimize(n, &out.cells, false);

        let sop_implicants: Vec<Implicant> = sop_imps
            .iter()
            .map(|&(mask, bits)| Implicant {
                mask,
                bits,
                term: format_product_term(&inputs, mask, bits),
                cells: covered_rows(n, mask, bits),
            })
            .collect();

        let pos_implicants: Vec<Implicant> = pos_imps
            .iter()
            .map(|&(mask, bits)| Implicant {
                mask,
                bits,
                term: format_sum_term(&inputs, mask, bits),
                cells: covered_rows(n, mask, bits),
            })
            .collect();

        let sop_expression = format_sop(&sop_implicants);
        let pos_expression = format_pos(&pos_implicants);
        let nand_expression = format_pure_nand(&inputs, &sop_implicants);
        let kmap = if (2..=4).contains(&n) {
            Some(build_kmap_grid(&inputs, &out.cells, &sop_implicants))
        } else {
            None
        };

        results.push(OutputAnalysis {
            name: out.name.clone(),
            sop_expression,
            pos_expression,
            nand_expression,
            sop_implicants,
            pos_implicants,
            kmap,
        });
    }

    Ok(CombinationalAnalysis {
        inputs,
        outputs,
        results,
        source_circuit_id,
        truncated,
    })
}

/// Extracts live truth table directly from the active circuit in an `EdaSession` (up to 6 input bits).
pub fn extract_truth_table_from_session(
    session: &EdaSession,
    path: &[String],
) -> Result<CombinationalAnalysis, String> {
    let base_snap = session.snapshot(path)?;
    let circuit = session
        .project
        .circuits
        .iter()
        .find(|c| c.id == base_snap.circuit_id)
        .ok_or_else(|| "未找到当前电路定义".to_string())?;

    // Collect interactive input pins (expand multi-bit pins into individual MSB..LSB bits)
    let mut input_bits: Vec<(String, u8, String)> = Vec::new(); // (node_id, bit_idx, var_name)
    let mut truncated = false;
    let mut input_nodes: Vec<_> = circuit
        .nodes
        .iter()
        .filter(|n| n.kind == EdaComponentKind::InputPin || n.kind == EdaComponentKind::DipSwitch)
        .collect();
    input_nodes.sort_by_key(|n| (n.y, n.x));

    for node in &input_nodes {
        let w = node.attrs.bit_width.clamp(1, 64);
        for b in (0..w).rev() {
            if input_bits.len() >= 6 {
                truncated = true;
                break;
            }
            let name = if w == 1 {
                sanitize_var_name(&node.label, input_bits.len())
            } else {
                format!("{}[{}]", sanitize_var_name(&node.label, input_bits.len()), b)
            };
            input_bits.push((node.id.clone(), b, name));
        }
    }

    if input_bits.is_empty() {
        return Err("当前画布缺少输入引脚 (INPUT_PIN / DIP_SWITCH)，无法反推真值表".to_string());
    }

    // Collect output pins
    let mut output_bits: Vec<(String, u8, String)> = Vec::new();
    let mut output_nodes: Vec<_> = circuit
        .nodes
        .iter()
        .filter(|n| n.kind == EdaComponentKind::OutputPin || n.kind == EdaComponentKind::Probe)
        .collect();
    output_nodes.sort_by_key(|n| (n.y, n.x));

    for node in &output_nodes {
        let w = node.attrs.bit_width.clamp(1, 64);
        for b in (0..w).rev() {
            let name = if w == 1 {
                node.label.clone()
            } else {
                format!("{}[{}]", node.label, b)
            };
            output_bits.push((node.id.clone(), b, name));
        }
    }

    if output_bits.is_empty() {
        return Err("当前画布缺少输出引脚 (OUTPUT_PIN / PROBE)，无法反推真值表".to_string());
    }

    let n = input_bits.len();
    let num_rows = 1usize << n;
    let mut cloned = session.clone();
    let mut out_cells: Vec<Vec<TruthCell>> = vec![Vec::with_capacity(num_rows); output_bits.len()];

    for row in 0..num_rows {
        // Assemble per-node input word
        let mut per_node: HashMap<&str, u64> = HashMap::new();
        for (var_idx, (nid, bit_idx, _)) in input_bits.iter().enumerate() {
            let bit_val = ((row >> (n - 1 - var_idx)) & 1) as u64;
            let entry = per_node.entry(nid.as_str()).or_insert(0);
            *entry |= bit_val << *bit_idx;
        }
        for (nid, val) in per_node {
            let _ = cloned.set_input_value(path, nid, val);
        }
        let snap = cloned.snapshot(path)?;
        for (o_idx, (oid, bit_idx, _)) in output_bits.iter().enumerate() {
            let cell = if let Some(sv) = snap.port_values.get(&format!("{oid}:in")) {
                let err_bit = (sv.error >> *bit_idx) & 1;
                let unk_bit = (sv.unknown >> *bit_idx) & 1;
                let val_bit = (sv.value >> *bit_idx) & 1;
                if err_bit != 0 || sv.state == WireVisualState::Error {
                    TruthCell::Error
                } else if unk_bit != 0 {
                    TruthCell::DontCare
                } else if val_bit != 0 {
                    TruthCell::One
                } else {
                    TruthCell::Zero
                }
            } else {
                TruthCell::DontCare
            };
            out_cells[o_idx].push(cell);
        }
    }

    let inputs: Vec<String> = input_bits.into_iter().map(|(_, _, nm)| nm).collect();
    let outputs: Vec<TruthTableOutput> = output_bits
        .into_iter()
        .zip(out_cells)
        .map(|((_, _, nm), cells)| TruthTableOutput { name: nm, cells })
        .collect();

    analyze_truth_table(inputs, outputs, Some(base_snap.circuit_id), truncated)
}

fn sanitize_var_name(raw: &str, idx: usize) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        format!("X{idx}")
    } else {
        trimmed.to_string()
    }
}

// =============================================================================
// Exact Quine-McCluskey + Petrick Prime Implicant Minimization
// =============================================================================

/// Returns minimal list of `(mask, bits)` prime implicants.
/// When `target_one == true`, minimizes `One` cells (SOP); when `false`, minimizes `Zero` cells (POS).
fn quine_mccluskey_minimize(n: usize, cells: &[TruthCell], target_one: bool) -> Vec<(u32, u32)> {
    let full_mask = if n >= 32 { u32::MAX } else { (1u32 << n) - 1 };
    let target = if target_one {
        TruthCell::One
    } else {
        TruthCell::Zero
    };

    let mut required: Vec<u32> = Vec::new();
    let mut initial: BTreeSet<(u32, u32)> = BTreeSet::new();

    for (row, &cell) in cells.iter().enumerate() {
        if cell == target {
            required.push(row as u32);
            initial.insert((full_mask, row as u32));
        } else if cell == TruthCell::DontCare {
            initial.insert((full_mask, row as u32));
        }
    }

    if required.is_empty() {
        return Vec::new();
    }
    if initial.len() == (1usize << n) {
        return vec![(0, 0)]; // Constant 1 (or 0 in POS)
    }

    // Iterative merging of implicants sharing the same mask and differing in 1 active bit
    let mut current = initial;
    let mut primes: BTreeSet<(u32, u32)> = BTreeSet::new();

    loop {
        let items: Vec<(u32, u32)> = current.iter().copied().collect();
        let mut combined: HashSet<(u32, u32)> = HashSet::new();
        let mut next: BTreeSet<(u32, u32)> = BTreeSet::new();

        for i in 0..items.len() {
            let (m1, b1) = items[i];
            for &(m2, b2) in &items[(i + 1)..] {
                if m1 != m2 {
                    continue;
                }
                let diff = (b1 ^ b2) & m1;
                if diff.count_ones() == 1 {
                    let new_mask = m1 & !diff;
                    let new_bits = b1 & new_mask;
                    next.insert((new_mask, new_bits));
                    combined.insert((m1, b1));
                    combined.insert((m2, b2));
                }
            }
        }

        for item in items {
            if !combined.contains(&item) {
                primes.insert(item);
            }
        }

        if next.is_empty() {
            break;
        }
        current = next;
    }

    // Filter to prime implicants that cover at least one required minterm
    let prime_list: Vec<(u32, u32)> = primes
        .into_iter()
        .filter(|&(mask, bits)| required.iter().any(|&r| (r & mask) == bits))
        .collect();

    if prime_list.is_empty() {
        return Vec::new();
    }

    // Step 1: Extract essential prime implicants
    let mut selected: Vec<(u32, u32)> = Vec::new();
    let mut uncovered: HashSet<u32> = required.iter().copied().collect();

    loop {
        let mut found_essential: Option<(u32, u32)> = None;
        for &row in &uncovered {
            let mut covering_idx: Option<usize> = None;
            let mut count = 0usize;
            for (idx, &(m, b)) in prime_list.iter().enumerate() {
                if (row & m) == b {
                    count += 1;
                    covering_idx = Some(idx);
                    if count > 1 {
                        break;
                    }
                }
            }
            if count == 1 {
                found_essential = Some(prime_list[covering_idx.unwrap()]);
                break;
            }
        }
        let Some((em, eb)) = found_essential else {
            break;
        };
        if !selected.contains(&(em, eb)) {
            selected.push((em, eb));
        }
        uncovered.retain(|&r| (r & em) != eb);
        if uncovered.is_empty() {
            break;
        }
    }

    // Step 2: Exact Petrick cover (for <= 12 remaining minterms) or greedy cover
    if !uncovered.is_empty() {
        let remaining_rows: Vec<u32> = uncovered.iter().copied().collect();
        let candidate_primes: Vec<(u32, u32)> = prime_list
            .iter()
            .copied()
            .filter(|p| !selected.contains(p))
            .filter(|&(m, b)| remaining_rows.iter().any(|&r| (r & m) == b))
            .collect();

        if remaining_rows.len() <= 10 && candidate_primes.len() <= 20 {
            let mut best: Option<Vec<usize>> = None;
            let mut best_cost: (usize, u32) = (usize::MAX, u32::MAX);
            petrick_search(
                0,
                &remaining_rows,
                &candidate_primes,
                &mut Vec::new(),
                &mut best,
                &mut best_cost,
            );
            if let Some(indices) = best {
                for idx in indices {
                    selected.push(candidate_primes[idx]);
                }
            }
        } else {
            // Greedy set cover picking largest coverage / fewest literals
            let mut rem = uncovered;
            while !rem.is_empty() {
                let best_p = candidate_primes
                    .iter()
                    .copied()
                    .max_by_key(|&(m, b)| {
                        let cov = rem.iter().filter(|&&r| (r & m) == b).count();
                        (cov, std::cmp::Reverse(m.count_ones()))
                    });
                let Some((bm, bb)) = best_p else { break };
                selected.push((bm, bb));
                rem.retain(|&r| (r & bm) != bb);
            }
        }
    }

    // Deterministic order: larger cubes (fewer literals) first, then lexicographical
    selected.sort_by_key(|&(m, b)| (m.count_ones(), std::cmp::Reverse(b), m));
    selected
}

fn petrick_search(
    row_idx: usize,
    rows: &[u32],
    primes: &[(u32, u32)],
    chosen: &mut Vec<usize>,
    best: &mut Option<Vec<usize>>,
    best_cost: &mut (usize, u32),
) {
    let cur_literals: u32 = chosen.iter().map(|&i| primes[i].0.count_ones()).sum();
    let cur_cost = (chosen.len(), cur_literals);
    if cur_cost >= *best_cost {
        return;
    }
    if row_idx >= rows.len() {
        *best_cost = cur_cost;
        *best = Some(chosen.clone());
        return;
    }
    let row = rows[row_idx];
    // Already covered by an earlier chosen prime?
    if chosen.iter().any(|&i| (row & primes[i].0) == primes[i].1) {
        petrick_search(row_idx + 1, rows, primes, chosen, best, best_cost);
        return;
    }
    for (p_idx, &(m, b)) in primes.iter().enumerate() {
        if (row & m) == b {
            chosen.push(p_idx);
            petrick_search(row_idx + 1, rows, primes, chosen, best, best_cost);
            chosen.pop();
        }
    }
}

fn covered_rows(n: usize, mask: u32, bits: u32) -> Vec<usize> {
    (0..(1usize << n))
        .filter(|&r| ((r as u32) & mask) == bits)
        .collect()
}

fn format_product_term(inputs: &[String], mask: u32, bits: u32) -> String {
    let n = inputs.len();
    if mask == 0 {
        return "1".into();
    }
    let mut parts = Vec::new();
    for (i, name) in inputs.iter().enumerate() {
        let bit_pos = n - 1 - i;
        if ((mask >> bit_pos) & 1) != 0 {
            let val = (bits >> bit_pos) & 1;
            if val == 1 {
                parts.push(name.clone());
            } else {
                parts.push(format!("{name}'"));
            }
        }
    }
    let compact = inputs.iter().all(|s| s.len() == 1);
    if compact {
        parts.join("")
    } else {
        parts.join("·")
    }
}

fn format_sum_term(inputs: &[String], mask: u32, bits: u32) -> String {
    let n = inputs.len();
    if mask == 0 {
        return "0".into();
    }
    let mut parts = Vec::new();
    for (i, name) in inputs.iter().enumerate() {
        let bit_pos = n - 1 - i;
        if ((mask >> bit_pos) & 1) != 0 {
            let val = (bits >> bit_pos) & 1;
            // In POS maxterm: 0 -> X, 1 -> X'
            if val == 0 {
                parts.push(name.clone());
            } else {
                parts.push(format!("{name}'"));
            }
        }
    }
    format!("({})", parts.join(" + "))
}

fn format_sop(imps: &[Implicant]) -> String {
    if imps.is_empty() {
        return "0".into();
    }
    if imps.iter().any(|i| i.mask == 0) {
        return "1".into();
    }
    imps.iter()
        .map(|i| i.term.as_str())
        .collect::<Vec<_>>()
        .join(" + ")
}

fn format_pos(imps: &[Implicant]) -> String {
    if imps.is_empty() {
        return "1".into();
    }
    if imps.iter().any(|i| i.mask == 0) {
        return "0".into();
    }
    imps.iter()
        .map(|i| i.term.as_str())
        .collect::<Vec<_>>()
        .join(" · ")
}

fn format_pure_nand(inputs: &[String], sop_imps: &[Implicant]) -> String {
    if sop_imps.is_empty() {
        return "0".into();
    }
    if sop_imps.iter().any(|i| i.mask == 0) {
        return "1".into();
    }
    let n = inputs.len();
    let format_term_lits = |imp: &Implicant| -> Vec<String> {
        let mut lits = Vec::new();
        for (i, nm) in inputs.iter().enumerate() {
            let pos = n - 1 - i;
            if ((imp.mask >> pos) & 1) != 0 {
                let v = (imp.bits >> pos) & 1;
                if v == 1 {
                    lits.push(nm.clone());
                } else {
                    lits.push(format!("NAND({nm}, {nm})"));
                }
            }
        }
        lits
    };

    if sop_imps.len() == 1 {
        let lits = format_term_lits(&sop_imps[0]);
        if lits.len() == 1 {
            return lits[0].clone();
        }
        let inner = format!("NAND({})", lits.join(", "));
        return format!("NAND({inner}, {inner})");
    }

    let mut outer_args = Vec::new();
    for imp in sop_imps {
        let lits = format_term_lits(imp);
        if lits.len() == 1 {
            // Single literal L fed into outer NAND needs L'
            let pos = imp.mask.trailing_zeros() as usize;
            let var_idx = n - 1 - pos;
            let nm = &inputs[var_idx];
            if ((imp.bits >> pos) & 1) == 1 {
                outer_args.push(format!("NAND({nm}, {nm})"));
            } else {
                outer_args.push(nm.clone());
            }
        } else {
            outer_args.push(format!("NAND({})", lits.join(", ")));
        }
    }
    format!("NAND({})", outer_args.join(", "))
}

// =============================================================================
// Gray-Code Karnaugh Map Grid & Exact Toroidal Loop Extraction (2/3/4 vars)
// =============================================================================

fn build_kmap_grid(
    inputs: &[String],
    cells: &[TruthCell],
    sop_imps: &[Implicant],
) -> KMapGrid {
    let n = inputs.len();
    let (row_count_vars, col_count_vars) = match n {
        2 => (1, 1),
        3 => (1, 2),
        _ => (2, 2),
    };
    let gray1 = [0usize, 1];
    let gray2 = [0usize, 1, 3, 2];

    let row_gray: &[usize] = if row_count_vars == 1 { &gray1 } else { &gray2 };
    let col_gray: &[usize] = if col_count_vars == 1 { &gray1 } else { &gray2 };

    let row_vars = inputs[0..row_count_vars].to_vec();
    let col_vars = inputs[row_count_vars..n].to_vec();
    let row_labels: Vec<String> = row_gray
        .iter()
        .map(|&g| format!("{g:0width$b}", width = row_count_vars))
        .collect();
    let col_labels: Vec<String> = col_gray
        .iter()
        .map(|&g| format!("{g:0width$b}", width = col_count_vars))
        .collect();

    let mut grid_cells = Vec::with_capacity(row_gray.len());
    for &rg in row_gray {
        let mut row_vec = Vec::with_capacity(col_gray.len());
        for &cg in col_gray {
            let row_index = (rg << col_count_vars) | cg;
            row_vec.push(KMapCell {
                row_index,
                value: cells.get(row_index).copied().unwrap_or(TruthCell::Zero),
            });
        }
        grid_cells.push(row_vec);
    }

    let mut loops = Vec::new();
    for (imp_idx, imp) in sop_imps.iter().enumerate() {
        let mut r_set: BTreeSet<usize> = BTreeSet::new();
        let mut c_set: BTreeSet<usize> = BTreeSet::new();
        let mut covered_set: HashSet<usize> = imp.cells.iter().copied().collect();

        for (r_pos, row_vec) in grid_cells.iter().enumerate() {
            for (c_pos, cell) in row_vec.iter().enumerate() {
                if covered_set.contains(&cell.row_index) {
                    r_set.insert(r_pos);
                    c_set.insert(c_pos);
                }
            }
        }
        covered_set.clear();

        if r_set.is_empty() || c_set.is_empty() {
            continue;
        }
        let (row_start, row_span, wraps_row) = gray_axis_span(&r_set, row_gray.len());
        let (col_start, col_span, wraps_col) = gray_axis_span(&c_set, col_gray.len());

        loops.push(KMapLoop {
            implicant_index: imp_idx,
            color_index: imp_idx % 6,
            term: imp.term.clone(),
            row_start,
            row_span,
            col_start,
            col_span,
            wraps_row,
            wraps_col,
            cell_indices: imp.cells.clone(),
        });
    }

    KMapGrid {
        row_vars,
        col_vars,
        row_labels,
        col_labels,
        cells: grid_cells,
        loops,
    }
}

/// Computes exact contiguous or wrap-around interval `(start, span, wraps)` on a 2- or 4-cell Gray axis.
fn gray_axis_span(indices: &BTreeSet<usize>, axis_len: usize) -> (usize, usize, bool) {
    let len = indices.len();
    if len >= axis_len {
        return (0, axis_len, false);
    }
    if len == 1 {
        let v = *indices.iter().next().unwrap();
        return (v, 1, false);
    }
    // Size 2 on a 4-cell Gray axis: {0, 3} wraps bottom->top or right->left!
    if axis_len == 4 && len == 2 && indices.contains(&0) && indices.contains(&3) {
        return (3, 2, true);
    }
    let min_v = *indices.iter().next().unwrap();
    (min_v, len, false)
}

// =============================================================================
// Boolean Expression Parser (supports A'B + AB', ~(A&B)^C, (A+B)(C+D), 0/1)
// =============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
enum Token {
    Var(String),
    Const(bool),
    NotPrefix,  // ~ ! ¬
    NotPostfix, // '
    And,        // * & · ∧
    Or,         // + | ∨
    Xor,        // ^ ⊕
    LParen,
    RParen,
}

#[derive(Debug, Clone)]
enum Expr {
    Const(bool),
    Var(String),
    Not(Box<Expr>),
    And(Box<Expr>, Box<Expr>),
    Or(Box<Expr>, Box<Expr>),
    Xor(Box<Expr>, Box<Expr>),
}

impl Expr {
    fn eval(&self, env: &HashMap<String, bool>) -> bool {
        match self {
            Self::Const(v) => *v,
            Self::Var(name) => *env.get(name).unwrap_or(&false),
            Self::Not(e) => !e.eval(env),
            Self::And(a, b) => a.eval(env) && b.eval(env),
            Self::Or(a, b) => a.eval(env) || b.eval(env),
            Self::Xor(a, b) => a.eval(env) ^ b.eval(env),
        }
    }

    fn collect_vars(&self, out: &mut BTreeSet<String>) {
        match self {
            Self::Const(_) => {}
            Self::Var(name) => {
                out.insert(name.clone());
            }
            Self::Not(e) => e.collect_vars(out),
            Self::And(a, b) | Self::Or(a, b) | Self::Xor(a, b) => {
                a.collect_vars(out);
                b.collect_vars(out);
            }
        }
    }
}

fn tokenize_expr(input: &str) -> Result<Vec<Token>, String> {
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    let mut raw: Vec<Token> = Vec::new();

    while i < chars.len() {
        let ch = chars[i];
        if ch.is_whitespace() {
            i += 1;
            continue;
        }
        match ch {
            '0' => {
                raw.push(Token::Const(false));
                i += 1;
            }
            '1' => {
                raw.push(Token::Const(true));
                i += 1;
            }
            '~' | '!' | '¬' => {
                raw.push(Token::NotPrefix);
                i += 1;
            }
            '\'' | '′' => {
                raw.push(Token::NotPostfix);
                i += 1;
            }
            '*' | '&' | '·' | '∧' => {
                raw.push(Token::And);
                i += 1;
            }
            '+' | '|' | '∨' => {
                raw.push(Token::Or);
                i += 1;
            }
            '^' | '⊕' => {
                raw.push(Token::Xor);
                i += 1;
            }
            '(' => {
                raw.push(Token::LParen);
                i += 1;
            }
            ')' => {
                raw.push(Token::RParen);
                i += 1;
            }
            c if c.is_ascii_alphabetic() || c == '_' => {
                let start = i;
                i += 1;
                while i < chars.len()
                    && (chars[i].is_ascii_alphanumeric() || chars[i] == '_')
                {
                    i += 1;
                }
                let word: String = chars[start..i].iter().collect();
                let upper = word.to_ascii_uppercase();
                match upper.as_str() {
                    "AND" => raw.push(Token::And),
                    "OR" => raw.push(Token::Or),
                    "XOR" => raw.push(Token::Xor),
                    "NOT" => raw.push(Token::NotPrefix),
                    _ => {
                        // Textbook juxtaposition: pure uppercase multi-letter like "ABC" -> A, B, C
                        if word.len() > 1 && word.chars().all(|c| c.is_ascii_uppercase()) {
                            for ch_var in word.chars() {
                                raw.push(Token::Var(ch_var.to_string()));
                            }
                        } else {
                            raw.push(Token::Var(word));
                        }
                    }
                }
            }
            other => {
                return Err(format!("布尔表达式包含无法识别的字符: '{other}'"));
            }
        }
    }

    // Insert implicit AND tokens between adjacent atoms: `A B`, `A' B`, `A (B+C)`, `) (`, `) A`, `A ~B`
    let mut tokens = Vec::with_capacity(raw.len() * 2);
    for tok in raw {
        if let Some(prev) = tokens.last() {
            let prev_ends_atom = matches!(
                prev,
                Token::Var(_) | Token::Const(_) | Token::RParen | Token::NotPostfix
            );
            let next_starts_atom = matches!(
                tok,
                Token::Var(_) | Token::Const(_) | Token::LParen | Token::NotPrefix
            );
            if prev_ends_atom && next_starts_atom {
                tokens.push(Token::And);
            }
        }
        tokens.push(tok);
    }
    Ok(tokens)
}

struct Parser {
    tokens: Vec<Token>,
    pos: usize,
}

impl Parser {
    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.pos)
    }

    fn parse_or(&mut self) -> Result<Expr, String> {
        let mut left = self.parse_xor()?;
        while matches!(self.peek(), Some(Token::Or)) {
            self.pos += 1;
            let right = self.parse_xor()?;
            left = Expr::Or(Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn parse_xor(&mut self) -> Result<Expr, String> {
        let mut left = self.parse_and()?;
        while matches!(self.peek(), Some(Token::Xor)) {
            self.pos += 1;
            let right = self.parse_and()?;
            left = Expr::Xor(Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn parse_and(&mut self) -> Result<Expr, String> {
        let mut left = self.parse_unary()?;
        while matches!(self.peek(), Some(Token::And)) {
            self.pos += 1;
            let right = self.parse_unary()?;
            left = Expr::And(Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn parse_unary(&mut self) -> Result<Expr, String> {
        if matches!(self.peek(), Some(Token::NotPrefix)) {
            self.pos += 1;
            let inner = self.parse_unary()?;
            return Ok(Expr::Not(Box::new(inner)));
        }
        let mut atom = self.parse_primary()?;
        while matches!(self.peek(), Some(Token::NotPostfix)) {
            self.pos += 1;
            atom = Expr::Not(Box::new(atom));
        }
        Ok(atom)
    }

    fn parse_primary(&mut self) -> Result<Expr, String> {
        match self.peek().cloned() {
            Some(Token::Var(v)) => {
                self.pos += 1;
                Ok(Expr::Var(v))
            }
            Some(Token::Const(b)) => {
                self.pos += 1;
                Ok(Expr::Const(b))
            }
            Some(Token::LParen) => {
                self.pos += 1;
                let inner = self.parse_or()?;
                if !matches!(self.peek(), Some(Token::RParen)) {
                    return Err("布尔表达式缺少右括号 ')'".to_string());
                }
                self.pos += 1;
                Ok(inner)
            }
            _ => Err("布尔表达式语法不完整，缺少操作数".to_string()),
        }
    }
}

/// Parses a boolean expression (e.g. `"A'B + AB'"` or `"F = ~(A & B) ^ C"`) into full K-map & Q-M analysis.
pub fn parse_boolean_expression(
    expr_str: &str,
    default_output_name: Option<&str>,
) -> Result<CombinationalAnalysis, String> {
    let trimmed = expr_str.trim();
    if trimmed.is_empty() {
        return Err("请输入布尔表达式，例如 A'B + AB'".to_string());
    }
    let (out_name, rhs) = if let Some((lhs, right)) = trimmed.split_once('=') {
        let lhs_clean = lhs.trim();
        let name = if lhs_clean.is_empty() {
            default_output_name.unwrap_or("F").to_string()
        } else {
            lhs_clean.to_string()
        };
        (name, right.trim())
    } else {
        (default_output_name.unwrap_or("F").to_string(), trimmed)
    };

    let tokens = tokenize_expr(rhs)?;
    if tokens.is_empty() {
        return Err("布尔表达式内容为空".to_string());
    }
    let mut parser = Parser { tokens, pos: 0 };
    let ast = parser.parse_or()?;
    if parser.pos < parser.tokens.len() {
        return Err("布尔表达式末尾存在多余符号，请检查括号或运算符".to_string());
    }

    let mut vars_set = BTreeSet::new();
    ast.collect_vars(&mut vars_set);
    let inputs: Vec<String> = if vars_set.is_empty() {
        vec!["A".into(), "B".into()]
    } else {
        vars_set.into_iter().collect()
    };

    if inputs.len() > 6 {
        return Err(format!(
            "布尔表达式变量数为 {}，目前最多支持 6 个变量",
            inputs.len()
        ));
    }

    let n = inputs.len();
    let num_rows = 1usize << n;
    let mut cells = Vec::with_capacity(num_rows);
    let mut env = HashMap::with_capacity(n);

    for row in 0..num_rows {
        for (i, v) in inputs.iter().enumerate() {
            let bit = ((row >> (n - 1 - i)) & 1) != 0;
            env.insert(v.clone(), bit);
        }
        cells.push(if ast.eval(&env) {
            TruthCell::One
        } else {
            TruthCell::Zero
        });
    }

    analyze_truth_table(
        inputs,
        vec![TruthTableOutput {
            name: out_name,
            cells,
        }],
        None,
        false,
    )
}
