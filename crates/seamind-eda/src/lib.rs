pub mod analyzer;
pub mod export;
pub mod model;
pub mod netlist;
pub mod presets;
pub mod propagator;
pub mod synthesizer;
pub mod value;

pub use analyzer::{
    analyze_truth_table, extract_truth_table_from_session, parse_boolean_expression,
    CombinationalAnalysis, Implicant, KMapCell, KMapGrid, KMapLoop, OutputAnalysis, TruthCell,
    TruthTableOutput,
};
pub use export::{export_nand2tetris_hdl, export_verilog, import_logisim_circ};
pub use model::*;
pub use netlist::CompiledNetlist;
pub use presets::builtin_eda_presets;
pub use propagator::EdaSession;
pub use synthesizer::{synthesize_project, SynthesisMode, SynthesizeRequest};
pub use value::{LogicValue, ShiftMode, WireVisualState};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn four_state_64bit_operations_and_contention() {
        let a = LogicValue::known(8, 0b1010_0101);
        let b = LogicValue::known(8, 0b1010_0011);
        let comb = a.combine(b);
        // Bits 1 & 2 differ -> contention error on those two bits only!
        assert_eq!(comb.error, 0b0000_0110);
        assert_eq!(comb.value, 0b1010_0001);
        assert_eq!(comb.visual_state(), WireVisualState::Error);

        // High-Z X combines cleanly with known driver
        let x8 = LogicValue::unknown(8);
        assert_eq!(x8.combine(a), a);

        // Dominant controlling values: 0 & X = 0, 1 | X = 1
        assert_eq!(LogicValue::ZERO.bit_and(LogicValue::UNKNOWN_1), LogicValue::ZERO);
        assert_eq!(LogicValue::ONE.bit_or(LogicValue::UNKNOWN_1), LogicValue::ONE);
        assert_eq!(LogicValue::ONE.bit_and(LogicValue::UNKNOWN_1), LogicValue::UNKNOWN_1);

        // 64-bit arithmetic with carry
        let big_a = LogicValue::known(64, u64::MAX);
        let big_b = LogicValue::known(64, 1);
        let (sum, cout) = big_a.add_with_carry(big_b, LogicValue::ZERO);
        assert_eq!(sum.value, 0);
        assert_eq!(cout, LogicValue::ONE);
    }

    #[test]
    fn tristate_shared_bus_ram_and_contention_detection() {
        let proj = presets::preset_tristate_bus_ram();
        let mut sess = EdaSession::new(proj).expect("init tristate preset");

        // Initially EN_A=1, EN_B=0 -> DATA_BUS carries SRC_A (0xA5) cleanly via Tunnel!
        let snap = sess.snapshot(&[]).unwrap();
        assert_eq!(snap.port_values["probe_bus:in"].value, 0xA5);
        assert_eq!(snap.port_values["probe_bus:in"].state, WireVisualState::Bus);
        // RAM[2] initialized to 0x56
        assert_eq!(snap.port_values["out_ram:in"].value, 0x56);

        // Clock pulse (rising edge): writes DATA_BUS (0xA5) into RAM[2] and MDR Register!
        sess.tick_clock(1); // 0 -> 1 rising edge
        let snap2 = sess.snapshot(&[]).unwrap();
        assert_eq!(snap2.port_values["out_ram:in"].value, 0xA5);
        assert_eq!(snap2.port_values["out_reg:in"].value, 0xA5);

        // Enable BOTH EN_A=1 and EN_B=1 (0xA5 vs 0x3C) -> RED bus contention (Error)!
        sess.set_input_value(&[], "en_b", 1).unwrap();
        let snap_err = sess.snapshot(&[]).unwrap();
        assert_eq!(snap_err.port_values["probe_bus:in"].state, WireVisualState::Error);
        assert_ne!(snap_err.port_values["probe_bus:in"].error, 0);

        // Disable both EN_A=0 & EN_B=0 -> BLUE floating High-Z (Unknown)!
        sess.set_input_value(&[], "en_a", 0).unwrap();
        sess.set_input_value(&[], "en_b", 0).unwrap();
        let snap_z = sess.snapshot(&[]).unwrap();
        assert_eq!(snap_z.port_values["probe_bus:in"].state, WireVisualState::Unknown);
    }

    #[test]
    fn hierarchical_subcircuit_4bit_rca_and_drilldown() {
        let proj = presets::preset_subcircuit_4bit_rca();
        let mut sess = EdaSession::new(proj).expect("init subcircuit rca4");

        // Default 7 (0111) + 6 (0110) + 0 = 13 (1101 = 0xD), Cout = 0
        let snap = sess.snapshot(&[]).unwrap();
        assert_eq!(snap.port_values["hex_s:in"].value, 13);
        assert_eq!(snap.port_values["cout:in"].value, 0);

        // Drill down into FA_0 instance (bit 0: A0=1, B0=0, Cin=0 -> S=1, Co=0)
        let fa0_snap = sess.snapshot(&["fa0".into()]).unwrap();
        assert_eq!(fa0_snap.breadcrumb.len(), 2);
        assert_eq!(fa0_snap.port_values["sum:in"].value, 1);
        assert_eq!(fa0_snap.port_values["cout:in"].value, 0);

        // Drill down into FA_1 instance (bit 1: A1=1, B1=1, Cin=0 -> S=0, Co=1)
        let fa1_snap = sess.snapshot(&["fa1".into()]).unwrap();
        assert_eq!(fa1_snap.port_values["sum:in"].value, 0);
        assert_eq!(fa1_snap.port_values["cout:in"].value, 1);

        // Change A=15, B=1 -> Sum=0, Cout=1
        sess.set_input_value(&[], "in_a", 15).unwrap();
        sess.set_input_value(&[], "in_b", 1).unwrap();
        let snap2 = sess.snapshot(&[]).unwrap();
        assert_eq!(snap2.port_values["hex_s:in"].value, 0);
        assert_eq!(snap2.port_values["cout:in"].value, 1);
    }

    #[test]
    fn counter_splitter_decoder_and_led_matrix_rom_scanning() {
        let proj = presets::preset_counter_hex_splitter();
        let mut sess = EdaSession::new(proj).unwrap();
        assert_eq!(sess.snapshot(&[]).unwrap().port_values["hex:in"].value, 0);
        assert_eq!(sess.snapshot(&[]).unwrap().port_values["y0:in"].value, 1);

        // 1 full clock cycle (2 half-cycles: 0->1 rising, 1->0 falling) increments counter to 1 -> Y1=1
        sess.tick_clock(2);
        let s1 = sess.snapshot(&[]).unwrap();
        assert_eq!(s1.port_values["hex:in"].value, 1);
        assert_eq!(s1.port_values["y1:in"].value, 1);
        assert_eq!(s1.port_values["y0:in"].value, 0);

        // LED Matrix ROM scanner: 8 rising edges populate all 8 rows of smiley bitmap!
        let mat_proj = presets::preset_led_matrix_rom();
        let mut mat_sess = EdaSession::new(mat_proj).unwrap();
        mat_sess.tick_clock(16); // 8 full clock pulses
        let ms = mat_sess.snapshot(&[]).unwrap();
        assert_eq!(ms.led_matrices.len(), 1);
        assert_eq!(ms.led_matrices[0].rows[0], 0b00111100);
        assert_eq!(ms.led_matrices[0].rows[2], 0b10100101);
    }

    #[test]
    fn detects_oscillating_inverter_ring_and_width_mismatch() {
        // 1. Single inverter feedback loop -> precise oscillation detection!
        let ring = EdaProject {
            id: "ring".into(),
            name: "Ring".into(),
            main_circuit_id: "main".into(),
            circuits: vec![EdaCircuit {
                id: "main".into(),
                name: "Main".into(),
                description: String::new(),
                nodes: vec![
                    EdaNode {
                        id: "inv1".into(),
                        kind: EdaComponentKind::Not,
                        label: "INV1".into(),
                        x: 100,
                        y: 100,
                        attrs: ComponentAttrs::default(),
                    },
                    EdaNode {
                        id: "pull".into(),
                        kind: EdaComponentKind::PullResistor,
                        label: "PD".into(),
                        x: 50,
                        y: 100,
                        attrs: ComponentAttrs::default(),
                    },
                ],
                wires: vec![
                    EdaWire {
                        id: "w_ring".into(),
                        from_node_id: "inv1".into(),
                        from_port: "out".into(),
                        to_node_id: "inv1".into(),
                        to_port: "a".into(),
                    },
                    EdaWire {
                        id: "w_pull".into(),
                        from_node_id: "pull".into(),
                        from_port: "io".into(),
                        to_node_id: "inv1".into(),
                        to_port: "a".into(),
                    },
                ],
            }],
        };
        let sess = EdaSession::new(ring).unwrap();
        let snap = sess.snapshot(&[]).unwrap();
        assert!(snap.oscillating);
        assert!(snap.oscillating_nodes.contains(&"inv1".to_string()));
        assert!(snap.oscillating_wires.contains(&"w_ring".to_string()));

        // 2. Width mismatch: 4-bit input wired directly to 8-bit output
        let mismatch = EdaProject {
            id: "mm".into(),
            name: "Mismatch".into(),
            main_circuit_id: "main".into(),
            circuits: vec![EdaCircuit {
                id: "main".into(),
                name: "Main".into(),
                description: String::new(),
                nodes: vec![
                    EdaNode {
                        id: "in4".into(),
                        kind: EdaComponentKind::InputPin,
                        label: "IN4".into(),
                        x: 0,
                        y: 0,
                        attrs: ComponentAttrs { bit_width: 4, ..Default::default() },
                    },
                    EdaNode {
                        id: "out8".into(),
                        kind: EdaComponentKind::OutputPin,
                        label: "OUT8".into(),
                        x: 100,
                        y: 0,
                        attrs: ComponentAttrs { bit_width: 8, ..Default::default() },
                    },
                ],
                wires: vec![EdaWire {
                    id: "w_bad".into(),
                    from_node_id: "in4".into(),
                    from_port: "out".into(),
                    to_node_id: "out8".into(),
                    to_port: "in".into(),
                }],
            }],
        };
        let msess = EdaSession::new(mismatch).unwrap();
        let msnap = msess.snapshot(&[]).unwrap();
        assert_eq!(msnap.width_mismatches.len(), 1);
        assert_eq!(msnap.wire_values["w_bad"].state, WireVisualState::Error);
    }

    #[test]
    fn quine_mccluskey_kmap_wrap_around_and_boolean_parser() {
        // 1. Parse textbook XOR expression: A'B + AB'
        let xor_an = parse_boolean_expression("Y = A'B + AB'", None).unwrap();
        assert_eq!(xor_an.inputs, vec!["A", "B"]);
        assert_eq!(xor_an.results[0].name, "Y");
        assert_eq!(
            xor_an.outputs[0].cells,
            vec![TruthCell::Zero, TruthCell::One, TruthCell::One, TruthCell::Zero]
        );
        let kmap2 = xor_an.results[0].kmap.as_ref().unwrap();
        assert_eq!(kmap2.cells.len(), 2);
        assert_eq!(kmap2.loops.len(), 2);

        // 2. 4-variable corner wrap-around cube: B'D' covers minterms 0, 2, 8, 10 (four corners -> wraps both row & col!)
        let mut cells = vec![TruthCell::Zero; 16];
        for r in [0usize, 2, 8, 10] {
            cells[r] = TruthCell::One;
        }
        let an = analyze_truth_table(
            vec!["A".into(), "B".into(), "C".into(), "D".into()],
            vec![TruthTableOutput { name: "F".into(), cells }],
            None,
            false,
        )
        .unwrap();
        assert_eq!(an.results[0].sop_implicants.len(), 1);
        assert_eq!(an.results[0].sop_expression, "B'D'");
        let km = an.results[0].kmap.as_ref().unwrap();
        assert_eq!(km.loops.len(), 1);
        assert!(km.loops[0].wraps_row);
        assert!(km.loops[0].wraps_col);

        // 3. Don't-care optimization: minterms 0, 1 with don't-cares 2, 3 -> simplifies to A'!
        let dc_an = analyze_truth_table(
            vec!["A".into(), "B".into(), "C".into()],
            vec![TruthTableOutput {
                name: "Z".into(),
                cells: vec![
                    TruthCell::One,
                    TruthCell::One,
                    TruthCell::DontCare,
                    TruthCell::DontCare,
                    TruthCell::Zero,
                    TruthCell::Zero,
                    TruthCell::Zero,
                    TruthCell::Zero,
                ],
            }],
            None,
            false,
        )
        .unwrap();
        assert_eq!(dc_an.results[0].sop_expression, "A'");
    }

    #[test]
    fn spine_synthesizer_standard_and_pure_nand_match_truth_table_100_percent() {
        // 3-var Full Adder truth table (Sum = odd parity, Cout = majority)
        let inputs = vec!["A".into(), "B".into(), "Cin".into()];
        let sum_cells = vec![
            TruthCell::Zero, TruthCell::One, TruthCell::One, TruthCell::Zero,
            TruthCell::One, TruthCell::Zero, TruthCell::Zero, TruthCell::One,
        ];
        let cout_cells = vec![
            TruthCell::Zero, TruthCell::Zero, TruthCell::Zero, TruthCell::One,
            TruthCell::Zero, TruthCell::One, TruthCell::One, TruthCell::One,
        ];
        let outputs = vec![
            TruthTableOutput { name: "Sum".into(), cells: sum_cells.clone() },
            TruthTableOutput { name: "Cout".into(), cells: cout_cells.clone() },
        ];

        for mode in [SynthesisMode::Standard, SynthesisMode::PureNand] {
            let proj = synthesize_project(&SynthesizeRequest {
                name: "FA_Synth".into(),
                inputs: inputs.clone(),
                outputs: outputs.clone(),
                mode,
            })
            .unwrap();

            if mode == SynthesisMode::PureNand {
                for node in &proj.circuits[0].nodes {
                    assert!(
                        matches!(
                            node.kind,
                            EdaComponentKind::InputPin
                                | EdaComponentKind::OutputPin
                                | EdaComponentKind::Nand
                                | EdaComponentKind::Constant
                        ),
                        "PureNand mode must only contain NAND gates, found {:?}",
                        node.kind
                    );
                }
            }

            // Simulate synthesized project in Rust event-driven engine and verify 100% truth-table match!
            let sess = EdaSession::new(proj).unwrap();
            let extracted = extract_truth_table_from_session(&sess, &[]).unwrap();
            assert_eq!(extracted.outputs[0].cells, sum_cells);
            assert_eq!(extracted.outputs[1].cells, cout_cells);
        }
    }

    #[test]
    fn circuit_extract_verilog_hdl_and_logisim_circ_import() {
        let fa_proj = presets::preset_full_adder_1bit();
        let sess = EdaSession::new(fa_proj.clone()).unwrap();
        let extracted = extract_truth_table_from_session(&sess, &[]).unwrap();
        assert_eq!(extracted.inputs.len(), 3);
        assert_eq!(extracted.outputs.len(), 2);
        assert_eq!(extracted.results[1].sop_implicants.len(), 3);

        // Verilog & Nand2Tetris HDL export smoke test on hierarchical 4-bit RCA
        let rca = presets::preset_subcircuit_4bit_rca();
        let verilog = export_verilog(&rca);
        assert!(verilog.contains("module FullAdder"));
        assert!(verilog.contains("endmodule"));
        let hdl = export_nand2tetris_hdl(&fa_proj);
        assert!(hdl.contains("CHIP "));
        assert!(hdl.contains("PARTS:"));

        // Logisim .circ XML import + live simulation check
        let circ_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <project source="3.8.0" version="1.0">
          <main name="main"/>
          <circuit name="main">
            <wire from="(100,100)" to="(150,100)"/>
            <wire from="(100,140)" to="(150,140)"/>
            <wire from="(200,120)" to="(260,120)"/>
            <comp lib="0" loc="(100,100)" name="Pin"><a name="label" val="A"/></comp>
            <comp lib="0" loc="(100,140)" name="Pin"><a name="label" val="B"/></comp>
            <comp lib="1" loc="(200,120)" name="AND Gate"><a name="inputs" val="2"/></comp>
            <comp lib="0" loc="(260,120)" name="Pin"><a name="output" val="true"/><a name="label" val="Y"/></comp>
          </circuit>
        </project>"#;
        let imported = import_logisim_circ(circ_xml).unwrap();
        assert_eq!(imported.circuits.len(), 1);
        assert_eq!(imported.circuits[0].nodes.len(), 4);
        assert!(imported.circuits[0].wires.len() >= 3);
        let mut imp_sess = EdaSession::new(imported).unwrap();
        imp_sess.set_input_value(&[], "c0_n0", 1).unwrap();
        imp_sess.set_input_value(&[], "c0_n1", 1).unwrap();
        let snap = imp_sess.snapshot(&[]).unwrap();
        assert_eq!(snap.port_values["c0_n3:in"].value, 1);
    }

    #[test]
    fn liteeth_sfd_detector_and_rolling_fcs_hardware_bridge() {
        let proj = presets::preset_liteeth_sfd_checksum();
        let mut sess = EdaSession::new(proj).unwrap();

        // Cycle 0: addr=0 -> ROM[0]=0x55 (Preamble)
        let s0 = sess.snapshot(&[]).unwrap();
        assert!(s0.width_mismatches.is_empty());
        assert!(!s0.oscillating);
        assert_eq!(s0.port_values["probe_byte:in"].value, 0x55);
        assert_eq!(s0.port_values["led_pre:in"].value, 1);
        assert_eq!(s0.port_values["led_sfd:in"].value, 0);

        // Advance 3 full clock cycles (6 half-cycles): addr=3 -> ROM[3]=0xD5 (SFD!)
        sess.tick_clock(6);
        let s3 = sess.snapshot(&[]).unwrap();
        assert_eq!(s3.port_values["hex_idx:in"].value, 3);
        assert_eq!(s3.port_values["probe_byte:in"].value, 0xD5);
        assert_eq!(s3.port_values["led_pre:in"].value, 0);
        assert_eq!(s3.port_values["led_sfd:in"].value, 1);
        assert_ne!(s3.port_values["probe_fcs:in"].value, 0);

        // Advance 1 more full clock cycle: addr=4 -> Dst MAC byte 0x02, FCS updated!
        sess.tick_clock(2);
        let s4 = sess.snapshot(&[]).unwrap();
        assert_eq!(s4.port_values["probe_byte:in"].value, 0x02);
        assert_eq!(s4.port_values["led_sfd:in"].value, 0);
        assert_ne!(s4.port_values["probe_fcs:in"].value, s3.port_values["probe_fcs:in"].value);
    }
}
