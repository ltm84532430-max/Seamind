use std::collections::{HashMap, HashSet};
use crate::model::{
    component_ports, default_splitter_slices, EdaCircuit, EdaComponentKind, EdaProject, PortDir,
    PortSpec, WidthMismatchDiagnostic,
};
use crate::value::LogicValue;

/// Endpoint key `(node_id, port_id)`.
pub type PortKey = (String, String);

#[derive(Debug, Clone)]
pub struct WireBundleInfo {
    pub id: usize,
    pub width: u8,
    pub wire_ids: Vec<String>,
    pub endpoints: Vec<PortKey>,
    pub pull_up: bool,
    pub pull_down: bool,
    pub width_mismatch: bool,
}

#[derive(Debug, Clone)]
pub struct WireThreadInfo {
    pub id: usize,
    /// All `(bundle_id, bit_index)` pairs belonging to this contiguous 1-bit electrical trace.
    pub members: Vec<(usize, u8)>,
    pub pull_up: bool,
    pub pull_down: bool,
    /// Downstream component node IDs that listen on this thread (for dirty wake-ups).
    pub sink_nodes: Vec<String>,
}

/// Static compiled connectivity netlist for one circuit (rebuilt only when topology changes).
#[derive(Debug, Clone)]
pub struct CompiledNetlist {
    pub bundles: Vec<WireBundleInfo>,
    pub threads: Vec<WireThreadInfo>,
    /// `(node_id, port_id)` -> `bundle_id`
    pub port_to_bundle: HashMap<PortKey, usize>,
    /// `wire_id` -> `bundle_id`
    pub wire_to_bundle: HashMap<String, usize>,
    /// `(bundle_id, bit_index)` -> `thread_id`
    pub bundle_bit_to_thread: HashMap<(usize, u8), usize>,
    /// Cached port metadata per node
    pub node_ports: HashMap<String, Vec<PortSpec>>,
    pub width_mismatches: Vec<WidthMismatchDiagnostic>,
}

struct UnionFind {
    parent: Vec<usize>,
}

impl UnionFind {
    fn new(n: usize) -> Self {
        Self {
            parent: (0..n).collect(),
        }
    }
    fn find(&mut self, mut x: usize) -> usize {
        while self.parent[x] != x {
            self.parent[x] = self.parent[self.parent[x]];
            x = self.parent[x];
        }
        x
    }
    fn union(&mut self, a: usize, b: usize) {
        let ra = self.find(a);
        let rb = self.find(b);
        if ra != rb {
            self.parent[rb] = ra;
        }
    }
}

impl CompiledNetlist {
    /// Compiles a circuit's wires, tunnels, pull resistors, and splitters into a two-layer
    /// `WireBundle` + `WireThread` connectivity netlist with bit-width verification.
    pub fn compile(circuit: &EdaCircuit, project: &EdaProject) -> Self {
        let mut node_ports: HashMap<String, Vec<PortSpec>> = HashMap::new();
        let mut port_index: HashMap<PortKey, usize> = HashMap::new();
        let mut all_ports: Vec<(PortKey, PortSpec, EdaComponentKind)> = Vec::new();

        for node in &circuit.nodes {
            let specs = component_ports(node, project);
            for sp in &specs {
                let key = (node.id.clone(), sp.id.clone());
                let idx = all_ports.len();
                port_index.insert(key.clone(), idx);
                all_ports.push((key, sp.clone(), node.kind));
            }
            node_ports.insert(node.id.clone(), specs);
        }

        let mut uf = UnionFind::new(all_ports.len());

        // 1. Merge endpoints connected by physical wires
        for wire in &circuit.wires {
            let k1 = (wire.from_node_id.clone(), wire.from_port.clone());
            let k2 = (wire.to_node_id.clone(), wire.to_port.clone());
            if let (Some(&i1), Some(&i2)) = (port_index.get(&k1), port_index.get(&k2)) {
                uf.union(i1, i2);
            }
        }

        // 2. Merge all Tunnel nodes sharing the same non-empty tunnel name
        let mut tunnel_groups: HashMap<String, Vec<usize>> = HashMap::new();
        for node in &circuit.nodes {
            if node.kind == EdaComponentKind::Tunnel {
                let name = if node.attrs.tunnel_name.trim().is_empty() {
                    node.label.trim().to_string()
                } else {
                    node.attrs.tunnel_name.trim().to_string()
                };
                if !name.is_empty() {
                    if let Some(&idx) = port_index.get(&(node.id.clone(), "io".to_string())) {
                        tunnel_groups.entry(name).or_default().push(idx);
                    }
                }
            }
        }
        for indices in tunnel_groups.values() {
            for pair in indices.windows(2) {
                uf.union(pair[0], pair[1]);
            }
        }

        // 3. Collect WireBundles
        let mut root_to_bundle: HashMap<usize, usize> = HashMap::new();
        let mut bundles: Vec<WireBundleInfo> = Vec::new();
        let mut port_to_bundle: HashMap<PortKey, usize> = HashMap::new();

        let node_map: HashMap<&str, &crate::model::EdaNode> = circuit
            .nodes
            .iter()
            .map(|n| (n.id.as_str(), n))
            .collect();

        for (idx, (key, spec, kind)) in all_ports.iter().enumerate() {
            let root = uf.find(idx);
            let b_id = *root_to_bundle.entry(root).or_insert_with(|| {
                let id = bundles.len();
                bundles.push(WireBundleInfo {
                    id,
                    width: spec.width,
                    wire_ids: Vec::new(),
                    endpoints: Vec::new(),
                    pull_up: false,
                    pull_down: false,
                    width_mismatch: false,
                });
                id
            });
            port_to_bundle.insert(key.clone(), b_id);
            let b = &mut bundles[b_id];
            b.endpoints.push(key.clone());
            if *kind == EdaComponentKind::PullResistor {
                if let Some(n) = node_map.get(key.0.as_str()) {
                    if n.attrs.pull_value == 1 {
                        b.pull_up = true;
                    } else {
                        b.pull_down = true;
                    }
                }
            }
        }

        // Associate wires with their bundle
        let mut wire_to_bundle: HashMap<String, usize> = HashMap::new();
        for wire in &circuit.wires {
            let k1 = (wire.from_node_id.clone(), wire.from_port.clone());
            if let Some(&b_id) = port_to_bundle.get(&k1) {
                wire_to_bundle.insert(wire.id.clone(), b_id);
                bundles[b_id].wire_ids.push(wire.id.clone());
            }
        }

        // 4. Verify width compatibility within each WireBundle
        let mut width_mismatches: Vec<WidthMismatchDiagnostic> = Vec::new();
        for b in &mut bundles {
            let mut widths: HashSet<u8> = HashSet::new();
            let mut max_w = 1u8;
            for ep in &b.endpoints {
                if let Some(&p_idx) = port_index.get(ep) {
                    let w = all_ports[p_idx].1.width;
                    widths.insert(w);
                    if w > max_w {
                        max_w = w;
                    }
                }
            }
            b.width = max_w;
            if widths.len() > 1 {
                b.width_mismatch = true;
                let mut sorted: Vec<u8> = widths.into_iter().collect();
                sorted.sort_unstable();
                let expected = sorted[0];
                let actual = *sorted.last().unwrap_or(&expected);
                width_mismatches.push(WidthMismatchDiagnostic {
                    wire_ids: b.wire_ids.clone(),
                    expected_width: expected,
                    actual_width: actual,
                    message: format!(
                        "总线位宽不匹配：{} bit 与 {} bit 引脚直接相连",
                        expected, actual
                    ),
                });
            }
        }

        // 5. Build 1-bit WireThreads penetrating Splitters
        let mut bit_nodes: Vec<(usize, u8)> = Vec::new();
        let mut bit_to_idx: HashMap<(usize, u8), usize> = HashMap::new();
        for b in &bundles {
            for bit in 0..b.width {
                let idx = bit_nodes.len();
                bit_to_idx.insert((b.id, bit), idx);
                bit_nodes.push((b.id, bit));
            }
        }

        let mut thread_uf = UnionFind::new(bit_nodes.len());

        // Connect Splitter bus bits <-> branch bits bidirectionally!
        for node in &circuit.nodes {
            if node.kind != EdaComponentKind::Splitter {
                continue;
            }
            let bus_w = node.attrs.bit_width.clamp(2, 64);
            let slices = if node.attrs.split_slices.is_empty() {
                default_splitter_slices(bus_w)
            } else {
                node.attrs.split_slices.clone()
            };
            let Some(&bus_bundle) = port_to_bundle.get(&(node.id.clone(), "bus".to_string()))
            else {
                continue;
            };
            for (s_idx, slice) in slices.iter().enumerate() {
                let port_name = format!("b{s_idx}");
                let Some(&branch_bundle) = port_to_bundle.get(&(node.id.clone(), port_name))
                else {
                    continue;
                };
                for k in 0..slice.width {
                    let bus_bit = slice.start.saturating_add(k);
                    if let (Some(&i_bus), Some(&i_br)) = (
                        bit_to_idx.get(&(bus_bundle, bus_bit)),
                        bit_to_idx.get(&(branch_bundle, k)),
                    ) {
                        thread_uf.union(i_bus, i_br);
                    }
                }
            }
        }

        // Collect WireThreads & sink nodes
        let mut bundle_sinks: HashMap<usize, HashSet<String>> = HashMap::new();
        for (key, spec, kind) in all_ports.iter().map(|(k, s, kd)| (k, s, kd)) {
            if *kind == EdaComponentKind::Tunnel
                || *kind == EdaComponentKind::Splitter
                || *kind == EdaComponentKind::PullResistor
            {
                continue;
            }
            if matches!(spec.dir, PortDir::In | PortDir::InOut) {
                if let Some(&b_id) = port_to_bundle.get(key) {
                    bundle_sinks.entry(b_id).or_default().insert(key.0.clone());
                }
            }
        }

        let mut root_to_thread: HashMap<usize, usize> = HashMap::new();
        let mut threads: Vec<WireThreadInfo> = Vec::new();
        let mut bundle_bit_to_thread: HashMap<(usize, u8), usize> = HashMap::new();

        for (idx, &(b_id, bit)) in bit_nodes.iter().enumerate() {
            let root = thread_uf.find(idx);
            let t_id = *root_to_thread.entry(root).or_insert_with(|| {
                let id = threads.len();
                threads.push(WireThreadInfo {
                    id,
                    members: Vec::new(),
                    pull_up: false,
                    pull_down: false,
                    sink_nodes: Vec::new(),
                });
                id
            });
            bundle_bit_to_thread.insert((b_id, bit), t_id);
            let t = &mut threads[t_id];
            t.members.push((b_id, bit));
            t.pull_up |= bundles[b_id].pull_up;
            t.pull_down |= bundles[b_id].pull_down;
        }

        for t in &mut threads {
            let mut sinks: HashSet<String> = HashSet::new();
            for &(b_id, _) in &t.members {
                if let Some(set) = bundle_sinks.get(&b_id) {
                    for s in set {
                        sinks.insert(s.clone());
                    }
                }
            }
            let mut v: Vec<String> = sinks.into_iter().collect();
            v.sort();
            t.sink_nodes = v;
        }

        Self {
            bundles,
            threads,
            port_to_bundle,
            wire_to_bundle,
            bundle_bit_to_thread,
            node_ports,
            width_mismatches,
        }
    }

    /// Reads the current multi-bit `LogicValue` of a `WireBundle` from resolved 1-bit thread states.
    pub fn read_bundle_value(&self, bundle_id: usize, thread_vals: &[LogicValue]) -> LogicValue {
        let Some(b) = self.bundles.get(bundle_id) else {
            return LogicValue::UNKNOWN_1;
        };
        if b.width_mismatch {
            return LogicValue::error(b.width);
        }
        let mut out = LogicValue::unknown(b.width);
        for bit in 0..b.width {
            if let Some(&t_id) = self.bundle_bit_to_thread.get(&(bundle_id, bit)) {
                let tv = thread_vals.get(t_id).copied().unwrap_or(LogicValue::UNKNOWN_1);
                out = out.with_bit(bit, tv);
            }
        }
        out
    }
}
