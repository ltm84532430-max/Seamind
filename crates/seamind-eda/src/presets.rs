use crate::model::{
    ComponentAttrs, EdaCircuit, EdaComponentKind, EdaNode, EdaProject, EdaWire, SplitSlice,
};

fn n(id: &str, kind: EdaComponentKind, label: &str, x: i32, y: i32, attrs: ComponentAttrs) -> EdaNode {
    EdaNode {
        id: id.into(),
        kind,
        label: label.into(),
        x,
        y,
        attrs,
    }
}

fn w(from_node: &str, from_port: &str, to_node: &str, to_port: &str) -> EdaWire {
    EdaWire {
        id: format!("{from_node}.{from_port}->{to_node}.{to_port}"),
        from_node_id: from_node.into(),
        from_port: from_port.into(),
        to_node_id: to_node.into(),
        to_port: to_port.into(),
    }
}

pub fn preset_full_adder_1bit() -> EdaProject {
    let mut a_in = ComponentAttrs::default();
    a_in.constant_value = 1;
    EdaProject {
        id: "eda-full-adder".into(),
        name: "一位全加器 (1-bit FA)".into(),
        main_circuit_id: "main".into(),
        circuits: vec![EdaCircuit {
            id: "main".into(),
            name: "Main".into(),
            description: "经典一位全加器：S = A ⊕ B ⊕ Cin，Cout = AB + Cin(A ⊕ B)".into(),
            nodes: vec![
                n("a", EdaComponentKind::InputPin, "A", 40, 50, a_in.clone()),
                n("b", EdaComponentKind::InputPin, "B", 40, 120, a_in.clone()),
                n("cin", EdaComponentKind::InputPin, "Cin", 40, 200, a_in),
                n("xor1", EdaComponentKind::Xor, "XOR1", 170, 60, ComponentAttrs::default()),
                n("and1", EdaComponentKind::And, "AND1", 170, 140, ComponentAttrs::default()),
                n("xor2", EdaComponentKind::Xor, "XOR2", 310, 80, ComponentAttrs::default()),
                n("and2", EdaComponentKind::And, "AND2", 310, 165, ComponentAttrs::default()),
                n("or1", EdaComponentKind::Or, "OR1", 450, 150, ComponentAttrs::default()),
                n("sum", EdaComponentKind::OutputPin, "Sum", 580, 86, ComponentAttrs::default()),
                n("cout", EdaComponentKind::OutputPin, "Cout", 580, 156, ComponentAttrs::default()),
            ],
            wires: vec![
                w("a", "out", "xor1", "a"),
                w("b", "out", "xor1", "b"),
                w("a", "out", "and1", "a"),
                w("b", "out", "and1", "b"),
                w("xor1", "out", "xor2", "a"),
                w("cin", "out", "xor2", "b"),
                w("xor1", "out", "and2", "a"),
                w("cin", "out", "and2", "b"),
                w("and1", "out", "or1", "a"),
                w("and2", "out", "or1", "b"),
                w("xor2", "out", "sum", "in"),
                w("or1", "out", "cout", "in"),
            ],
        }],
    }
}

/// 408 Core Architecture Demo: 8-bit Shared Tri-State Bus connecting 2 Sources -> RAM & Register.
/// Toggle EN_A & EN_B together to witness real 4-state RED Bus Contention (E)!!
pub fn preset_tristate_bus_ram() -> EdaProject {
    let w8 = |val: u64| ComponentAttrs {
        bit_width: 8,
        constant_value: val,
        ..Default::default()
    };
    let w4 = |val: u64| ComponentAttrs {
        bit_width: 4,
        constant_value: val,
        ..Default::default()
    };
    let en_on = ComponentAttrs {
        bit_width: 1,
        constant_value: 1,
        ..Default::default()
    };
    let ram_attrs = ComponentAttrs {
        bit_width: 8,
        addr_bits: 4,
        memory_init: vec![0x12, 0x34, 0x56, 0x78, 0x9A, 0xBC, 0xDE, 0xF0],
        ..Default::default()
    };
    let bus_tun = ComponentAttrs {
        bit_width: 8,
        tunnel_name: "DATA_BUS".into(),
        ..Default::default()
    };

    EdaProject {
        id: "eda-tristate-bus-ram".into(),
        name: "8 位三态共享总线 & RAM 传输".into(),
        main_circuit_id: "main".into(),
        circuits: vec![EdaCircuit {
            id: "main".into(),
            name: "Main".into(),
            description: "408 总线核心：两路三态门分时驱动 8-bit DATA_BUS 写入 RAM 与寄存器；同时打开 EN_A 与 EN_B 可实时复现红线短路冲突 (E)！".into(),
            nodes: vec![
                n("src_a", EdaComponentKind::InputPin, "SRC_A", 30, 40, w8(0xA5)),
                n("en_a", EdaComponentKind::InputPin, "EN_A", 30, 96, en_on.clone()),
                n("tri_a", EdaComponentKind::TriStateBuffer, "TRI_A", 160, 50, w8(0)),
                n("src_b", EdaComponentKind::InputPin, "SRC_B", 30, 170, w8(0x3C)),
                n("en_b", EdaComponentKind::InputPin, "EN_B", 30, 226, ComponentAttrs::default()),
                n("tri_b", EdaComponentKind::TriStateBuffer, "TRI_B", 160, 180, w8(0)),
                n("tun_drv", EdaComponentKind::Tunnel, "DATA_BUS", 280, 114, bus_tun.clone()),
                n("tun_dst", EdaComponentKind::Tunnel, "DATA_BUS", 370, 114, bus_tun),
                n("probe_bus", EdaComponentKind::Probe, "BUS 监测", 470, 40, w8(0)),
                n("addr", EdaComponentKind::InputPin, "ADDR", 370, 185, w4(2)),
                n("we", EdaComponentKind::InputPin, "WE", 370, 240, en_on),
                n("clk", EdaComponentKind::Clock, "CLK", 370, 295, ComponentAttrs::default()),
                n("ram1", EdaComponentKind::Ram, "RAM 16×8", 510, 130, ram_attrs),
                n("reg1", EdaComponentKind::Register, "MDR 寄存器", 510, 260, w8(0)),
                n("out_ram", EdaComponentKind::Probe, "RAM 读出", 670, 155, w8(0)),
                n("out_reg", EdaComponentKind::Probe, "MDR 输出", 670, 275, w8(0)),
            ],
            wires: vec![
                w("src_a", "out", "tri_a", "in"),
                w("en_a", "out", "tri_a", "en"),
                w("src_b", "out", "tri_b", "in"),
                w("en_b", "out", "tri_b", "en"),
                w("tri_a", "out", "tun_drv", "io"),
                w("tri_b", "out", "tun_drv", "io"),
                w("tun_dst", "io", "probe_bus", "in"),
                w("tun_dst", "io", "ram1", "din"),
                w("addr", "out", "ram1", "addr"),
                w("we", "out", "ram1", "we"),
                w("clk", "out", "ram1", "clk"),
                w("ram1", "dout", "out_ram", "in"),
                w("tun_dst", "io", "reg1", "d"),
                w("clk", "out", "reg1", "clk"),
                w("reg1", "q", "out_reg", "in"),
            ],
        }],
    }
}

/// 4-bit Synchronous Counter + HexDisplay + 2-to-4 Decoder + Splitter!
pub fn preset_counter_hex_splitter() -> EdaProject {
    let w4 = ComponentAttrs {
        bit_width: 4,
        ..Default::default()
    };
    let split_attrs = ComponentAttrs {
        bit_width: 4,
        split_slices: vec![
            SplitSlice { start: 0, width: 2 },
            SplitSlice { start: 2, width: 2 },
        ],
        ..Default::default()
    };
    let dec_attrs = ComponentAttrs {
        select_bits: 2,
        ..Default::default()
    };

    EdaProject {
        id: "eda-counter-hex".into(),
        name: "4 位计数器 + 分线器译码 & 十六进制管".into(),
        main_circuit_id: "main".into(),
        circuits: vec![EdaCircuit {
            id: "main".into(),
            name: "Main".into(),
            description: "脉冲 CLK 驱动 4 位同步计数器，直驱画布十六进制数码管，并通过 Splitter 拆出低 2 位驱动 2-4 译码器！".into(),
            nodes: vec![
                n("clk", EdaComponentKind::Clock, "CLK", 36, 110, ComponentAttrs::default()),
                n("clr", EdaComponentKind::Button, "CLR 清零", 36, 175, ComponentAttrs::default()),
                n("cnt", EdaComponentKind::Counter, "CNT4", 160, 88, w4.clone()),
                n("hex", EdaComponentKind::HexDisplay, "HEX 管", 330, 50, w4),
                n("spl", EdaComponentKind::Splitter, "SPL 4→2+2", 320, 155, split_attrs),
                n("dec", EdaComponentKind::Decoder, "DEC 2-4", 455, 130, dec_attrs),
                n("y0", EdaComponentKind::OutputPin, "Y0", 600, 110, ComponentAttrs::default()),
                n("y1", EdaComponentKind::OutputPin, "Y1", 600, 155, ComponentAttrs::default()),
                n("y2", EdaComponentKind::OutputPin, "Y2", 600, 200, ComponentAttrs::default()),
                n("y3", EdaComponentKind::OutputPin, "Y3", 600, 245, ComponentAttrs::default()),
            ],
            wires: vec![
                w("clk", "out", "cnt", "clk"),
                w("clr", "out", "cnt", "clr"),
                w("cnt", "q", "hex", "in"),
                w("cnt", "q", "spl", "bus"),
                w("spl", "b0", "dec", "sel"),
                w("dec", "y0", "y0", "in"),
                w("dec", "y1", "y1", "in"),
                w("dec", "y2", "y2", "in"),
                w("dec", "y3", "y3", "in"),
            ],
        }],
    }
}

/// Hierarchical Subcircuit Showcase: 4-bit Ripple Carry Adder built from 4 independent FullAdder subcircuit instances!
/// Double-click ANY `FA_0 .. FA_3` chip to drill down into its live internal gate circuit!
pub fn preset_subcircuit_4bit_rca() -> EdaProject {
    let sub_fa = EdaCircuit {
        id: "sub_fa".into(),
        name: "FullAdder (子电路)".into(),
        description: "可复用的 1-bit 全加器子电路封装芯片（双击可下钻观测该实例内部实时电平）".into(),
        nodes: vec![
            n("a", EdaComponentKind::InputPin, "A", 40, 50, ComponentAttrs::default()),
            n("b", EdaComponentKind::InputPin, "B", 40, 120, ComponentAttrs::default()),
            n("cin", EdaComponentKind::InputPin, "Cin", 40, 195, ComponentAttrs::default()),
            n("x1", EdaComponentKind::Xor, "XOR1", 170, 60, ComponentAttrs::default()),
            n("a1", EdaComponentKind::And, "AND1", 170, 140, ComponentAttrs::default()),
            n("x2", EdaComponentKind::Xor, "XOR2", 310, 80, ComponentAttrs::default()),
            n("a2", EdaComponentKind::And, "AND2", 310, 165, ComponentAttrs::default()),
            n("o1", EdaComponentKind::Or, "OR1", 450, 150, ComponentAttrs::default()),
            n("sum", EdaComponentKind::OutputPin, "S", 575, 86, ComponentAttrs::default()),
            n("cout", EdaComponentKind::OutputPin, "Co", 575, 156, ComponentAttrs::default()),
        ],
        wires: vec![
            w("a", "out", "x1", "a"),
            w("b", "out", "x1", "b"),
            w("a", "out", "a1", "a"),
            w("b", "out", "a1", "b"),
            w("x1", "out", "x2", "a"),
            w("cin", "out", "x2", "b"),
            w("x1", "out", "a2", "a"),
            w("cin", "out", "a2", "b"),
            w("a1", "out", "o1", "a"),
            w("a2", "out", "o1", "b"),
            w("x2", "out", "sum", "in"),
            w("o1", "out", "cout", "in"),
        ],
    };

    let split4 = ComponentAttrs {
        bit_width: 4,
        split_slices: (0..4).map(|i| SplitSlice { start: i, width: 1 }).collect(),
        ..Default::default()
    };
    let fa_sub = ComponentAttrs {
        subcircuit_id: "sub_fa".into(),
        ..Default::default()
    };
    let in_a = ComponentAttrs {
        bit_width: 4,
        constant_value: 7,
        ..Default::default()
    };
    let in_b = ComponentAttrs {
        bit_width: 4,
        constant_value: 6,
        ..Default::default()
    };

    let main_c = EdaCircuit {
        id: "main".into(),
        name: "Main (4-bit 层级加法器)".into(),
        description: "用 4 个自定义 FullAdder 子电路芯片级联搭建 4-bit 加法器（7 + 6 = 13 / 0xD）；双击任意 FA 芯片可下钻查看其内部门级电平！".into(),
        nodes: vec![
            n("in_a", EdaComponentKind::InputPin, "A[4]", 28, 70, in_a),
            n("in_b", EdaComponentKind::InputPin, "B[4]", 28, 220, in_b),
            n("cin0", EdaComponentKind::InputPin, "Cin", 28, 330, ComponentAttrs::default()),
            n("spl_a", EdaComponentKind::Splitter, "SPL_A", 140, 50, split4.clone()),
            n("spl_b", EdaComponentKind::Splitter, "SPL_B", 140, 200, split4.clone()),
            n("fa0", EdaComponentKind::Subcircuit, "FA_0", 290, 35, fa_sub.clone()),
            n("fa1", EdaComponentKind::Subcircuit, "FA_1", 290, 125, fa_sub.clone()),
            n("fa2", EdaComponentKind::Subcircuit, "FA_2", 290, 215, fa_sub.clone()),
            n("fa3", EdaComponentKind::Subcircuit, "FA_3", 290, 305, fa_sub),
            n("comb_s", EdaComponentKind::Splitter, "JOIN_S", 460, 125, split4),
            n("hex_s", EdaComponentKind::HexDisplay, "SUM", 590, 120, ComponentAttrs { bit_width: 4, ..Default::default() }),
            n("cout", EdaComponentKind::OutputPin, "Cout", 590, 290, ComponentAttrs::default()),
        ],
        wires: vec![
            w("in_a", "out", "spl_a", "bus"),
            w("in_b", "out", "spl_b", "bus"),
            w("spl_a", "b0", "fa0", "a"),
            w("spl_b", "b0", "fa0", "b"),
            w("cin0", "out", "fa0", "cin"),
            w("spl_a", "b1", "fa1", "a"),
            w("spl_b", "b1", "fa1", "b"),
            w("fa0", "cout", "fa1", "cin"),
            w("spl_a", "b2", "fa2", "a"),
            w("spl_b", "b2", "fa2", "b"),
            w("fa1", "cout", "fa2", "cin"),
            w("spl_a", "b3", "fa3", "a"),
            w("spl_b", "b3", "fa3", "b"),
            w("fa2", "cout", "fa3", "cin"),
            w("fa0", "sum", "comb_s", "b0"),
            w("fa1", "sum", "comb_s", "b1"),
            w("fa2", "sum", "comb_s", "b2"),
            w("fa3", "sum", "comb_s", "b3"),
            w("comb_s", "bus", "hex_s", "in"),
            w("fa3", "cout", "cout", "in"),
        ],
    };

    EdaProject {
        id: "eda-subcircuit-rca4".into(),
        name: "层次化子电路 · 4×FA 级联加法器".into(),
        main_circuit_id: "main".into(),
        circuits: vec![main_c, sub_fa],
    }
}

/// 8x8 LED Matrix driven by 3-bit Row Counter + ROM Font Pattern!
pub fn preset_led_matrix_rom() -> EdaProject {
    let rom_attrs = ComponentAttrs {
        bit_width: 8,
        addr_bits: 3,
        // Smiley face 8x8 bitmap in ROM!
        memory_init: vec![
            0b00111100,
            0b01000010,
            0b10100101,
            0b10000001,
            0b10100101,
            0b10011001,
            0b01000010,
            0b00111100,
        ],
        ..Default::default()
    };
    let cnt3 = ComponentAttrs {
        bit_width: 3,
        ..Default::default()
    };
    EdaProject {
        id: "eda-led-matrix-rom".into(),
        name: "ROM 字模 + 计数器扫描 8×8 LED 矩阵".into(),
        main_circuit_id: "main".into(),
        circuits: vec![EdaCircuit {
            id: "main".into(),
            name: "Main".into(),
            description: "点击「自动时钟」或脉冲 CLK，3 位计数器逐行读取 ROM 笑脸字模并点亮 8×8 LED 点阵外设（选中 ROM 可在线修改点阵像素字模！）".into(),
            nodes: vec![
                n("clk", EdaComponentKind::Clock, "CLK", 36, 130, ComponentAttrs::default()),
                n("clr", EdaComponentKind::Button, "CLR 清屏", 36, 200, ComponentAttrs::default()),
                n("row_cnt", EdaComponentKind::Counter, "行计数 3b", 165, 105, cnt3),
                n("rom", EdaComponentKind::Rom, "字模 ROM 8×8", 325, 150, rom_attrs),
                n("mat", EdaComponentKind::LedMatrix, "8×8 LED 矩阵", 515, 85, ComponentAttrs::default()),
            ],
            wires: vec![
                w("clk", "out", "row_cnt", "clk"),
                w("clr", "out", "row_cnt", "clr"),
                w("row_cnt", "q", "rom", "addr"),
                w("row_cnt", "q", "mat", "row"),
                w("rom", "dout", "mat", "cols"),
                w("clk", "out", "mat", "clk"),
                w("clr", "out", "mat", "clr"),
            ],
        }],
    }
}

/// LiteEth Hardware Bridge: Ethernet II Preamble (0x55) + SFD (0xD5) Frame-Sync Detector & Rolling FCS Checksum!
pub fn preset_liteeth_sfd_checksum() -> EdaProject {
    let w8 = |val: u64| ComponentAttrs {
        bit_width: 8,
        constant_value: val,
        ..Default::default()
    };
    let cnt4 = ComponentAttrs {
        bit_width: 4,
        ..Default::default()
    };
    // Real Ethernet II wire byte stream:
    // [0..2]: Preamble (0x55 x 3), [3]: SFD (0xD5),
    // [4..9]: Dst MAC 02:00:00:00:00:02, [10..13]: Src MAC prefix 02:00:00:01,
    // [14..15]: EtherType 0x0800 (IPv4)
    let rom_attrs = ComponentAttrs {
        bit_width: 8,
        addr_bits: 4,
        memory_init: vec![
            0x55, 0x55, 0x55, 0xD5, 0x02, 0x00, 0x00, 0x00,
            0x00, 0x02, 0x02, 0x00, 0x00, 0x01, 0x08, 0x00,
        ],
        ..Default::default()
    };

    EdaProject {
        id: "eda-liteeth-sfd-fcs".into(),
        name: "LiteEth 以太网前导码 SFD 帧同步与校验".into(),
        main_circuit_id: "main".into(),
        circuits: vec![EdaCircuit {
            id: "main".into(),
            name: "Main".into(),
            description: "数电×计网硬件桥接：按拍读取以太网物理层字节流（0x55 前导码 → 0xD5 SFD 帧界定符 → MAC/EtherType 0x0800），硬件比较器触发 SFD 同步脉冲，并用 8 位 XOR+寄存器流水线计算滚动帧校验（LRC/FCS 原理）！".into(),
            nodes: vec![
                n("clk", EdaComponentKind::Clock, "PHY CLK", 28, 120, ComponentAttrs::default()),
                n("clr", EdaComponentKind::Button, "RST 复位", 28, 195, ComponentAttrs::default()),
                n("idx_cnt", EdaComponentKind::Counter, "字节计数 4b", 145, 95, cnt4.clone()),
                n("hex_idx", EdaComponentKind::HexDisplay, "帧偏移", 300, 26, cnt4),
                n("eth_rom", EdaComponentKind::Rom, "Eth II 帧流 ROM", 295, 130, rom_attrs),
                n("probe_byte", EdaComponentKind::Probe, "当前字节", 460, 26, w8(0)),
                n("const_pre", EdaComponentKind::Constant, "0x55 前导", 440, 100, w8(0x55)),
                n("cmp_pre", EdaComponentKind::Comparator, "CMP 55", 565, 86, w8(0)),
                n("led_pre", EdaComponentKind::OutputPin, "前导码 55", 695, 96, ComponentAttrs::default()),
                n("const_sfd", EdaComponentKind::Constant, "0xD5 SFD", 440, 190, w8(0xD5)),
                n("cmp_sfd", EdaComponentKind::Comparator, "CMP D5", 565, 176, w8(0)),
                n("led_sfd", EdaComponentKind::OutputPin, "SFD 同步", 695, 186, ComponentAttrs::default()),
                n("xor_fcs", EdaComponentKind::Xor, "XOR 校验 8b", 465, 285, w8(0)),
                n("fcs_reg", EdaComponentKind::Register, "FCS 累加器", 590, 285, w8(0)),
                n("probe_fcs", EdaComponentKind::Probe, "滚动校验", 715, 295, w8(0)),
            ],
            wires: vec![
                w("clk", "out", "idx_cnt", "clk"),
                w("clr", "out", "idx_cnt", "clr"),
                w("idx_cnt", "q", "hex_idx", "in"),
                w("idx_cnt", "q", "eth_rom", "addr"),
                w("eth_rom", "dout", "probe_byte", "in"),
                w("eth_rom", "dout", "cmp_pre", "a"),
                w("const_pre", "out", "cmp_pre", "b"),
                w("cmp_pre", "eq", "led_pre", "in"),
                w("eth_rom", "dout", "cmp_sfd", "a"),
                w("const_sfd", "out", "cmp_sfd", "b"),
                w("cmp_sfd", "eq", "led_sfd", "in"),
                w("eth_rom", "dout", "xor_fcs", "a"),
                w("fcs_reg", "q", "xor_fcs", "b"),
                w("xor_fcs", "out", "fcs_reg", "d"),
                w("clk", "out", "fcs_reg", "clk"),
                w("clr", "out", "fcs_reg", "clr"),
                w("fcs_reg", "q", "probe_fcs", "in"),
            ],
        }],
    }
}

pub fn builtin_eda_presets() -> Vec<EdaProject> {
    vec![
        preset_tristate_bus_ram(),
        preset_subcircuit_4bit_rca(),
        preset_counter_hex_splitter(),
        preset_led_matrix_rom(),
        preset_liteeth_sfd_checksum(),
        preset_full_adder_1bit(),
    ]
}
