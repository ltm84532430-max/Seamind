use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::analyzer::{analyze_truth_table, TruthTableOutput};
use crate::model::{ComponentAttrs, EdaCircuit, EdaComponentKind, EdaNode, EdaProject, EdaWire};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SynthesisMode {
    Standard,
    PureNand,
}

impl Default for SynthesisMode {
    fn default() -> Self {
        Self::Standard
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SynthesizeRequest {
    pub name: String,
    pub inputs: Vec<String>,
    pub outputs: Vec<TruthTableOutput>,
    #[serde(default)]
    pub mode: SynthesisMode,
}

fn push_wire(
    wires: &mut Vec<EdaWire>,
    wseq: &mut usize,
    fnid: &str,
    fp: &str,
    tnid: &str,
    tp: &str,
) {
    *wseq += 1;
    wires.push(EdaWire {
        id: format!("sw_{}", *wseq),
        from_node_id: fnid.to_string(),
        from_port: fp.to_string(),
        to_node_id: tnid.to_string(),
        to_port: tp.to_string(),
    });
}

/// Spine-Bus Automatic Circuit Synthesizer (Standard AND/OR/NOT or Pure-NAND gate library).
/// Clean-room textbook PLA/spine layout:
///   x = 40  : Input pins
///   x = 170 : Complement spine generators (NOT or 2-in NAND(x,x))
///   x = 340 : Deduplicated product-term gates (AND or NAND)
///   x = 570 : Sum gates per output (OR or NAND)
///   x = 760 : Output pins
pub fn synthesize_project(req: &SynthesizeRequest) -> Result<EdaProject, String> {
    let analysis = analyze_truth_table(req.inputs.clone(), req.outputs.clone(), None, false)?;
    let n = analysis.inputs.len();
    let mode = req.mode;

    let mut nodes: Vec<EdaNode> = Vec::new();
    let mut wires: Vec<EdaWire> = Vec::new();
    let mut wire_seq = 0usize;
    let mut gate_seq = 0usize;

    // 1. Place InputPins along left spine
    let mut pos_rail: Vec<(String, String)> = Vec::with_capacity(n);
    for (i, inp_name) in analysis.inputs.iter().enumerate() {
        let nid = format!("in_{i}");
        nodes.push(EdaNode {
            id: nid.clone(),
            kind: EdaComponentKind::InputPin,
            label: inp_name.clone(),
            x: 40,
            y: 50 + (i as i32) * 76,
            attrs: ComponentAttrs::default(),
        });
        pos_rail.push((nid, "out".into()));
    }

    // Lazily create inverted rail per input variable only if needed
    let mut neg_rail: HashMap<usize, (String, String)> = HashMap::new();
    let get_neg_rail = |var_idx: usize,
                        pos_rail: &[(String, String)],
                        neg_rail: &mut HashMap<usize, (String, String)>,
                        nodes: &mut Vec<EdaNode>,
                        wires: &mut Vec<EdaWire>,
                        wseq: &mut usize|
     -> (String, String) {
        if let Some(existing) = neg_rail.get(&var_idx) {
            return existing.clone();
        }
        let inv_id = format!("inv_{var_idx}");
        let y = 50 + (var_idx as i32) * 76;
        let (src_n, src_p) = &pos_rail[var_idx];
        match mode {
            SynthesisMode::Standard => {
                nodes.push(EdaNode {
                    id: inv_id.clone(),
                    kind: EdaComponentKind::Not,
                    label: format!("{}̅", analysis.inputs[var_idx]),
                    x: 170,
                    y,
                    attrs: ComponentAttrs::default(),
                });
                *wseq += 1;
                wires.push(EdaWire {
                    id: format!("sw_{}", *wseq),
                    from_node_id: src_n.clone(),
                    from_port: src_p.clone(),
                    to_node_id: inv_id.clone(),
                    to_port: "a".into(),
                });
            }
            SynthesisMode::PureNand => {
                nodes.push(EdaNode {
                    id: inv_id.clone(),
                    kind: EdaComponentKind::Nand,
                    label: format!("{}̅", analysis.inputs[var_idx]),
                    x: 170,
                    y,
                    attrs: ComponentAttrs {
                        num_inputs: 2,
                        ..ComponentAttrs::default()
                    },
                });
                for port in ["a", "b"] {
                    *wseq += 1;
                    wires.push(EdaWire {
                        id: format!("sw_{}", *wseq),
                        from_node_id: src_n.clone(),
                        from_port: src_p.clone(),
                        to_node_id: inv_id.clone(),
                        to_port: port.into(),
                    });
                }
            }
        }
        let res = (inv_id, "out".to_string());
        neg_rail.insert(var_idx, res.clone());
        res
    };

    // Helper: create a multi-input gate cascade (supports > 4 inputs via balanced tree)
    let make_gate_tree = |kind: EdaComponentKind,
                          sources: &[(String, String)],
                          base_x: i32,
                          base_y: i32,
                          nodes: &mut Vec<EdaNode>,
                          wires: &mut Vec<EdaWire>,
                          gseq: &mut usize,
                          wseq: &mut usize|
     -> (String, String) {
        let port_names = ["a", "b", "c", "d"];
        if sources.len() <= 4 {
            *gseq += 1;
            let gid = format!("g_{}", *gseq);
            let k = sources.len().max(2) as u8;
            nodes.push(EdaNode {
                id: gid.clone(),
                kind,
                label: format!("G{}", *gseq),
                x: base_x,
                y: base_y,
                attrs: ComponentAttrs {
                    num_inputs: k,
                    ..ComponentAttrs::default()
                },
            });
            for (idx, (sn, sp)) in sources.iter().enumerate() {
                *wseq += 1;
                wires.push(EdaWire {
                    id: format!("sw_{}", *wseq),
                    from_node_id: sn.clone(),
                    from_port: sp.clone(),
                    to_node_id: gid.clone(),
                    to_port: port_names[idx].into(),
                });
            }
            return (gid, "out".into());
        }

        // Split into first 4 + rest
        let chunk1 = &sources[0..4];
        let rest = &sources[4..];
        *gseq += 1;
        let g1 = format!("g_{}", *gseq);
        nodes.push(EdaNode {
            id: g1.clone(),
            kind,
            label: format!("G{}", *gseq),
            x: base_x - 30,
            y: base_y - 16,
            attrs: ComponentAttrs {
                num_inputs: 4,
                ..ComponentAttrs::default()
            },
        });
        for (idx, (sn, sp)) in chunk1.iter().enumerate() {
            *wseq += 1;
            wires.push(EdaWire {
                id: format!("sw_{}", *wseq),
                from_node_id: sn.clone(),
                from_port: sp.clone(),
                to_node_id: g1.clone(),
                to_port: port_names[idx].into(),
            });
        }

        // In PureNand cascading, NAND(NAND(a,b,c,d), e) != NAND(a,b,c,d,e)!
        // Must invert intermediate NAND output via NAND(g1, g1) to restore positive AND before final NAND.
        let stage1_out = if kind == EdaComponentKind::Nand {
            *gseq += 1;
            let inv = format!("g_{}", *gseq);
            nodes.push(EdaNode {
                id: inv.clone(),
                kind: EdaComponentKind::Nand,
                label: format!("G{}", *gseq),
                x: base_x + 45,
                y: base_y - 16,
                attrs: ComponentAttrs {
                    num_inputs: 2,
                    ..ComponentAttrs::default()
                },
            });
            for p in ["a", "b"] {
                *wseq += 1;
                wires.push(EdaWire {
                    id: format!("sw_{}", *wseq),
                    from_node_id: g1.clone(),
                    from_port: "out".into(),
                    to_node_id: inv.clone(),
                    to_port: p.into(),
                });
            }
            (inv, "out".to_string())
        } else {
            (g1, "out".to_string())
        };

        let mut combined_srcs = vec![stage1_out];
        combined_srcs.extend_from_slice(rest);

        *gseq += 1;
        let g2 = format!("g_{}", *gseq);
        nodes.push(EdaNode {
            id: g2.clone(),
            kind,
            label: format!("G{}", *gseq),
            x: base_x + 120,
            y: base_y + 12,
            attrs: ComponentAttrs {
                num_inputs: combined_srcs.len().clamp(2, 4) as u8,
                ..ComponentAttrs::default()
            },
        });
        for (idx, (sn, sp)) in combined_srcs.iter().take(4).enumerate() {
            *wseq += 1;
            wires.push(EdaWire {
                id: format!("sw_{}", *wseq),
                from_node_id: sn.clone(),
                from_port: sp.clone(),
                to_node_id: g2.clone(),
                to_port: port_names[idx].into(),
            });
        }
        (g2, "out".into())
    };

    // 2. Deduplicated product-term column (x = 340)
    // Key: (mask, bits) -> (node_id, port_id, is_inverted_output)
    let mut prod_cache: HashMap<(u32, u32), (String, String, bool)> = HashMap::new();
    let mut prod_y = 50i32;

    for res in &analysis.results {
        for imp in &res.sop_implicants {
            if imp.mask == 0 || prod_cache.contains_key(&(imp.mask, imp.bits)) {
                continue;
            }
            let mut lits: Vec<(String, String)> = Vec::new();
            for i in 0..n {
                let bit_pos = n - 1 - i;
                if ((imp.mask >> bit_pos) & 1) != 0 {
                    let v = (imp.bits >> bit_pos) & 1;
                    if v == 1 {
                        lits.push(pos_rail[i].clone());
                    } else {
                        lits.push(get_neg_rail(
                            i,
                            &pos_rail,
                            &mut neg_rail,
                            &mut nodes,
                            &mut wires,
                            &mut wire_seq,
                        ));
                    }
                }
            }
            if lits.len() == 1 {
                // Single literal: store positive signal (not inverted)
                prod_cache.insert((imp.mask, imp.bits), (lits[0].0.clone(), lits[0].1.clone(), false));
            } else {
                let g_kind = match mode {
                    SynthesisMode::Standard => EdaComponentKind::And,
                    SynthesisMode::PureNand => EdaComponentKind::Nand,
                };
                let (gn, gp) = make_gate_tree(
                    g_kind,
                    &lits,
                    340,
                    prod_y,
                    &mut nodes,
                    &mut wires,
                    &mut gate_seq,
                    &mut wire_seq,
                );
                prod_y += 72;
                let inverted = mode == SynthesisMode::PureNand;
                prod_cache.insert((imp.mask, imp.bits), (gn, gp, inverted));
            }
        }
    }

    // 3. Sum gates (x = 570) + OutputPins (x = 760)
    for (o_idx, res) in analysis.results.iter().enumerate() {
        let out_y = 60 + (o_idx as i32) * 110;
        let out_id = format!("out_{o_idx}");
        nodes.push(EdaNode {
            id: out_id.clone(),
            kind: EdaComponentKind::OutputPin,
            label: res.name.clone(),
            x: 760,
            y: out_y,
            attrs: ComponentAttrs::default(),
        });

        let imps = &res.sop_implicants;
        if imps.is_empty() || imps.iter().any(|i| i.mask == 0) {
            let const_val = if imps.is_empty() { 0 } else { 1 };
            gate_seq += 1;
            let cid = format!("const_{gate_seq}");
            nodes.push(EdaNode {
                id: cid.clone(),
                kind: EdaComponentKind::Constant,
                label: format!("K{const_val}"),
                x: 570,
                y: out_y,
                attrs: ComponentAttrs {
                    constant_value: const_val,
                    ..ComponentAttrs::default()
                },
            });
            push_wire(&mut wires, &mut wire_seq, &cid, "out", &out_id, "in");
            continue;
        }

        if imps.len() == 1 {
            let imp = &imps[0];
            let (pn, pp, is_inv) = prod_cache.get(&(imp.mask, imp.bits)).unwrap().clone();
            if is_inv {
                // PureNand single multi-literal product term: invert once via NAND(t,t)
                gate_seq += 1;
                let inv = format!("g_{gate_seq}");
                nodes.push(EdaNode {
                    id: inv.clone(),
                    kind: EdaComponentKind::Nand,
                    label: format!("G{gate_seq}"),
                    x: 570,
                    y: out_y,
                    attrs: ComponentAttrs {
                        num_inputs: 2,
                        ..ComponentAttrs::default()
                    },
                });
                push_wire(&mut wires, &mut wire_seq, &pn, &pp, &inv, "a");
                push_wire(&mut wires, &mut wire_seq, &pn, &pp, &inv, "b");
                push_wire(&mut wires, &mut wire_seq, &inv, "out", &out_id, "in");
            } else {
                push_wire(&mut wires, &mut wire_seq, &pn, &pp, &out_id, "in");
            }
            continue;
        }

        // Multiple implicants: Standard -> OR; PureNand -> NAND(t1', t2', ...)
        match mode {
            SynthesisMode::Standard => {
                let srcs: Vec<(String, String)> = imps
                    .iter()
                    .map(|imp| {
                        let (pn, pp, _) = prod_cache.get(&(imp.mask, imp.bits)).unwrap();
                        (pn.clone(), pp.clone())
                    })
                    .collect();
                let (sn, sp) = make_gate_tree(
                    EdaComponentKind::Or,
                    &srcs,
                    570,
                    out_y,
                    &mut nodes,
                    &mut wires,
                    &mut gate_seq,
                    &mut wire_seq,
                );
                push_wire(&mut wires, &mut wire_seq, &sn, &sp, &out_id, "in");
            }
            SynthesisMode::PureNand => {
                // Every multi-literal product term in PureNand already outputs t' (!term).
                // For a single-literal term L, supply its complement L' so NAND(..., L', ...) = ... + L!
                let mut inv_srcs: Vec<(String, String)> = Vec::with_capacity(imps.len());
                for imp in imps {
                    let (pn, pp, is_inv) = prod_cache.get(&(imp.mask, imp.bits)).unwrap().clone();
                    if is_inv {
                        inv_srcs.push((pn, pp));
                    } else {
                        let bit_pos = imp.mask.trailing_zeros() as usize;
                        let var_idx = n - 1 - bit_pos;
                        if ((imp.bits >> bit_pos) & 1) == 1 {
                            inv_srcs.push(get_neg_rail(
                                var_idx,
                                &pos_rail,
                                &mut neg_rail,
                                &mut nodes,
                                &mut wires,
                                &mut wire_seq,
                            ));
                        } else {
                            inv_srcs.push(pos_rail[var_idx].clone());
                        }
                    }
                }
                // Build balanced NAND sum tree (if >4 terms: NAND(t1'..t4') -> invert -> NAND(...))
                let (sn, sp) = build_pure_nand_sum_tree(
                    &inv_srcs,
                    570,
                    out_y,
                    &mut nodes,
                    &mut wires,
                    &mut gate_seq,
                    &mut wire_seq,
                );
                push_wire(&mut wires, &mut wire_seq, &sn, &sp, &out_id, "in");
            }
        }
    }

    let mode_tag = if mode == SynthesisMode::PureNand {
        "纯 NAND 综合"
    } else {
        "最简标准门综合"
    };
    let expr_summary = analysis
        .results
        .iter()
        .map(|r| format!("{} = {}", r.name, r.sop_expression))
        .collect::<Vec<_>>()
        .join(" ; ");

    let title = if req.name.trim().is_empty() {
        format!("自动综合电路 ({mode_tag})")
    } else {
        format!("{} ({mode_tag})", req.name.trim())
    };

    Ok(EdaProject {
        id: format!("synth-{}", if mode == SynthesisMode::PureNand { "nand" } else { "std" }),
        name: title.clone(),
        main_circuit_id: "main".into(),
        circuits: vec![EdaCircuit {
            id: "main".into(),
            name: title,
            description: format!("Quine-McCluskey 自动综合 · {expr_summary}"),
            nodes,
            wires,
        }],
    })
}

/// Computes `OR_i ( !inv_srcs[i] )` using strictly 2..4-input NAND gates (supports >4 implicants!).
fn build_pure_nand_sum_tree(
    inv_srcs: &[(String, String)],
    base_x: i32,
    base_y: i32,
    nodes: &mut Vec<EdaNode>,
    wires: &mut Vec<EdaWire>,
    gseq: &mut usize,
    wseq: &mut usize,
) -> (String, String) {
    let port_names = ["a", "b", "c", "d"];
    if inv_srcs.len() <= 4 {
        *gseq += 1;
        let gid = format!("g_{}", *gseq);
        nodes.push(EdaNode {
            id: gid.clone(),
            kind: EdaComponentKind::Nand,
            label: format!("SUM{}", *gseq),
            x: base_x,
            y: base_y,
            attrs: ComponentAttrs {
                num_inputs: inv_srcs.len().max(2) as u8,
                ..ComponentAttrs::default()
            },
        });
        for (idx, (sn, sp)) in inv_srcs.iter().enumerate() {
            *wseq += 1;
            wires.push(EdaWire {
                id: format!("sw_{}", *wseq),
                from_node_id: sn.clone(),
                from_port: sp.clone(),
                to_node_id: gid.clone(),
                to_port: port_names[idx].into(),
            });
        }
        return (gid, "out".into());
    }

    // Group in chunks of 4: each chunk computes `chunk_or = NAND(t1',t2',t3',t4')`,
    // then invert `chunk_or' = NAND(chunk_or, chunk_or)` so parent NAND ORs all chunks cleanly!
    let mut next_inv_level: Vec<(String, String)> = Vec::new();
    for (c_idx, chunk) in inv_srcs.chunks(4).enumerate() {
        if chunk.len() == 1 {
            next_inv_level.push(chunk[0].clone());
            continue;
        }
        let cy = base_y + (c_idx as i32) * 56 - 24;
        *gseq += 1;
        let g_or = format!("g_{}", *gseq);
        nodes.push(EdaNode {
            id: g_or.clone(),
            kind: EdaComponentKind::Nand,
            label: format!("G{}", *gseq),
            x: base_x - 70,
            y: cy,
            attrs: ComponentAttrs {
                num_inputs: chunk.len() as u8,
                ..ComponentAttrs::default()
            },
        });
        for (idx, (sn, sp)) in chunk.iter().enumerate() {
            *wseq += 1;
            wires.push(EdaWire {
                id: format!("sw_{}", *wseq),
                from_node_id: sn.clone(),
                from_port: sp.clone(),
                to_node_id: g_or.clone(),
                to_port: port_names[idx].into(),
            });
        }
        *gseq += 1;
        let g_inv = format!("g_{}", *gseq);
        nodes.push(EdaNode {
            id: g_inv.clone(),
            kind: EdaComponentKind::Nand,
            label: format!("G{}", *gseq),
            x: base_x,
            y: cy,
            attrs: ComponentAttrs {
                num_inputs: 2,
                ..ComponentAttrs::default()
            },
        });
        for p in ["a", "b"] {
            *wseq += 1;
            wires.push(EdaWire {
                id: format!("sw_{}", *wseq),
                from_node_id: g_or.clone(),
                from_port: "out".into(),
                to_node_id: g_inv.clone(),
                to_port: p.into(),
            });
        }
        next_inv_level.push((g_inv, "out".into()));
    }
    build_pure_nand_sum_tree(
        &next_inv_level,
        base_x + 80,
        base_y,
        nodes,
        wires,
        gseq,
        wseq,
    )
}
