use serde::{Deserialize, Serialize};
use crate::value::{LogicValue, ShiftMode, WireVisualState};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Facing {
    E,
    S,
    W,
    N,
}

impl Default for Facing {
    fn default() -> Self {
        Self::E
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TriggerMode {
    Rising,
    Falling,
}

impl Default for TriggerMode {
    fn default() -> Self {
        Self::Rising
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PortDir {
    In,
    Out,
    InOut,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum EdaComponentKind {
    // Wiring & Bus
    InputPin,
    OutputPin,
    Clock,
    Constant,
    Probe,
    Tunnel,
    Splitter,
    TriStateBuffer,
    PullResistor,

    // Configurable Gates
    Buffer,
    Not,
    And,
    Or,
    Nand,
    Nor,
    Xor,
    Xnor,

    // Plexers
    Mux,
    Demux,
    Decoder,
    PriorityEncoder,

    // Arithmetic
    HalfAdder,
    FullAdder,
    Adder,
    Subtractor,
    Comparator,
    Shifter,

    // Memory & Sequential
    DFlipFlop,
    SrFlipFlop,
    JkFlipFlop,
    TFlipFlop,
    Register,
    Counter,
    Rom,
    Ram,

    // I/O Peripherals
    Button,
    DipSwitch,
    SevenSeg,
    HexDisplay,
    LedMatrix,

    // Hierarchy
    Subcircuit,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitSlice {
    pub start: u8,
    pub width: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComponentAttrs {
    #[serde(default = "default_bit_width")]
    pub bit_width: u8,
    #[serde(default = "default_num_inputs")]
    pub num_inputs: u8,
    #[serde(default)]
    pub facing: Facing,
    #[serde(default)]
    pub negate_inputs: Vec<bool>,
    #[serde(default)]
    pub constant_value: u64,
    #[serde(default)]
    pub tunnel_name: String,
    #[serde(default)]
    pub split_slices: Vec<SplitSlice>,
    #[serde(default)]
    pub pull_value: u8, // 0 = pull-down, 1 = pull-up
    #[serde(default = "default_select_bits")]
    pub select_bits: u8,
    #[serde(default = "default_addr_bits")]
    pub addr_bits: u8,
    #[serde(default)]
    pub trigger: TriggerMode,
    #[serde(default)]
    pub signed: bool,
    #[serde(default = "default_shift_mode")]
    pub shift_mode: ShiftMode,
    #[serde(default)]
    pub subcircuit_id: String,
    #[serde(default)]
    pub memory_init: Vec<u64>,
}

fn default_bit_width() -> u8 {
    1
}
fn default_num_inputs() -> u8 {
    2
}
fn default_select_bits() -> u8 {
    1
}
fn default_addr_bits() -> u8 {
    4
}
fn default_shift_mode() -> ShiftMode {
    ShiftMode::Lsl
}

impl Default for ComponentAttrs {
    fn default() -> Self {
        Self {
            bit_width: 1,
            num_inputs: 2,
            facing: Facing::E,
            negate_inputs: Vec::new(),
            constant_value: 0,
            tunnel_name: String::new(),
            split_slices: Vec::new(),
            pull_value: 0,
            select_bits: 1,
            addr_bits: 4,
            trigger: TriggerMode::Rising,
            signed: false,
            shift_mode: ShiftMode::Lsl,
            subcircuit_id: String::new(),
            memory_init: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EdaNode {
    pub id: String,
    pub kind: EdaComponentKind,
    pub label: String,
    pub x: i32,
    pub y: i32,
    #[serde(default)]
    pub attrs: ComponentAttrs,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EdaWire {
    pub id: String,
    pub from_node_id: String,
    pub from_port: String,
    pub to_node_id: String,
    pub to_port: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EdaCircuit {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub nodes: Vec<EdaNode>,
    pub wires: Vec<EdaWire>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EdaProject {
    pub id: String,
    pub name: String,
    pub main_circuit_id: String,
    pub circuits: Vec<EdaCircuit>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortSpec {
    pub id: String,
    pub label: String,
    pub dir: PortDir,
    pub width: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidthMismatchDiagnostic {
    pub wire_ids: Vec<String>,
    pub expected_width: u8,
    pub actual_width: u8,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SerializedValue {
    pub width: u8,
    pub value: u64,
    pub unknown: u64,
    pub error: u64,
    pub state: WireVisualState,
    pub hex: String,
    pub bin: String,
    pub signed: i64,
}

impl From<LogicValue> for SerializedValue {
    fn from(v: LogicValue) -> Self {
        Self {
            width: v.width,
            value: v.value,
            unknown: v.unknown,
            error: v.error,
            state: v.visual_state(),
            hex: v.format_hex(),
            bin: v.format_bin(),
            signed: v.to_signed_i64(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryViewSnapshot {
    pub node_id: String,
    pub label: String,
    pub addr_bits: u8,
    pub data_bits: u8,
    pub active_addr: Option<usize>,
    pub words: Vec<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LedMatrixSnapshot {
    pub node_id: String,
    pub rows: Vec<u8>, // 8 rows of 8-bit pixel masks
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CircuitEvalSnapshot {
    pub circuit_id: String,
    pub circuit_name: String,
    pub breadcrumb: Vec<BreadcrumbItem>,
    pub tick_count: u64,
    pub event_count: usize,
    pub converged: bool,
    pub oscillating: bool,
    pub oscillating_nodes: Vec<String>,
    pub oscillating_wires: Vec<String>,
    pub width_mismatches: Vec<WidthMismatchDiagnostic>,
    /// Key: `${nodeId}:${portId}`
    pub port_values: std::collections::HashMap<String, SerializedValue>,
    /// Key: wire.id
    pub wire_values: std::collections::HashMap<String, SerializedValue>,
    /// Node internal display value (e.g. Register Q, Counter value, InputPin/DipSwitch value)
    pub node_states: std::collections::HashMap<String, SerializedValue>,
    pub memories: Vec<MemoryViewSnapshot>,
    pub led_matrices: Vec<LedMatrixSnapshot>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BreadcrumbItem {
    pub circuit_id: String,
    pub circuit_name: String,
    pub instance_node_id: Option<String>,
    pub instance_label: Option<String>,
}

pub fn default_splitter_slices(bit_width: u8) -> Vec<SplitSlice> {
    let w = bit_width.clamp(2, 64);
    if w <= 4 {
        (0..w).map(|i| SplitSlice { start: i, width: 1 }).collect()
    } else if w % 2 == 0 {
        let half = w / 2;
        vec![
            SplitSlice { start: 0, width: half },
            SplitSlice { start: half, width: half },
        ]
    } else {
        vec![
            SplitSlice { start: 0, width: w / 2 },
            SplitSlice { start: w / 2, width: w - w / 2 },
        ]
    }
}

/// Computes the exact typed port list for any component (including dynamic Splitter, Mux, Subcircuit).
pub fn component_ports(node: &EdaNode, project: &EdaProject) -> Vec<PortSpec> {
    let w = node.attrs.bit_width.clamp(1, 64);
    let n_in = node.attrs.num_inputs.clamp(2, 4);
    let sel_b = node.attrs.select_bits.clamp(1, 3);
    let addr_b = node.attrs.addr_bits.clamp(2, 8);

    match node.kind {
        EdaComponentKind::InputPin
        | EdaComponentKind::Constant
        | EdaComponentKind::DipSwitch => vec![PortSpec {
            id: "out".into(),
            label: "Q".into(),
            dir: PortDir::Out,
            width: w,
        }],
        EdaComponentKind::Clock | EdaComponentKind::Button => vec![PortSpec {
            id: "out".into(),
            label: "Q".into(),
            dir: PortDir::Out,
            width: 1,
        }],
        EdaComponentKind::OutputPin | EdaComponentKind::Probe => vec![PortSpec {
            id: "in".into(),
            label: "D".into(),
            dir: PortDir::In,
            width: w,
        }],
        EdaComponentKind::Tunnel | EdaComponentKind::PullResistor => vec![PortSpec {
            id: "io".into(),
            label: "IO".into(),
            dir: PortDir::InOut,
            width: w,
        }],
        EdaComponentKind::Splitter => {
            let slices = if node.attrs.split_slices.is_empty() {
                default_splitter_slices(w.max(2))
            } else {
                node.attrs.split_slices.clone()
            };
            let mut ports = Vec::with_capacity(slices.len() + 1);
            ports.push(PortSpec {
                id: "bus".into(),
                label: format!("B[{w}]"),
                dir: PortDir::InOut,
                width: w.max(2),
            });
            for (idx, sl) in slices.iter().enumerate() {
                let lbl = if sl.width == 1 {
                    format!("{}", sl.start)
                } else {
                    format!("{}..{}", sl.start, sl.start + sl.width - 1)
                };
                ports.push(PortSpec {
                    id: format!("b{idx}"),
                    label: lbl,
                    dir: PortDir::InOut,
                    width: sl.width.clamp(1, 64),
                });
            }
            ports
        }
        EdaComponentKind::TriStateBuffer => vec![
            PortSpec { id: "in".into(), label: "D".into(), dir: PortDir::In, width: w },
            PortSpec { id: "en".into(), label: "EN".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "out".into(), label: "Y".into(), dir: PortDir::Out, width: w },
        ],
        EdaComponentKind::Buffer | EdaComponentKind::Not => vec![
            PortSpec { id: "a".into(), label: "A".into(), dir: PortDir::In, width: w },
            PortSpec { id: "out".into(), label: "Y".into(), dir: PortDir::Out, width: w },
        ],
        EdaComponentKind::And
        | EdaComponentKind::Or
        | EdaComponentKind::Nand
        | EdaComponentKind::Nor
        | EdaComponentKind::Xor
        | EdaComponentKind::Xnor => {
            let mut ports = Vec::with_capacity(n_in as usize + 1);
            let names = ["a", "b", "c", "d"];
            let labels = ["A", "B", "C", "D"];
            for i in 0..n_in as usize {
                ports.push(PortSpec {
                    id: names[i].into(),
                    label: labels[i].into(),
                    dir: PortDir::In,
                    width: w,
                });
            }
            ports.push(PortSpec {
                id: "out".into(),
                label: "Y".into(),
                dir: PortDir::Out,
                width: w,
            });
            ports
        }
        EdaComponentKind::Mux => {
            let count = 1usize << sel_b;
            let mut ports = Vec::with_capacity(count + 2);
            for i in 0..count {
                ports.push(PortSpec {
                    id: format!("d{i}"),
                    label: format!("D{i}"),
                    dir: PortDir::In,
                    width: w,
                });
            }
            ports.push(PortSpec {
                id: "sel".into(),
                label: "S".into(),
                dir: PortDir::In,
                width: sel_b,
            });
            ports.push(PortSpec {
                id: "out".into(),
                label: "Y".into(),
                dir: PortDir::Out,
                width: w,
            });
            ports
        }
        EdaComponentKind::Demux => {
            let count = 1usize << sel_b;
            let mut ports = Vec::with_capacity(count + 2);
            ports.push(PortSpec { id: "in".into(), label: "D".into(), dir: PortDir::In, width: w });
            ports.push(PortSpec { id: "sel".into(), label: "S".into(), dir: PortDir::In, width: sel_b });
            for i in 0..count {
                ports.push(PortSpec {
                    id: format!("y{i}"),
                    label: format!("Y{i}"),
                    dir: PortDir::Out,
                    width: w,
                });
            }
            ports
        }
        EdaComponentKind::Decoder => {
            let count = 1usize << sel_b;
            let mut ports = Vec::with_capacity(count + 2);
            ports.push(PortSpec { id: "sel".into(), label: "S".into(), dir: PortDir::In, width: sel_b });
            ports.push(PortSpec { id: "en".into(), label: "EN".into(), dir: PortDir::In, width: 1 });
            for i in 0..count {
                ports.push(PortSpec {
                    id: format!("y{i}"),
                    label: format!("Y{i}"),
                    dir: PortDir::Out,
                    width: 1,
                });
            }
            ports
        }
        EdaComponentKind::PriorityEncoder => {
            let count = 1usize << sel_b;
            let mut ports = Vec::with_capacity(count + 2);
            for i in 0..count {
                ports.push(PortSpec {
                    id: format!("i{i}"),
                    label: format!("I{i}"),
                    dir: PortDir::In,
                    width: 1,
                });
            }
            ports.push(PortSpec { id: "out".into(), label: "Q".into(), dir: PortDir::Out, width: sel_b });
            ports.push(PortSpec { id: "valid".into(), label: "V".into(), dir: PortDir::Out, width: 1 });
            ports
        }
        EdaComponentKind::HalfAdder => vec![
            PortSpec { id: "a".into(), label: "A".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "b".into(), label: "B".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "sum".into(), label: "S".into(), dir: PortDir::Out, width: 1 },
            PortSpec { id: "cout".into(), label: "C".into(), dir: PortDir::Out, width: 1 },
        ],
        EdaComponentKind::FullAdder => vec![
            PortSpec { id: "a".into(), label: "A".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "b".into(), label: "B".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "cin".into(), label: "Ci".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "sum".into(), label: "S".into(), dir: PortDir::Out, width: 1 },
            PortSpec { id: "cout".into(), label: "Co".into(), dir: PortDir::Out, width: 1 },
        ],
        EdaComponentKind::Adder => vec![
            PortSpec { id: "a".into(), label: "A".into(), dir: PortDir::In, width: w },
            PortSpec { id: "b".into(), label: "B".into(), dir: PortDir::In, width: w },
            PortSpec { id: "cin".into(), label: "Ci".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "sum".into(), label: "S".into(), dir: PortDir::Out, width: w },
            PortSpec { id: "cout".into(), label: "Co".into(), dir: PortDir::Out, width: 1 },
        ],
        EdaComponentKind::Subtractor => vec![
            PortSpec { id: "a".into(), label: "A".into(), dir: PortDir::In, width: w },
            PortSpec { id: "b".into(), label: "B".into(), dir: PortDir::In, width: w },
            PortSpec { id: "bin".into(), label: "Bi".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "diff".into(), label: "D".into(), dir: PortDir::Out, width: w },
            PortSpec { id: "bout".into(), label: "Bo".into(), dir: PortDir::Out, width: 1 },
        ],
        EdaComponentKind::Comparator => vec![
            PortSpec { id: "a".into(), label: "A".into(), dir: PortDir::In, width: w },
            PortSpec { id: "b".into(), label: "B".into(), dir: PortDir::In, width: w },
            PortSpec { id: "lt".into(), label: "<".into(), dir: PortDir::Out, width: 1 },
            PortSpec { id: "eq".into(), label: "=".into(), dir: PortDir::Out, width: 1 },
            PortSpec { id: "gt".into(), label: ">".into(), dir: PortDir::Out, width: 1 },
        ],
        EdaComponentKind::Shifter => {
            let amt_w = ((w as f64).log2().ceil() as u8).max(1);
            vec![
                PortSpec { id: "in".into(), label: "D".into(), dir: PortDir::In, width: w },
                PortSpec { id: "amt".into(), label: "Sh".into(), dir: PortDir::In, width: amt_w },
                PortSpec { id: "out".into(), label: "Y".into(), dir: PortDir::Out, width: w },
            ]
        }
        EdaComponentKind::DFlipFlop => vec![
            PortSpec { id: "d".into(), label: "D".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clk".into(), label: "CLK".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clr".into(), label: "CLR".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "q".into(), label: "Q".into(), dir: PortDir::Out, width: 1 },
            PortSpec { id: "qn".into(), label: "Q̅".into(), dir: PortDir::Out, width: 1 },
        ],
        EdaComponentKind::SrFlipFlop => vec![
            PortSpec { id: "s".into(), label: "S".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "r".into(), label: "R".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clk".into(), label: "CLK".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clr".into(), label: "CLR".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "q".into(), label: "Q".into(), dir: PortDir::Out, width: 1 },
            PortSpec { id: "qn".into(), label: "Q̅".into(), dir: PortDir::Out, width: 1 },
        ],
        EdaComponentKind::JkFlipFlop => vec![
            PortSpec { id: "j".into(), label: "J".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "k".into(), label: "K".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clk".into(), label: "CLK".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clr".into(), label: "CLR".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "q".into(), label: "Q".into(), dir: PortDir::Out, width: 1 },
            PortSpec { id: "qn".into(), label: "Q̅".into(), dir: PortDir::Out, width: 1 },
        ],
        EdaComponentKind::TFlipFlop => vec![
            PortSpec { id: "t".into(), label: "T".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clk".into(), label: "CLK".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clr".into(), label: "CLR".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "q".into(), label: "Q".into(), dir: PortDir::Out, width: 1 },
            PortSpec { id: "qn".into(), label: "Q̅".into(), dir: PortDir::Out, width: 1 },
        ],
        EdaComponentKind::Register => vec![
            PortSpec { id: "d".into(), label: "D".into(), dir: PortDir::In, width: w },
            PortSpec { id: "en".into(), label: "EN".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clk".into(), label: "CLK".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clr".into(), label: "CLR".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "q".into(), label: "Q".into(), dir: PortDir::Out, width: w },
        ],
        EdaComponentKind::Counter => vec![
            PortSpec { id: "d".into(), label: "D".into(), dir: PortDir::In, width: w },
            PortSpec { id: "load".into(), label: "LD".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "en".into(), label: "EN".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clk".into(), label: "CLK".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clr".into(), label: "CLR".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "q".into(), label: "Q".into(), dir: PortDir::Out, width: w },
            PortSpec { id: "ovf".into(), label: "CY".into(), dir: PortDir::Out, width: 1 },
        ],
        EdaComponentKind::Rom => vec![
            PortSpec { id: "addr".into(), label: "A".into(), dir: PortDir::In, width: addr_b },
            PortSpec { id: "en".into(), label: "OE".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "dout".into(), label: "D".into(), dir: PortDir::Out, width: w },
        ],
        EdaComponentKind::Ram => vec![
            PortSpec { id: "addr".into(), label: "A".into(), dir: PortDir::In, width: addr_b },
            PortSpec { id: "din".into(), label: "Di".into(), dir: PortDir::In, width: w },
            PortSpec { id: "we".into(), label: "WE".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "oe".into(), label: "OE".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clk".into(), label: "CLK".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "dout".into(), label: "Do".into(), dir: PortDir::Out, width: w },
        ],
        EdaComponentKind::SevenSeg => vec![
            PortSpec { id: "segs".into(), label: "a-g".into(), dir: PortDir::In, width: 7 },
        ],
        EdaComponentKind::HexDisplay => vec![
            PortSpec { id: "in".into(), label: "HEX".into(), dir: PortDir::In, width: 4 },
        ],
        EdaComponentKind::LedMatrix => vec![
            PortSpec { id: "row".into(), label: "R[3]".into(), dir: PortDir::In, width: 3 },
            PortSpec { id: "cols".into(), label: "C[8]".into(), dir: PortDir::In, width: 8 },
            PortSpec { id: "we".into(), label: "WE".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clk".into(), label: "CLK".into(), dir: PortDir::In, width: 1 },
            PortSpec { id: "clr".into(), label: "CLR".into(), dir: PortDir::In, width: 1 },
        ],
        EdaComponentKind::Subcircuit => {
            if let Some(sub) = project
                .circuits
                .iter()
                .find(|c| c.id == node.attrs.subcircuit_id)
            {
                let mut ports = Vec::new();
                for n in &sub.nodes {
                    if n.kind == EdaComponentKind::InputPin {
                        ports.push(PortSpec {
                            id: n.id.clone(),
                            label: n.label.clone(),
                            dir: PortDir::In,
                            width: n.attrs.bit_width.clamp(1, 64),
                        });
                    } else if n.kind == EdaComponentKind::OutputPin {
                        ports.push(PortSpec {
                            id: n.id.clone(),
                            label: n.label.clone(),
                            dir: PortDir::Out,
                            width: n.attrs.bit_width.clamp(1, 64),
                        });
                    }
                }
                ports
            } else {
                Vec::new()
            }
        }
    }
}
