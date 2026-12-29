use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, HashSet};

use crate::model::{
    BreadcrumbItem, CircuitEvalSnapshot, EdaComponentKind, EdaNode, EdaProject,
    LedMatrixSnapshot, MemoryViewSnapshot, SerializedValue, TriggerMode,
};
use crate::netlist::{CompiledNetlist, PortKey};
use crate::value::{width_mask, LogicValue};

const MAX_PROP_STEPS: usize = 512;
const OSC_TRACK_START: usize = 384; // 75% of MAX_PROP_STEPS
const MAX_SUBCIRCUIT_DEPTH: usize = 8;

#[derive(Debug, Clone)]
pub struct NodeMemoryState {
    /// Stored scalar value for InputPin / Clock / Button / DipSwitch / FF / Register / Counter
    pub stored: u64,
    /// Optional full 4-state override (used when a parent circuit feeds X/E into a Subcircuit InputPin)
    pub override_val: Option<LogicValue>,
    /// Previous clock level (0 or 1) for edge-triggered sequential components
    pub prev_clk: u8,
    /// RAM / ROM words (sized 1 << addr_bits)
    pub mem_words: Vec<u64>,
    /// Last accessed memory address (for UI highlight)
    pub active_addr: Option<usize>,
    /// 8x8 LED Matrix rows
    pub matrix_rows: [u8; 8],
}

impl Default for NodeMemoryState {
    fn default() -> Self {
        Self {
            stored: 0,
            override_val: None,
            prev_clk: 0,
            mem_words: Vec::new(),
            active_addr: None,
            matrix_rows: [0; 8],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct SimEvent {
    time: u64,
    serial: u64,
    node_id: String,
    port_id: String,
    val_width: u8,
    val_bits: u64,
    val_unk: u64,
    val_err: u64,
}

impl SimEvent {
    fn to_value(&self) -> LogicValue {
        LogicValue::new(self.val_width, self.val_bits, self.val_unk, self.val_err)
    }
}

/// Dynamic runtime state of a single circuit instance (can own recursive subcircuit instances).
#[derive(Debug, Clone)]
pub struct CircuitRuntime {
    pub circuit_id: String,
    pub netlist: CompiledNetlist,
    /// Driven values emitted by each `(node_id, port_id)` output
    pub driven_outputs: HashMap<PortKey, LogicValue>,
    /// Current resolved 1-bit value of every `WireThread`
    pub thread_values: Vec<LogicValue>,
    /// Per-node stored sequential / interactive / memory state
    pub node_mem: HashMap<String, NodeMemoryState>,
    /// Isolated recursive child states for every `Subcircuit` node instance
    pub sub_runtimes: HashMap<String, Box<CircuitRuntime>>,
    pub converged: bool,
    pub oscillating: bool,
    pub oscillating_nodes: Vec<String>,
    pub oscillating_wires: Vec<String>,
    pub last_event_count: usize,
}

/// Top-level multi-circuit EDA simulation session persisted in Tauri `EdaEngineState`.
#[derive(Debug, Clone)]
pub struct EdaSession {
    pub project: EdaProject,
    pub root: CircuitRuntime,
    pub tick_count: u64,
}

fn init_node_memory(node: &EdaNode) -> NodeMemoryState {
    let mut st = NodeMemoryState::default();
    match node.kind {
        EdaComponentKind::InputPin
        | EdaComponentKind::Constant
        | EdaComponentKind::DipSwitch
        | EdaComponentKind::Button => {
            st.stored = node.attrs.constant_value & width_mask(node.attrs.bit_width.clamp(1, 64));
        }
        EdaComponentKind::Ram | EdaComponentKind::Rom => {
            let size = 1usize << node.attrs.addr_bits.clamp(2, 8);
            let mut words = vec![0u64; size];
            let mask = width_mask(node.attrs.bit_width.clamp(1, 64));
            for (i, &w) in node.attrs.memory_init.iter().take(size).enumerate() {
                words[i] = w & mask;
            }
            st.mem_words = words;
        }
        _ => {}
    }
    st
}

fn build_circuit_runtime(
    circuit_id: &str,
    project: &EdaProject,
    prev: Option<&CircuitRuntime>,
    depth: usize,
) -> Result<CircuitRuntime, String> {
    if depth > MAX_SUBCIRCUIT_DEPTH {
        return Err(format!("子电路嵌套超过最大深度 {MAX_SUBCIRCUIT_DEPTH}（可能存在递归引用）"));
    }
    let circuit = project
        .circuits
        .iter()
        .find(|c| c.id == circuit_id)
        .ok_or_else(|| format!("未找到电路定义: {circuit_id}"))?;

    let netlist = CompiledNetlist::compile(circuit, project);
    let thread_count = netlist.threads.len();
    let mut node_mem = HashMap::new();
    let mut sub_runtimes = HashMap::new();

    for node in &circuit.nodes {
        // Preserve existing runtime state when node ID + kind persist across topology edits
        let mut mem = if let Some(old_rt) = prev {
            if let Some(old_m) = old_rt.node_mem.get(&node.id) {
                let mut cloned = old_m.clone();
                if matches!(node.kind, EdaComponentKind::Ram | EdaComponentKind::Rom) {
                    let target_len = 1usize << node.attrs.addr_bits.clamp(2, 8);
                    if cloned.mem_words.len() != target_len {
                        cloned.mem_words.resize(target_len, 0);
                    }
                }
                if matches!(
                    node.kind,
                    EdaComponentKind::Constant
                        | EdaComponentKind::InputPin
                        | EdaComponentKind::DipSwitch
                ) {
                    // Sync explicit constant/initial edits from node attrs when present
                    let mask = width_mask(node.attrs.bit_width.clamp(1, 64));
                    if node.kind == EdaComponentKind::Constant {
                        cloned.stored = node.attrs.constant_value & mask;
                    } else {
                        cloned.stored &= mask;
                    }
                }
                cloned
            } else {
                init_node_memory(node)
            }
        } else {
            init_node_memory(node)
        };
        if matches!(node.kind, EdaComponentKind::Ram | EdaComponentKind::Rom)
            && mem.mem_words.is_empty()
        {
            mem = init_node_memory(node);
        }
        node_mem.insert(node.id.clone(), mem);

        if node.kind == EdaComponentKind::Subcircuit && !node.attrs.subcircuit_id.is_empty() {
            if node.attrs.subcircuit_id == circuit_id {
                return Err(format!("子电路 {} 不能直接引用自身", circuit_id));
            }
            let prev_sub = prev.and_then(|p| p.sub_runtimes.get(&node.id)).map(|b| b.as_ref());
            if let Ok(sub_rt) =
                build_circuit_runtime(&node.attrs.subcircuit_id, project, prev_sub, depth + 1)
            {
                sub_runtimes.insert(node.id.clone(), Box::new(sub_rt));
            }
        }
    }

    Ok(CircuitRuntime {
        circuit_id: circuit_id.to_string(),
        netlist,
        driven_outputs: HashMap::new(),
        thread_values: vec![LogicValue::UNKNOWN_1; thread_count],
        node_mem,
        sub_runtimes,
        converged: true,
        oscillating: false,
        oscillating_nodes: Vec::new(),
        oscillating_wires: Vec::new(),
        last_event_count: 0,
    })
}

impl EdaSession {
    pub fn new(project: EdaProject) -> Result<Self, String> {
        let main_id = project.main_circuit_id.clone();
        let root = build_circuit_runtime(&main_id, &project, None, 0)?;
        let mut sess = Self {
            project,
            root,
            tick_count: 0,
        };
        sess.propagate_all();
        Ok(sess)
    }

    /// Re-syncs the project topology while preserving Flip-Flop / Register / Counter / RAM state.
    pub fn sync_project(&mut self, next_project: EdaProject) -> Result<(), String> {
        let same_main = next_project.main_circuit_id == self.project.main_circuit_id
            && next_project.id == self.project.id;
        let prev_ref = if same_main { Some(&self.root) } else { None };
        let main_id = next_project.main_circuit_id.clone();
        let new_root = build_circuit_runtime(&main_id, &next_project, prev_ref, 0)?;
        self.project = next_project;
        self.root = new_root;
        if !same_main {
            self.tick_count = 0;
        }
        self.propagate_all();
        Ok(())
    }

    /// Updates an interactive node (`InputPin`, `DipSwitch`, `Button`, `Clock`) along a drill path.
    pub fn set_input_value(
        &mut self,
        path: &[String],
        node_id: &str,
        value: u64,
    ) -> Result<(), String> {
        let rt = runtime_mut_at(&mut self.root, path)?;
        let circuit = self
            .project
            .circuits
            .iter()
            .find(|c| c.id == rt.circuit_id)
            .ok_or_else(|| "电路不存在".to_string())?;
        let node = circuit
            .nodes
            .iter()
            .find(|n| n.id == node_id)
            .ok_or_else(|| format!("节点不存在: {node_id}"))?;
        let mask = width_mask(node.attrs.bit_width.clamp(1, 64));
        let entry = rt.node_mem.entry(node_id.to_string()).or_default();
        entry.stored = value & mask;
        entry.override_val = None;
        // Propagate from root so parent/subcircuit propagation stays fully consistent
        self.propagate_all();
        Ok(())
    }

    /// Writes a single word into a RAM or ROM node along a drill path.
    pub fn edit_memory_word(
        &mut self,
        path: &[String],
        node_id: &str,
        addr: usize,
        value: u64,
    ) -> Result<(), String> {
        let rt = runtime_mut_at(&mut self.root, path)?;
        let circuit = self
            .project
            .circuits
            .iter()
            .find(|c| c.id == rt.circuit_id)
            .ok_or_else(|| "电路不存在".to_string())?;
        let node = circuit
            .nodes
            .iter()
            .find(|n| n.id == node_id)
            .ok_or_else(|| format!("存储器件不存在: {node_id}"))?;
        let mask = width_mask(node.attrs.bit_width.clamp(1, 64));
        let entry = rt.node_mem.entry(node_id.to_string()).or_default();
        if addr >= entry.mem_words.len() {
            return Err(format!("地址越界: 0x{addr:X}"));
        }
        entry.mem_words[addr] = value & mask;
        entry.active_addr = Some(addr);
        self.propagate_all();
        Ok(())
    }

    /// Advances all clocks by `half_cycles` (1 half-cycle = toggle 0->1 or 1->0; 2 = full pulse).
    pub fn tick_clock(&mut self, half_cycles: u32) {
        let steps = half_cycles.clamp(1, 1024);
        for _ in 0..steps {
            toggle_clocks_recursive(&mut self.root, &self.project);
            self.tick_count += 1;
            // Phase 1: propagate clock distribution network so sequential blocks see new CLK edge
            propagate_runtime(&mut self.root, &self.project, false);
            // Phase 2: non-blocking simultaneous edge-triggered sample & commit across hierarchy
            commit_sequential_recursive(&mut self.root, &self.project);
            // Phase 3: settle combinational outputs driven by updated flip-flops/registers/RAM
            propagate_runtime(&mut self.root, &self.project, false);
        }
    }

    /// Runs combinational + async-clear propagation to fixed point.
    pub fn propagate_all(&mut self) {
        propagate_runtime(&mut self.root, &self.project, true);
    }

    /// Builds a complete live snapshot for either root (`path = []`) or any drilled-down subcircuit.
    pub fn snapshot(&self, path: &[String]) -> Result<CircuitEvalSnapshot, String> {
        let mut cur = &self.root;
        let mut breadcrumb = Vec::new();

        let root_circuit = self
            .project
            .circuits
            .iter()
            .find(|c| c.id == cur.circuit_id)
            .ok_or_else(|| "主电路缺失".to_string())?;
        breadcrumb.push(BreadcrumbItem {
            circuit_id: root_circuit.id.clone(),
            circuit_name: root_circuit.name.clone(),
            instance_node_id: None,
            instance_label: None,
        });

        for inst_id in path {
            let parent_circuit = self
                .project
                .circuits
                .iter()
                .find(|c| c.id == cur.circuit_id)
                .ok_or_else(|| "电路缺失".to_string())?;
            let inst_label = parent_circuit
                .nodes
                .iter()
                .find(|n| &n.id == inst_id)
                .map(|n| n.label.clone());
            cur = cur
                .sub_runtimes
                .get(inst_id)
                .map(|b| b.as_ref())
                .ok_or_else(|| format!("未找到子电路实例: {inst_id}"))?;
            let sub_c = self
                .project
                .circuits
                .iter()
                .find(|c| c.id == cur.circuit_id)
                .ok_or_else(|| "子电路定义缺失".to_string())?;
            breadcrumb.push(BreadcrumbItem {
                circuit_id: sub_c.id.clone(),
                circuit_name: sub_c.name.clone(),
                instance_node_id: Some(inst_id.clone()),
                instance_label: inst_label,
            });
        }

        let circuit = self
            .project
            .circuits
            .iter()
            .find(|c| c.id == cur.circuit_id)
            .ok_or_else(|| "电路定义缺失".to_string())?;

        let mut port_values = HashMap::new();
        let mut node_states = HashMap::new();
        let mut memories = Vec::new();
        let mut led_matrices = Vec::new();

        for node in &circuit.nodes {
            if let Some(specs) = cur.netlist.node_ports.get(&node.id) {
                for sp in specs {
                    let key = (node.id.clone(), sp.id.clone());
                    let val = if let Some(&b_id) = cur.netlist.port_to_bundle.get(&key) {
                        cur.netlist.read_bundle_value(b_id, &cur.thread_values)
                    } else {
                        LogicValue::unknown(sp.width)
                    };
                    port_values.insert(format!("{}:{}", node.id, sp.id), SerializedValue::from(val));
                }
            }

            if let Some(mem) = cur.node_mem.get(&node.id) {
                let w = node.attrs.bit_width.clamp(1, 64);
                match node.kind {
                    EdaComponentKind::InputPin => {
                        let val = mem
                            .override_val
                            .unwrap_or_else(|| LogicValue::known(w, mem.stored));
                        node_states.insert(node.id.clone(), SerializedValue::from(val));
                    }
                    EdaComponentKind::Constant
                    | EdaComponentKind::DipSwitch
                    | EdaComponentKind::Register
                    | EdaComponentKind::Counter => {
                        node_states.insert(
                            node.id.clone(),
                            SerializedValue::from(LogicValue::known(w, mem.stored)),
                        );
                    }
                    EdaComponentKind::Clock
                    | EdaComponentKind::Button
                    | EdaComponentKind::DFlipFlop
                    | EdaComponentKind::SrFlipFlop
                    | EdaComponentKind::JkFlipFlop
                    | EdaComponentKind::TFlipFlop => {
                        node_states.insert(
                            node.id.clone(),
                            SerializedValue::from(LogicValue::bit((mem.stored & 1) != 0)),
                        );
                    }
                    EdaComponentKind::Ram | EdaComponentKind::Rom => {
                        memories.push(MemoryViewSnapshot {
                            node_id: node.id.clone(),
                            label: node.label.clone(),
                            addr_bits: node.attrs.addr_bits.clamp(2, 8),
                            data_bits: w,
                            active_addr: mem.active_addr,
                            words: mem.mem_words.clone(),
                        });
                    }
                    EdaComponentKind::LedMatrix => {
                        led_matrices.push(LedMatrixSnapshot {
                            node_id: node.id.clone(),
                            rows: mem.matrix_rows.to_vec(),
                        });
                    }
                    _ => {}
                }
            }
        }

        let mut wire_values = HashMap::new();
        for wire in &circuit.wires {
            let val = if let Some(&b_id) = cur.netlist.wire_to_bundle.get(&wire.id) {
                cur.netlist.read_bundle_value(b_id, &cur.thread_values)
            } else {
                LogicValue::UNKNOWN_1
            };
            wire_values.insert(wire.id.clone(), SerializedValue::from(val));
        }

        Ok(CircuitEvalSnapshot {
            circuit_id: circuit.id.clone(),
            circuit_name: circuit.name.clone(),
            breadcrumb,
            tick_count: self.tick_count,
            event_count: cur.last_event_count,
            converged: cur.converged,
            oscillating: cur.oscillating,
            oscillating_nodes: cur.oscillating_nodes.clone(),
            oscillating_wires: cur.oscillating_wires.clone(),
            width_mismatches: cur.netlist.width_mismatches.clone(),
            port_values,
            wire_values,
            node_states,
            memories,
            led_matrices,
        })
    }
}

fn toggle_clocks_recursive(rt: &mut CircuitRuntime, project: &EdaProject) {
    if let Some(circuit) = project.circuits.iter().find(|c| c.id == rt.circuit_id) {
        for node in &circuit.nodes {
            if node.kind == EdaComponentKind::Clock {
                if let Some(mem) = rt.node_mem.get_mut(&node.id) {
                    mem.stored = if mem.stored == 0 { 1 } else { 0 };
                }
            }
        }
    }
    for sub in rt.sub_runtimes.values_mut() {
        toggle_clocks_recursive(sub, project);
    }
}

fn read_input(rt: &CircuitRuntime, node_id: &str, port_id: &str, fallback_w: u8) -> LogicValue {
    let key = (node_id.to_string(), port_id.to_string());
    if let Some(&b_id) = rt.netlist.port_to_bundle.get(&key) {
        rt.netlist.read_bundle_value(b_id, &rt.thread_values)
    } else {
        LogicValue::unknown(fallback_w)
    }
}

fn is_edge_triggered(prev_clk: u8, clk_val: LogicValue, trigger: TriggerMode) -> (bool, u8) {
    if !clk_val.is_fully_defined() {
        return (false, prev_clk);
    }
    let cur = (clk_val.value & 1) as u8;
    let fired = match trigger {
        TriggerMode::Rising => prev_clk == 0 && cur == 1,
        TriggerMode::Falling => prev_clk == 1 && cur == 0,
    };
    (fired, cur)
}

/// Non-blocking simultaneous edge-triggered commit across all sequential components.
fn commit_sequential_recursive(rt: &mut CircuitRuntime, project: &EdaProject) {
    let Some(circuit) = project.circuits.iter().find(|c| c.id == rt.circuit_id) else {
        return;
    };

    enum PendingCommit {
        Scalar {
            node_id: String,
            next_stored: u64,
            next_clk: u8,
        },
        RamWrite {
            node_id: String,
            addr: Option<usize>,
            write_val: Option<u64>,
            next_clk: u8,
        },
        MatrixUpdate {
            node_id: String,
            clear: bool,
            row_write: Option<(usize, u8)>,
            next_clk: u8,
        },
    }

    let mut commits: Vec<PendingCommit> = Vec::new();

    for node in &circuit.nodes {
        let Some(mem) = rt.node_mem.get(&node.id) else {
            continue;
        };
        let w = node.attrs.bit_width.clamp(1, 64);
        let mask = width_mask(w);

        match node.kind {
            EdaComponentKind::DFlipFlop => {
                let clr = read_input(rt, &node.id, "clr", 1);
                let clk = read_input(rt, &node.id, "clk", 1);
                let (edge, cur_clk) = is_edge_triggered(mem.prev_clk, clk, node.attrs.trigger);
                let mut next_q = mem.stored & 1;
                if clr.is_fully_defined() && clr.value == 1 {
                    next_q = 0;
                } else if edge {
                    let d = read_input(rt, &node.id, "d", 1);
                    if d.is_fully_defined() {
                        next_q = d.value & 1;
                    }
                }
                commits.push(PendingCommit::Scalar {
                    node_id: node.id.clone(),
                    next_stored: next_q,
                    next_clk: cur_clk,
                });
            }
            EdaComponentKind::SrFlipFlop => {
                let clr = read_input(rt, &node.id, "clr", 1);
                let clk = read_input(rt, &node.id, "clk", 1);
                let (edge, cur_clk) = is_edge_triggered(mem.prev_clk, clk, node.attrs.trigger);
                let mut next_q = mem.stored & 1;
                if clr.is_fully_defined() && clr.value == 1 {
                    next_q = 0;
                } else if edge {
                    let s = read_input(rt, &node.id, "s", 1).value & 1;
                    let r = read_input(rt, &node.id, "r", 1).value & 1;
                    match (s, r) {
                        (1, 0) => next_q = 1,
                        (0, 1) => next_q = 0,
                        _ => {}
                    }
                }
                commits.push(PendingCommit::Scalar {
                    node_id: node.id.clone(),
                    next_stored: next_q,
                    next_clk: cur_clk,
                });
            }
            EdaComponentKind::JkFlipFlop => {
                let clr = read_input(rt, &node.id, "clr", 1);
                let clk = read_input(rt, &node.id, "clk", 1);
                let (edge, cur_clk) = is_edge_triggered(mem.prev_clk, clk, node.attrs.trigger);
                let mut next_q = mem.stored & 1;
                if clr.is_fully_defined() && clr.value == 1 {
                    next_q = 0;
                } else if edge {
                    let j = read_input(rt, &node.id, "j", 1).value & 1;
                    let k = read_input(rt, &node.id, "k", 1).value & 1;
                    next_q = match (j, k) {
                        (0, 0) => next_q,
                        (0, 1) => 0,
                        (1, 0) => 1,
                        _ => next_q ^ 1,
                    };
                }
                commits.push(PendingCommit::Scalar {
                    node_id: node.id.clone(),
                    next_stored: next_q,
                    next_clk: cur_clk,
                });
            }
            EdaComponentKind::TFlipFlop => {
                let clr = read_input(rt, &node.id, "clr", 1);
                let clk = read_input(rt, &node.id, "clk", 1);
                let (edge, cur_clk) = is_edge_triggered(mem.prev_clk, clk, node.attrs.trigger);
                let mut next_q = mem.stored & 1;
                if clr.is_fully_defined() && clr.value == 1 {
                    next_q = 0;
                } else if edge {
                    let t = read_input(rt, &node.id, "t", 1);
                    if t.is_fully_defined() && t.value == 1 {
                        next_q ^= 1;
                    }
                }
                commits.push(PendingCommit::Scalar {
                    node_id: node.id.clone(),
                    next_stored: next_q,
                    next_clk: cur_clk,
                });
            }
            EdaComponentKind::Register => {
                let clr = read_input(rt, &node.id, "clr", 1);
                let clk = read_input(rt, &node.id, "clk", 1);
                let en = read_input(rt, &node.id, "en", 1);
                let en_active = en.is_all_unknown() || (en.is_fully_defined() && en.value == 1);
                let (edge, cur_clk) = is_edge_triggered(mem.prev_clk, clk, node.attrs.trigger);
                let mut next_q = mem.stored & mask;
                if clr.is_fully_defined() && clr.value == 1 {
                    next_q = 0;
                } else if edge && en_active {
                    let d = read_input(rt, &node.id, "d", w);
                    if d.is_fully_defined() {
                        next_q = d.value & mask;
                    }
                }
                commits.push(PendingCommit::Scalar {
                    node_id: node.id.clone(),
                    next_stored: next_q,
                    next_clk: cur_clk,
                });
            }
            EdaComponentKind::Counter => {
                let clr = read_input(rt, &node.id, "clr", 1);
                let clk = read_input(rt, &node.id, "clk", 1);
                let en = read_input(rt, &node.id, "en", 1);
                let load = read_input(rt, &node.id, "load", 1);
                let en_active = en.is_all_unknown() || (en.is_fully_defined() && en.value == 1);
                let (edge, cur_clk) = is_edge_triggered(mem.prev_clk, clk, node.attrs.trigger);
                let mut next_q = mem.stored & mask;
                if clr.is_fully_defined() && clr.value == 1 {
                    next_q = 0;
                } else if edge {
                    if load.is_fully_defined() && load.value == 1 {
                        let d = read_input(rt, &node.id, "d", w);
                        if d.is_fully_defined() {
                            next_q = d.value & mask;
                        }
                    } else if en_active {
                        next_q = next_q.wrapping_add(1) & mask;
                    }
                }
                commits.push(PendingCommit::Scalar {
                    node_id: node.id.clone(),
                    next_stored: next_q,
                    next_clk: cur_clk,
                });
            }
            EdaComponentKind::Ram => {
                let addr_b = node.attrs.addr_bits.clamp(2, 8);
                let addr_v = read_input(rt, &node.id, "addr", addr_b);
                let we = read_input(rt, &node.id, "we", 1);
                let clk = read_input(rt, &node.id, "clk", 1);
                let (edge, cur_clk) = is_edge_triggered(mem.prev_clk, clk, node.attrs.trigger);
                let addr = if addr_v.is_fully_defined() {
                    Some((addr_v.value as usize) & ((1usize << addr_b) - 1))
                } else {
                    None
                };
                let write_val = if edge && we.is_fully_defined() && we.value == 1 {
                    let din = read_input(rt, &node.id, "din", w);
                    if din.is_fully_defined() {
                        Some(din.value & mask)
                    } else {
                        None
                    }
                } else {
                    None
                };
                commits.push(PendingCommit::RamWrite {
                    node_id: node.id.clone(),
                    addr,
                    write_val,
                    next_clk: cur_clk,
                });
            }
            EdaComponentKind::LedMatrix => {
                let clr = read_input(rt, &node.id, "clr", 1);
                let clk = read_input(rt, &node.id, "clk", 1);
                let we = read_input(rt, &node.id, "we", 1);
                let we_active = we.is_all_unknown() || (we.is_fully_defined() && we.value == 1);
                let (edge, cur_clk) = is_edge_triggered(mem.prev_clk, clk, node.attrs.trigger);
                let clear = clr.is_fully_defined() && clr.value == 1;
                let row_write = if !clear && edge && we_active {
                    let r = read_input(rt, &node.id, "row", 3);
                    let c = read_input(rt, &node.id, "cols", 8);
                    if r.is_fully_defined() && c.is_fully_defined() {
                        Some(((r.value as usize) & 7, (c.value & 0xff) as u8))
                    } else {
                        None
                    }
                } else {
                    None
                };
                commits.push(PendingCommit::MatrixUpdate {
                    node_id: node.id.clone(),
                    clear,
                    row_write,
                    next_clk: cur_clk,
                });
            }
            _ => {}
        }
    }

    for commit in commits {
        match commit {
            PendingCommit::Scalar {
                node_id,
                next_stored,
                next_clk,
            } => {
                if let Some(m) = rt.node_mem.get_mut(&node_id) {
                    m.stored = next_stored;
                    m.prev_clk = next_clk;
                }
            }
            PendingCommit::RamWrite {
                node_id,
                addr,
                write_val,
                next_clk,
            } => {
                if let Some(m) = rt.node_mem.get_mut(&node_id) {
                    m.prev_clk = next_clk;
                    m.active_addr = addr;
                    if let (Some(a), Some(v)) = (addr, write_val) {
                        if a < m.mem_words.len() {
                            m.mem_words[a] = v;
                        }
                    }
                }
            }
            PendingCommit::MatrixUpdate {
                node_id,
                clear,
                row_write,
                next_clk,
            } => {
                if let Some(m) = rt.node_mem.get_mut(&node_id) {
                    m.prev_clk = next_clk;
                    if clear {
                        m.matrix_rows = [0; 8];
                    } else if let Some((row, mask)) = row_write {
                        m.matrix_rows[row] = mask;
                    }
                }
            }
        }
    }

    for sub in rt.sub_runtimes.values_mut() {
        commit_sequential_recursive(sub, project);
    }
}

/// Evaluates combinational outputs of a single component node (supports all 41 component types).
fn eval_node_outputs(
    node: &EdaNode,
    rt: &mut CircuitRuntime,
    project: &EdaProject,
) -> Vec<(String, LogicValue)> {
    let w = node.attrs.bit_width.clamp(1, 64);
    let n_in = node.attrs.num_inputs.clamp(2, 4);
    let sel_b = node.attrs.select_bits.clamp(1, 3);
    let addr_b = node.attrs.addr_bits.clamp(2, 8);
    let stored = rt.node_mem.get(&node.id).map(|m| m.stored).unwrap_or(0);

    let read_gate_in = |rt_ref: &CircuitRuntime, idx: usize, pid: &str| -> LogicValue {
        let raw = read_input(rt_ref, &node.id, pid, w);
        let neg = node.attrs.negate_inputs.get(idx).copied().unwrap_or(false);
        if neg { raw.bit_not() } else { raw }
    };

    match node.kind {
        EdaComponentKind::InputPin => {
            let val = rt
                .node_mem
                .get(&node.id)
                .and_then(|m| m.override_val)
                .unwrap_or_else(|| LogicValue::known(w, stored));
            vec![("out".into(), val)]
        }
        EdaComponentKind::Constant | EdaComponentKind::DipSwitch => {
            vec![("out".into(), LogicValue::known(w, stored))]
        }
        EdaComponentKind::Clock | EdaComponentKind::Button => {
            vec![("out".into(), LogicValue::bit((stored & 1) != 0))]
        }
        EdaComponentKind::OutputPin
        | EdaComponentKind::Probe
        | EdaComponentKind::Tunnel
        | EdaComponentKind::Splitter
        | EdaComponentKind::PullResistor
        | EdaComponentKind::SevenSeg
        | EdaComponentKind::HexDisplay
        | EdaComponentKind::LedMatrix => Vec::new(),

        EdaComponentKind::TriStateBuffer => {
            let d = read_input(rt, &node.id, "in", w);
            let en = read_input(rt, &node.id, "en", 1);
            let out = if en.has_error() {
                LogicValue::error(w)
            } else if en.is_fully_defined() && en.value == 1 {
                d
            } else {
                // Disabled (0 or X) -> High-Z (floating X) so other bus drivers work without contention!
                LogicValue::unknown(w)
            };
            vec![("out".into(), out)]
        }

        EdaComponentKind::Buffer => {
            let a = read_gate_in(rt, 0, "a");
            vec![("out".into(), a)]
        }
        EdaComponentKind::Not => {
            let a = read_gate_in(rt, 0, "a");
            vec![("out".into(), a.bit_not())]
        }
        EdaComponentKind::And
        | EdaComponentKind::Or
        | EdaComponentKind::Nand
        | EdaComponentKind::Nor
        | EdaComponentKind::Xor
        | EdaComponentKind::Xnor => {
            let names = ["a", "b", "c", "d"];
            let mut acc = read_gate_in(rt, 0, names[0]);
            for i in 1..n_in as usize {
                let rhs = read_gate_in(rt, i, names[i]);
                acc = match node.kind {
                    EdaComponentKind::And | EdaComponentKind::Nand => acc.bit_and(rhs),
                    EdaComponentKind::Or | EdaComponentKind::Nor => acc.bit_or(rhs),
                    _ => acc.bit_xor(rhs),
                };
            }
            if matches!(
                node.kind,
                EdaComponentKind::Nand | EdaComponentKind::Nor | EdaComponentKind::Xnor
            ) {
                acc = acc.bit_not();
            }
            vec![("out".into(), acc)]
        }

        EdaComponentKind::Mux => {
            let sel = read_input(rt, &node.id, "sel", sel_b);
            let out = if sel.has_error() {
                LogicValue::error(w)
            } else if sel.has_unknown() {
                LogicValue::unknown(w)
            } else {
                let idx = (sel.value as usize) & ((1usize << sel_b) - 1);
                read_input(rt, &node.id, &format!("d{idx}"), w)
            };
            vec![("out".into(), out)]
        }
        EdaComponentKind::Demux => {
            let count = 1usize << sel_b;
            let d = read_input(rt, &node.id, "in", w);
            let sel = read_input(rt, &node.id, "sel", sel_b);
            let mut outs = Vec::with_capacity(count);
            for i in 0..count {
                let val = if sel.has_error() {
                    LogicValue::error(w)
                } else if sel.has_unknown() {
                    LogicValue::unknown(w)
                } else if (sel.value as usize) == i {
                    d
                } else {
                    LogicValue::known(w, 0)
                };
                outs.push((format!("y{i}"), val));
            }
            outs
        }
        EdaComponentKind::Decoder => {
            let count = 1usize << sel_b;
            let sel = read_input(rt, &node.id, "sel", sel_b);
            let en = read_input(rt, &node.id, "en", 1);
            let enabled = en.is_all_unknown() || (en.is_fully_defined() && en.value == 1);
            let mut outs = Vec::with_capacity(count);
            for i in 0..count {
                let val = if !enabled {
                    LogicValue::ZERO
                } else if sel.has_error() {
                    LogicValue::ERROR_1
                } else if sel.has_unknown() {
                    LogicValue::UNKNOWN_1
                } else {
                    LogicValue::bit((sel.value as usize) == i)
                };
                outs.push((format!("y{i}"), val));
            }
            outs
        }
        EdaComponentKind::PriorityEncoder => {
            let count = 1usize << sel_b;
            let mut highest: Option<usize> = None;
            for i in 0..count {
                let v = read_input(rt, &node.id, &format!("i{i}"), 1);
                if v.is_fully_defined() && v.value == 1 {
                    highest = Some(i);
                }
            }
            match highest {
                Some(idx) => vec![
                    ("out".into(), LogicValue::known(sel_b, idx as u64)),
                    ("valid".into(), LogicValue::ONE),
                ],
                None => vec![
                    ("out".into(), LogicValue::known(sel_b, 0)),
                    ("valid".into(), LogicValue::ZERO),
                ],
            }
        }

        EdaComponentKind::HalfAdder => {
            let a = read_input(rt, &node.id, "a", 1);
            let b = read_input(rt, &node.id, "b", 1);
            vec![("sum".into(), a.bit_xor(b)), ("cout".into(), a.bit_and(b))]
        }
        EdaComponentKind::FullAdder => {
            let a = read_input(rt, &node.id, "a", 1);
            let b = read_input(rt, &node.id, "b", 1);
            let cin_raw = read_input(rt, &node.id, "cin", 1);
            let cin = if cin_raw.is_all_unknown() {
                LogicValue::ZERO
            } else {
                cin_raw
            };
            let (s, c) = a.add_with_carry(b, cin);
            vec![("sum".into(), s), ("cout".into(), c)]
        }
        EdaComponentKind::Adder => {
            let a = read_input(rt, &node.id, "a", w);
            let b = read_input(rt, &node.id, "b", w);
            let cin_raw = read_input(rt, &node.id, "cin", 1);
            let cin = if cin_raw.is_all_unknown() {
                LogicValue::ZERO
            } else {
                cin_raw
            };
            let (s, c) = a.add_with_carry(b, cin);
            vec![("sum".into(), s), ("cout".into(), c)]
        }
        EdaComponentKind::Subtractor => {
            let a = read_input(rt, &node.id, "a", w);
            let b = read_input(rt, &node.id, "b", w);
            let bin_raw = read_input(rt, &node.id, "bin", 1);
            let bin = if bin_raw.is_all_unknown() {
                LogicValue::ZERO
            } else {
                bin_raw
            };
            let (d, bo) = a.sub_with_borrow(b, bin);
            vec![("diff".into(), d), ("bout".into(), bo)]
        }
        EdaComponentKind::Comparator => {
            let a = read_input(rt, &node.id, "a", w);
            let b = read_input(rt, &node.id, "b", w);
            if a.has_error() || b.has_error() {
                vec![
                    ("lt".into(), LogicValue::ERROR_1),
                    ("eq".into(), LogicValue::ERROR_1),
                    ("gt".into(), LogicValue::ERROR_1),
                ]
            } else if a.has_unknown() || b.has_unknown() {
                vec![
                    ("lt".into(), LogicValue::UNKNOWN_1),
                    ("eq".into(), LogicValue::UNKNOWN_1),
                    ("gt".into(), LogicValue::UNKNOWN_1),
                ]
            } else {
                let ord = if node.attrs.signed {
                    a.to_signed_i64().cmp(&b.to_signed_i64())
                } else {
                    a.value.cmp(&b.value)
                };
                vec![
                    ("lt".into(), LogicValue::bit(ord.is_lt())),
                    ("eq".into(), LogicValue::bit(ord.is_eq())),
                    ("gt".into(), LogicValue::bit(ord.is_gt())),
                ]
            }
        }
        EdaComponentKind::Shifter => {
            let amt_w = ((w as f64).log2().ceil() as u8).max(1);
            let inp = read_input(rt, &node.id, "in", w);
            let amt_raw = read_input(rt, &node.id, "amt", amt_w);
            let amt = if amt_raw.is_all_unknown() {
                LogicValue::known(amt_w, 1)
            } else {
                amt_raw
            };
            vec![("out".into(), inp.shift(amt, node.attrs.shift_mode))]
        }

        EdaComponentKind::DFlipFlop
        | EdaComponentKind::SrFlipFlop
        | EdaComponentKind::JkFlipFlop
        | EdaComponentKind::TFlipFlop => {
            let clr = read_input(rt, &node.id, "clr", 1);
            let q_bit = if clr.is_fully_defined() && clr.value == 1 {
                if let Some(m) = rt.node_mem.get_mut(&node.id) {
                    m.stored = 0;
                }
                false
            } else {
                (stored & 1) != 0
            };
            vec![
                ("q".into(), LogicValue::bit(q_bit)),
                ("qn".into(), LogicValue::bit(!q_bit)),
            ]
        }
        EdaComponentKind::Register => {
            let clr = read_input(rt, &node.id, "clr", 1);
            let q = if clr.is_fully_defined() && clr.value == 1 {
                if let Some(m) = rt.node_mem.get_mut(&node.id) {
                    m.stored = 0;
                }
                0
            } else {
                stored & width_mask(w)
            };
            vec![("q".into(), LogicValue::known(w, q))]
        }
        EdaComponentKind::Counter => {
            let clr = read_input(rt, &node.id, "clr", 1);
            let mask = width_mask(w);
            let q = if clr.is_fully_defined() && clr.value == 1 {
                if let Some(m) = rt.node_mem.get_mut(&node.id) {
                    m.stored = 0;
                }
                0
            } else {
                stored & mask
            };
            vec![
                ("q".into(), LogicValue::known(w, q)),
                ("ovf".into(), LogicValue::bit(q == mask)),
            ]
        }
        EdaComponentKind::Rom => {
            let addr_v = read_input(rt, &node.id, "addr", addr_b);
            let en = read_input(rt, &node.id, "en", 1);
            let oe = en.is_all_unknown() || (en.is_fully_defined() && en.value == 1);
            let out = if !oe {
                LogicValue::unknown(w)
            } else if addr_v.has_error() {
                LogicValue::error(w)
            } else if addr_v.has_unknown() {
                LogicValue::unknown(w)
            } else {
                let idx = (addr_v.value as usize) & ((1usize << addr_b) - 1);
                if let Some(m) = rt.node_mem.get_mut(&node.id) {
                    m.active_addr = Some(idx);
                    let word = m.mem_words.get(idx).copied().unwrap_or(0);
                    LogicValue::known(w, word)
                } else {
                    LogicValue::known(w, 0)
                }
            };
            vec![("dout".into(), out)]
        }
        EdaComponentKind::Ram => {
            let addr_v = read_input(rt, &node.id, "addr", addr_b);
            let oe_v = read_input(rt, &node.id, "oe", 1);
            let oe = oe_v.is_all_unknown() || (oe_v.is_fully_defined() && oe_v.value == 1);
            let out = if !oe {
                LogicValue::unknown(w)
            } else if addr_v.has_error() {
                LogicValue::error(w)
            } else if addr_v.has_unknown() {
                LogicValue::unknown(w)
            } else {
                let idx = (addr_v.value as usize) & ((1usize << addr_b) - 1);
                if let Some(m) = rt.node_mem.get_mut(&node.id) {
                    m.active_addr = Some(idx);
                    let word = m.mem_words.get(idx).copied().unwrap_or(0);
                    LogicValue::known(w, word)
                } else {
                    LogicValue::known(w, 0)
                }
            };
            vec![("dout".into(), out)]
        }

        EdaComponentKind::Subcircuit => {
            let sub_id = node.attrs.subcircuit_id.clone();
            let Some(sub_circuit) = project.circuits.iter().find(|c| c.id == sub_id) else {
                return Vec::new();
            };
            // Gather input pin values from parent circuit before borrowing sub_runtime mutably
            let mut input_feeds: Vec<(String, LogicValue)> = Vec::new();
            let mut output_pins: Vec<(String, u8)> = Vec::new();
            for sn in &sub_circuit.nodes {
                if sn.kind == EdaComponentKind::InputPin {
                    let sw = sn.attrs.bit_width.clamp(1, 64);
                    let val = read_input(rt, &node.id, &sn.id, sw);
                    input_feeds.push((sn.id.clone(), val));
                } else if sn.kind == EdaComponentKind::OutputPin {
                    output_pins.push((sn.id.clone(), sn.attrs.bit_width.clamp(1, 64)));
                }
            }
            let Some(sub_rt) = rt.sub_runtimes.get_mut(&node.id) else {
                return Vec::new();
            };
            for (pin_id, val) in input_feeds {
                let entry = sub_rt.node_mem.entry(pin_id).or_default();
                entry.stored = val.value;
                entry.override_val = Some(val);
            }
            propagate_runtime(sub_rt, project, false);
            let mut outs = Vec::with_capacity(output_pins.len());
            for (pin_id, pw) in output_pins {
                let val = read_input(sub_rt, &pin_id, "in", pw);
                outs.push((pin_id, val));
            }
            outs
        }
    }
}

fn runtime_mut_at<'a>(
    root: &'a mut CircuitRuntime,
    path: &[String],
) -> Result<&'a mut CircuitRuntime, String> {
    let mut cur = root;
    for inst_id in path {
        cur = cur
            .sub_runtimes
            .get_mut(inst_id)
            .map(|b| b.as_mut())
            .ok_or_else(|| format!("未找到子电路实例: {inst_id}"))?;
    }
    Ok(cur)
}

/// Recomputes one `WireThread` by combining all output drivers connected to any bundle bit in the thread.
fn resolve_thread_value(
    rt: &CircuitRuntime,
    thread_id: usize,
    bundle_drivers: &[Vec<PortKey>],
) -> LogicValue {
    let Some(t) = rt.netlist.threads.get(thread_id) else {
        return LogicValue::UNKNOWN_1;
    };
    let mut acc = LogicValue::UNKNOWN_1;
    for &(b_id, bit_idx) in &t.members {
        if let Some(drivers) = bundle_drivers.get(b_id) {
            for drv_key in drivers {
                if let Some(&drv_val) = rt.driven_outputs.get(drv_key) {
                    let bit_v = drv_val.bit_at(bit_idx);
                    acc = acc.combine(bit_v);
                }
            }
        }
    }
    if acc.is_all_unknown() {
        if t.pull_up && t.pull_down {
            return LogicValue::ERROR_1;
        } else if t.pull_up {
            return LogicValue::ONE;
        } else if t.pull_down {
            return LogicValue::ZERO;
        }
    }
    acc
}

/// Core discrete-time event-driven propagation loop (`BinaryHeap<Reverse<SimEvent>>`)
/// with exact oscillation window tracking (`75%..100%` of `MAX_PROP_STEPS`).
fn propagate_runtime(rt: &mut CircuitRuntime, project: &EdaProject, check_edge_commit: bool) {
    let Some(circuit) = project.circuits.iter().find(|c| c.id == rt.circuit_id) else {
        return;
    };

    // Build per-bundle list of driving output PortKeys for O(deg) thread resolution
    let mut bundle_drivers: Vec<Vec<PortKey>> = vec![Vec::new(); rt.netlist.bundles.len()];
    for node in &circuit.nodes {
        if let Some(specs) = rt.netlist.node_ports.get(&node.id) {
            for sp in specs {
                if sp.dir == crate::model::PortDir::Out {
                    let key = (node.id.clone(), sp.id.clone());
                    if let Some(&b_id) = rt.netlist.port_to_bundle.get(&key) {
                        bundle_drivers[b_id].push(key);
                    }
                }
            }
        }
    }

    let node_by_id: HashMap<&str, &EdaNode> =
        circuit.nodes.iter().map(|n| (n.id.as_str(), n)).collect();

    let mut queue: BinaryHeap<Reverse<SimEvent>> = BinaryHeap::new();
    let mut serial: u64 = 0;

    // Resolve pull-resistor baseline into thread values first so feedback loops
    // anchored by pull-up/pull-down resistors evaluate from their pulled state at t=0.
    for t_id in 0..rt.netlist.threads.len() {
        let resolved = resolve_thread_value(rt, t_id, &bundle_drivers);
        rt.thread_values[t_id] = resolved;
    }

    // Seed initial outputs of every node into time=0 event batch
    let initial_node_ids: Vec<String> = circuit.nodes.iter().map(|n| n.id.clone()).collect();
    for nid in &initial_node_ids {
        let Some(&node) = node_by_id.get(nid.as_str()) else {
            continue;
        };
        let outs = eval_node_outputs(node, rt, project);
        for (pid, val) in outs {
            let key = (nid.clone(), pid.clone());
            if rt.driven_outputs.get(&key) != Some(&val) || rt.last_event_count == 0 {
                serial += 1;
                queue.push(Reverse(SimEvent {
                    time: 0,
                    serial,
                    node_id: nid.clone(),
                    port_id: pid,
                    val_width: val.width,
                    val_bits: val.value,
                    val_unk: val.unknown,
                    val_err: val.error,
                }));
            }
        }
    }

    let mut steps = 0usize;
    let mut total_events = 0usize;
    let mut osc_nodes: HashSet<String> = HashSet::new();
    let mut osc_wires: HashSet<String> = HashSet::new();
    let mut converged = true;

    while let Some(Reverse(first_ev)) = queue.peek().cloned() {
        let cur_time = first_ev.time;
        steps += 1;
        if steps > MAX_PROP_STEPS {
            converged = false;
            break;
        }
        let tracking_osc = steps >= OSC_TRACK_START;

        let mut dirty_threads: HashSet<usize> = HashSet::new();
        while let Some(Reverse(ev)) = queue.peek() {
            if ev.time != cur_time {
                break;
            }
            let Reverse(ev) = queue.pop().unwrap();
            total_events += 1;
            let val = ev.to_value();
            let key = (ev.node_id.clone(), ev.port_id.clone());
            rt.driven_outputs.insert(key.clone(), val);

            if let Some(&b_id) = rt.netlist.port_to_bundle.get(&key) {
                for bit in 0..rt.netlist.bundles[b_id].width {
                    if let Some(&t_id) = rt.netlist.bundle_bit_to_thread.get(&(b_id, bit)) {
                        dirty_threads.insert(t_id);
                    }
                }
                if tracking_osc {
                    osc_nodes.insert(ev.node_id.clone());
                    for wid in &rt.netlist.bundles[b_id].wire_ids {
                        osc_wires.insert(wid.clone());
                    }
                }
            }
        }

        let mut dirty_nodes: HashSet<String> = HashSet::new();
        for t_id in dirty_threads {
            let next_v = resolve_thread_value(rt, t_id, &bundle_drivers);
            if rt.thread_values[t_id] != next_v {
                rt.thread_values[t_id] = next_v;
                for sink in &rt.netlist.threads[t_id].sink_nodes {
                    dirty_nodes.insert(sink.clone());
                }
                if tracking_osc {
                    for &(b_id, _) in &rt.netlist.threads[t_id].members {
                        for wid in &rt.netlist.bundles[b_id].wire_ids {
                            osc_wires.insert(wid.clone());
                        }
                    }
                }
            }
        }

        let mut sorted_dirty: Vec<String> = dirty_nodes.into_iter().collect();
        sorted_dirty.sort();

        for nid in sorted_dirty {
            let Some(&node) = node_by_id.get(nid.as_str()) else {
                continue;
            };
            let outs = eval_node_outputs(node, rt, project);
            for (pid, val) in outs {
                let key = (nid.clone(), pid.clone());
                if rt.driven_outputs.get(&key) != Some(&val) {
                    serial += 1;
                    queue.push(Reverse(SimEvent {
                        time: cur_time + 1,
                        serial,
                        node_id: nid.clone(),
                        port_id: pid,
                        val_width: val.width,
                        val_bits: val.value,
                        val_unk: val.unknown,
                        val_err: val.error,
                    }));
                }
            }
        }
    }

    rt.converged = converged;
    rt.oscillating = !converged;
    rt.last_event_count = total_events;
    if rt.oscillating {
        let mut ns: Vec<String> = osc_nodes.into_iter().collect();
        ns.sort();
        let mut ws: Vec<String> = osc_wires.into_iter().collect();
        ws.sort();
        rt.oscillating_nodes = ns;
        rt.oscillating_wires = ws;
    } else {
        rt.oscillating_nodes.clear();
        rt.oscillating_wires.clear();
    }

    // If a manual button/switch drove a sequential CLK pin directly, detect edge & commit
    if check_edge_commit && rt.converged {
        let mut any_edge = false;
        for node in &circuit.nodes {
            if matches!(
                node.kind,
                EdaComponentKind::DFlipFlop
                    | EdaComponentKind::SrFlipFlop
                    | EdaComponentKind::JkFlipFlop
                    | EdaComponentKind::TFlipFlop
                    | EdaComponentKind::Register
                    | EdaComponentKind::Counter
                    | EdaComponentKind::Ram
                    | EdaComponentKind::LedMatrix
            ) {
                if let Some(mem) = rt.node_mem.get(&node.id) {
                    let clk = read_input(rt, &node.id, "clk", 1);
                    if clk.is_fully_defined() && (clk.value as u8) != mem.prev_clk {
                        any_edge = true;
                        break;
                    }
                }
            }
        }
        if any_edge {
            commit_sequential_recursive(rt, project);
            propagate_runtime(rt, project, false);
        }
    }
}
