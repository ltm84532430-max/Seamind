export type LogicBit = 0 | 1;

export type LogicGateKind =
  | 'INPUT'
  | 'CLOCK'
  | 'OUTPUT'
  | 'AND'
  | 'OR'
  | 'NOT'
  | 'NAND'
  | 'NOR'
  | 'XOR'
  | 'XNOR'
  | 'MUX2'
  | 'HALF_ADDER'
  | 'FULL_ADDER'
  | 'DFF';

export interface LogicPortSpec {
  id: string;
  label: string;
}

export interface LogicGateSpec {
  kind: LogicGateKind;
  label: string;
  shortLabel: string;
  category: 'io' | 'gate' | 'block';
  width: number;
  height: number;
  inputs: ReadonlyArray<LogicPortSpec>;
  outputs: ReadonlyArray<LogicPortSpec>;
}

export const LOGIC_GATE_SPECS: Record<LogicGateKind, LogicGateSpec> = {
  INPUT: {
    kind: 'INPUT',
    label: '输入开关',
    shortLabel: 'IN',
    category: 'io',
    width: 68,
    height: 36,
    inputs: [],
    outputs: [{ id: 'out', label: 'Q' }],
  },
  CLOCK: {
    kind: 'CLOCK',
    label: '时钟脉冲 CLK',
    shortLabel: 'CLK',
    category: 'io',
    width: 72,
    height: 36,
    inputs: [],
    outputs: [{ id: 'out', label: 'CLK' }],
  },
  OUTPUT: {
    kind: 'OUTPUT',
    label: 'LED 输出探针',
    shortLabel: 'LED',
    category: 'io',
    width: 68,
    height: 36,
    inputs: [{ id: 'in', label: 'D' }],
    outputs: [],
  },
  AND: {
    kind: 'AND',
    label: '与门 AND',
    shortLabel: 'AND',
    category: 'gate',
    width: 76,
    height: 46,
    inputs: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    outputs: [{ id: 'out', label: 'Y' }],
  },
  OR: {
    kind: 'OR',
    label: '或门 OR',
    shortLabel: 'OR',
    category: 'gate',
    width: 76,
    height: 46,
    inputs: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    outputs: [{ id: 'out', label: 'Y' }],
  },
  NOT: {
    kind: 'NOT',
    label: '非门 NOT',
    shortLabel: 'NOT',
    category: 'gate',
    width: 68,
    height: 40,
    inputs: [{ id: 'a', label: 'A' }],
    outputs: [{ id: 'out', label: 'Y' }],
  },
  NAND: {
    kind: 'NAND',
    label: '与非门 NAND',
    shortLabel: 'NAND',
    category: 'gate',
    width: 80,
    height: 46,
    inputs: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    outputs: [{ id: 'out', label: 'Y' }],
  },
  NOR: {
    kind: 'NOR',
    label: '或非门 NOR',
    shortLabel: 'NOR',
    category: 'gate',
    width: 80,
    height: 46,
    inputs: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    outputs: [{ id: 'out', label: 'Y' }],
  },
  XOR: {
    kind: 'XOR',
    label: '异或门 XOR',
    shortLabel: 'XOR',
    category: 'gate',
    width: 80,
    height: 46,
    inputs: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    outputs: [{ id: 'out', label: 'Y' }],
  },
  XNOR: {
    kind: 'XNOR',
    label: '同或门 XNOR',
    shortLabel: 'XNOR',
    category: 'gate',
    width: 84,
    height: 46,
    inputs: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    outputs: [{ id: 'out', label: 'Y' }],
  },
  MUX2: {
    kind: 'MUX2',
    label: '2-1 多路选择器',
    shortLabel: 'MUX',
    category: 'block',
    width: 88,
    height: 66,
    inputs: [
      { id: 'a', label: 'D0' },
      { id: 'b', label: 'D1' },
      { id: 'sel', label: 'S' },
    ],
    outputs: [{ id: 'out', label: 'Y' }],
  },
  HALF_ADDER: {
    kind: 'HALF_ADDER',
    label: '半加器 HA',
    shortLabel: 'HA',
    category: 'block',
    width: 88,
    height: 56,
    inputs: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    outputs: [
      { id: 'sum', label: 'S' },
      { id: 'cout', label: 'C' },
    ],
  },
  FULL_ADDER: {
    kind: 'FULL_ADDER',
    label: '全加器 FA',
    shortLabel: 'FA',
    category: 'block',
    width: 92,
    height: 68,
    inputs: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
      { id: 'cin', label: 'Cin' },
    ],
    outputs: [
      { id: 'sum', label: 'S' },
      { id: 'cout', label: 'Co' },
    ],
  },
  DFF: {
    kind: 'DFF',
    label: 'D 触发器 (上升沿)',
    shortLabel: 'D-FF',
    category: 'block',
    width: 88,
    height: 58,
    inputs: [
      { id: 'd', label: 'D' },
      { id: 'clk', label: 'CLK' },
    ],
    outputs: [
      { id: 'q', label: 'Q' },
      { id: 'qn', label: 'Q̅' },
    ],
  },
};

export interface LogicNode {
  id: string;
  kind: LogicGateKind;
  label: string;
  x: number;
  y: number;
  /** Value for INPUT / CLOCK switches, or stored Q for DFF */
  state: LogicBit;
  /** Previous clock bit for edge-triggered sequential blocks (DFF) */
  prevClk?: LogicBit;
}

export interface LogicWire {
  id: string;
  fromNodeId: string;
  fromPort: string;
  toNodeId: string;
  toPort: string;
}

export interface LogicCircuit {
  id: string;
  name: string;
  description: string;
  nodes: LogicNode[];
  wires: LogicWire[];
  tickCount: number;
}

export interface LogicEvaluation {
  /** Key: `${nodeId}:${portId}` -> LogicBit */
  portValues: Record<string, LogicBit>;
  /** Key: wire.id -> LogicBit */
  wireValues: Record<string, LogicBit>;
  /** Updated sequential node states (DFF Q & prevClk) */
  nextStates: Record<string, { state: LogicBit; prevClk: LogicBit }>;
  converged: boolean;
  iterations: number;
}

export function portKey(nodeId: string, portId: string): string {
  return `${nodeId}:${portId}`;
}

export function getPortAnchor(
  node: LogicNode,
  side: 'in' | 'out',
  portId: string,
): { x: number; y: number } {
  const spec = LOGIC_GATE_SPECS[node.kind];
  const ports = side === 'in' ? spec.inputs : spec.outputs;
  const idx = Math.max(
    0,
    ports.findIndex((p) => p.id === portId),
  );
  const count = Math.max(1, ports.length);
  const yStep = spec.height / (count + 1);
  return {
    x: side === 'in' ? node.x : node.x + spec.width,
    y: node.y + yStep * (idx + 1),
  };
}

function evalCombinationalOutputs(
  node: LogicNode,
  inputs: Record<string, LogicBit>,
  storedQ: LogicBit,
): Record<string, LogicBit> {
  const a = inputs.a ?? 0;
  const b = inputs.b ?? 0;
  switch (node.kind) {
    case 'INPUT':
    case 'CLOCK':
      return { out: node.state };
    case 'OUTPUT':
      return {};
    case 'AND':
      return { out: a && b ? 1 : 0 };
    case 'OR':
      return { out: a || b ? 1 : 0 };
    case 'NOT':
      return { out: a ? 0 : 1 };
    case 'NAND':
      return { out: a && b ? 0 : 1 };
    case 'NOR':
      return { out: a || b ? 0 : 1 };
    case 'XOR':
      return { out: a !== b ? 1 : 0 };
    case 'XNOR':
      return { out: a === b ? 1 : 0 };
    case 'MUX2': {
      const sel = inputs.sel ?? 0;
      return { out: sel ? b : a };
    }
    case 'HALF_ADDER':
      return {
        sum: a !== b ? 1 : 0,
        cout: a && b ? 1 : 0,
      };
    case 'FULL_ADDER': {
      const cin = inputs.cin ?? 0;
      const total = a + b + cin;
      return {
        sum: (total & 1) as LogicBit,
        cout: total >= 2 ? 1 : 0,
      };
    }
    case 'DFF':
      return {
        q: storedQ,
        qn: storedQ ? 0 : 1,
      };
  }
}

/**
 * Deterministic multi-pass fixed-point logic simulator.
 * Propagates combinational signals to convergence and captures rising-edge DFF latches.
 */
export function evaluateCircuit(
  circuit: LogicCircuit,
  options?: { commitSequential?: boolean },
): LogicEvaluation {
  const portValues: Record<string, LogicBit> = {};
  const wireValues: Record<string, LogicBit> = {};
  const nextStates: Record<string, { state: LogicBit; prevClk: LogicBit }> = {};

  // Build fast inbound wire lookup: `${toNodeId}:${toPort}` -> wires[]
  const inbound = new Map<string, LogicWire[]>();
  for (const wire of circuit.wires) {
    const k = portKey(wire.toNodeId, wire.toPort);
    const list = inbound.get(k) ?? [];
    list.push(wire);
    inbound.set(k, list);
  }

  // Initialize node output ports & stored states
  for (const node of circuit.nodes) {
    const spec = LOGIC_GATE_SPECS[node.kind];
    for (const p of spec.inputs) {
      portValues[portKey(node.id, p.id)] = 0;
    }
    if (node.kind === 'INPUT' || node.kind === 'CLOCK') {
      portValues[portKey(node.id, 'out')] = node.state;
    } else if (node.kind === 'DFF') {
      portValues[portKey(node.id, 'q')] = node.state;
      portValues[portKey(node.id, 'qn')] = node.state ? 0 : 1;
      nextStates[node.id] = {
        state: node.state,
        prevClk: node.prevClk ?? 0,
      };
    } else {
      for (const p of spec.outputs) {
        portValues[portKey(node.id, p.id)] = 0;
      }
    }
  }

  const MAX_PASSES = 32;
  let converged = false;
  let iterations = 0;

  for (let pass = 1; pass <= MAX_PASSES; pass++) {
    iterations = pass;
    let changed = false;

    // 1. Propagate wires into input ports (wired-OR when multiple drivers exist)
    for (const node of circuit.nodes) {
      const spec = LOGIC_GATE_SPECS[node.kind];
      for (const inp of spec.inputs) {
        const key = portKey(node.id, inp.id);
        const drivers = inbound.get(key);
        let val: LogicBit = 0;
        if (drivers && drivers.length > 0) {
          for (const w of drivers) {
            const src = portValues[portKey(w.fromNodeId, w.fromPort)] ?? 0;
            wireValues[w.id] = src;
            if (src === 1) val = 1;
          }
        }
        if (portValues[key] !== val) {
          portValues[key] = val;
          changed = true;
        }
      }
    }

    // 2. Evaluate each node's outputs
    for (const node of circuit.nodes) {
      const spec = LOGIC_GATE_SPECS[node.kind];
      const inputVals: Record<string, LogicBit> = {};
      for (const inp of spec.inputs) {
        inputVals[inp.id] = portValues[portKey(node.id, inp.id)] ?? 0;
      }

      let storedQ = node.state;
      if (node.kind === 'DFF') {
        const clk = inputVals.clk ?? 0;
        const d = inputVals.d ?? 0;
        const prevClk = node.prevClk ?? 0;
        if (options?.commitSequential && prevClk === 0 && clk === 1) {
          storedQ = d;
        }
        nextStates[node.id] = {
          state: storedQ,
          prevClk: options?.commitSequential ? clk : prevClk,
        };
      }

      const outs = evalCombinationalOutputs(node, inputVals, storedQ);
      for (const [pId, val] of Object.entries(outs)) {
        const key = portKey(node.id, pId);
        if (portValues[key] !== val) {
          portValues[key] = val;
          changed = true;
        }
      }
    }

    if (!changed) {
      converged = true;
      break;
    }
  }

  // Final refresh of wireValues after convergence
  for (const w of circuit.wires) {
    wireValues[w.id] = portValues[portKey(w.fromNodeId, w.fromPort)] ?? 0;
  }

  return { portValues, wireValues, nextStates, converged, iterations };
}

/**
 * Commit a single clock/sequential update step using true non-blocking (<=) synchronous semantics:
 * 1. Sample pre-edge D inputs at all DFFs before toggling clocks.
 * 2. Toggle CLOCK sources and propagate clock nets without mutating DFF Q outputs yet.
 * 3. Atomically latch pre-edge D into every DFF seeing a rising edge (0 -> 1) on its clk pin.
 */
export function stepLogicCircuit(
  circuit: LogicCircuit,
  toggleClocks: boolean,
): LogicCircuit {
  // Phase 1: sample pre-edge D inputs on current circuit state
  const preEdge = evaluateCircuit(circuit);
  const sampledD = new Map<string, LogicBit>();
  for (const n of circuit.nodes) {
    if (n.kind === 'DFF') {
      sampledD.set(n.id, preEdge.portValues[portKey(n.id, 'd')] ?? 0);
    }
  }

  // Phase 2: toggle clocks (if requested) and evaluate clock nets with held Q values
  const toggledNodes = circuit.nodes.map((n) =>
    toggleClocks && n.kind === 'CLOCK'
      ? { ...n, state: (n.state ? 0 : 1) as LogicBit }
      : n,
  );
  const postClock = evaluateCircuit({ ...circuit, nodes: toggledNodes });

  // Phase 3: non-blocking atomic latch on rising edge (prevClk 0 -> newClk 1)
  const finalNodes = toggledNodes.map((n) => {
    if (n.kind !== 'DFF') return n;
    const prevClk = n.prevClk ?? 0;
    const newClk = postClock.portValues[portKey(n.id, 'clk')] ?? 0;
    const nextState =
      prevClk === 0 && newClk === 1 ? (sampledD.get(n.id) ?? 0) : n.state;
    return { ...n, state: nextState, prevClk: newClk };
  });

  return {
    ...circuit,
    nodes: finalNodes,
    tickCount: circuit.tickCount + (toggleClocks ? 1 : 0),
  };
}

export interface TruthTableResult {
  inputs: Array<{ id: string; label: string }>;
  outputs: Array<{ id: string; label: string }>;
  rows: Array<{
    inputBits: LogicBit[];
    outputBits: LogicBit[];
    isCurrent: boolean;
  }>;
  truncated: boolean;
}

/**
 * Generates an exact combinational truth table for up to 5 INPUT switches (32 rows).
 */
export function generateTruthTable(circuit: LogicCircuit): TruthTableResult {
  const inputNodes = circuit.nodes.filter((n) => n.kind === 'INPUT');
  const outputNodes = circuit.nodes.filter((n) => n.kind === 'OUTPUT');
  const MAX_INPUTS = 5;
  const truncated = inputNodes.length > MAX_INPUTS;
  const usedInputs = inputNodes.slice(0, MAX_INPUTS);

  if (usedInputs.length === 0 || outputNodes.length === 0) {
    return {
      inputs: usedInputs.map((n) => ({ id: n.id, label: n.label })),
      outputs: outputNodes.map((n) => ({ id: n.id, label: n.label })),
      rows: [],
      truncated,
    };
  }

  const totalRows = 1 << usedInputs.length;
  const rows: TruthTableResult['rows'] = [];

  for (let mask = 0; mask < totalRows; mask++) {
    const inputBits: LogicBit[] = usedInputs.map((_, idx) => {
      const shift = usedInputs.length - 1 - idx;
      return ((mask >> shift) & 1) as LogicBit;
    });

    const isCurrent = usedInputs.every((n, idx) => n.state === inputBits[idx]);
    const simNodes = circuit.nodes.map((n) => {
      const idx = usedInputs.findIndex((inp) => inp.id === n.id);
      return idx >= 0 ? { ...n, state: inputBits[idx] } : n;
    });
    const ev = evaluateCircuit({ ...circuit, nodes: simNodes });
    const outputBits: LogicBit[] = outputNodes.map(
      (out) => ev.portValues[portKey(out.id, 'in')] ?? 0,
    );
    rows.push({ inputBits, outputBits, isCurrent });
  }

  return {
    inputs: usedInputs.map((n) => ({ id: n.id, label: n.label })),
    outputs: outputNodes.map((n) => ({ id: n.id, label: n.label })),
    rows,
    truncated,
  };
}

// ── Built-in 408 Digital Logic Circuit Presets ──────────────────────────────

function w(
  fromNodeId: string,
  fromPort: string,
  toNodeId: string,
  toPort: string,
): LogicWire {
  return {
    id: `${fromNodeId}.${fromPort}->${toNodeId}.${toPort}`,
    fromNodeId,
    fromPort,
    toNodeId,
    toPort,
  };
}

export interface LogicPresetMeta {
  id: string;
  title: string;
  badge: string;
  create: () => LogicCircuit;
}

export function createHalfAdderCircuit(): LogicCircuit {
  return {
    id: 'half-adder',
    name: '半加器 (Half Adder)',
    description: 'S = A ⊕ B，C = A · B。演示最基础的 1 位无进位加法器。',
    tickCount: 0,
    nodes: [
      { id: 'inA', kind: 'INPUT', label: 'A', x: 40, y: 76, state: 1 },
      { id: 'inB', kind: 'INPUT', label: 'B', x: 40, y: 176, state: 1 },
      { id: 'xor1', kind: 'XOR', label: 'XOR', x: 204, y: 68, state: 0 },
      { id: 'and1', kind: 'AND', label: 'AND', x: 204, y: 172, state: 0 },
      { id: 'outS', kind: 'OUTPUT', label: 'Sum', x: 372, y: 73, state: 0 },
      { id: 'outC', kind: 'OUTPUT', label: 'Cout', x: 372, y: 177, state: 0 },
    ],
    wires: [
      w('inA', 'out', 'xor1', 'a'),
      w('inB', 'out', 'xor1', 'b'),
      w('inA', 'out', 'and1', 'a'),
      w('inB', 'out', 'and1', 'b'),
      w('xor1', 'out', 'outS', 'in'),
      w('and1', 'out', 'outC', 'in'),
    ],
  };
}

export function createFullAdderCircuit(): LogicCircuit {
  return {
    id: 'full-adder',
    name: '一位全加器 (Full Adder)',
    description:
      'S = A ⊕ B ⊕ Cin，Cout = A·B + (A ⊕ B)·Cin。408 计组 ALU 的核心基本单元。',
    tickCount: 0,
    nodes: [
      { id: 'inA', kind: 'INPUT', label: 'A', x: 32, y: 52, state: 1 },
      { id: 'inB', kind: 'INPUT', label: 'B', x: 32, y: 132, state: 1 },
      { id: 'inCin', kind: 'INPUT', label: 'Cin', x: 32, y: 222, state: 1 },
      { id: 'xor1', kind: 'XOR', label: 'XOR1', x: 172, y: 60, state: 0 },
      { id: 'and1', kind: 'AND', label: 'AND1', x: 172, y: 158, state: 0 },
      { id: 'xor2', kind: 'XOR', label: 'XOR2', x: 324, y: 72, state: 0 },
      { id: 'and2', kind: 'AND', label: 'AND2', x: 324, y: 186, state: 0 },
      { id: 'or1', kind: 'OR', label: 'OR', x: 468, y: 170, state: 0 },
      { id: 'outS', kind: 'OUTPUT', label: 'Sum', x: 598, y: 77, state: 0 },
      { id: 'outCo', kind: 'OUTPUT', label: 'Cout', x: 598, y: 175, state: 0 },
    ],
    wires: [
      w('inA', 'out', 'xor1', 'a'),
      w('inB', 'out', 'xor1', 'b'),
      w('inA', 'out', 'and1', 'a'),
      w('inB', 'out', 'and1', 'b'),
      w('xor1', 'out', 'xor2', 'a'),
      w('inCin', 'out', 'xor2', 'b'),
      w('xor1', 'out', 'and2', 'a'),
      w('inCin', 'out', 'and2', 'b'),
      w('and1', 'out', 'or1', 'a'),
      w('and2', 'out', 'or1', 'b'),
      w('xor2', 'out', 'outS', 'in'),
      w('or1', 'out', 'outCo', 'in'),
    ],
  };
}

export function create4BitAdderCircuit(): LogicCircuit {
  // Default inputs: A = 0111 (7), B = 0101 (5), Cin = 0 => Sum = 1100 (12), Cout = 0
  return {
    id: 'adder-4bit',
    name: '4 位行波进位加法器 (RCA)',
    description:
      '4 个全加器级联，默认 A=0111(7) + B=0101(5) = 1100(12)。试将 B3 置 1 观察进位逐级传播与 Cout 溢出。',
    tickCount: 0,
    nodes: [
      // Bit 0 (LSB)
      { id: 'a0', kind: 'INPUT', label: 'A0', x: 28, y: 24, state: 1 },
      { id: 'b0', kind: 'INPUT', label: 'B0', x: 28, y: 66, state: 1 },
      { id: 'cin', kind: 'INPUT', label: 'Cin', x: 28, y: 108, state: 0 },
      { id: 'fa0', kind: 'FULL_ADDER', label: 'FA0', x: 186, y: 42, state: 0 },
      { id: 's0', kind: 'OUTPUT', label: 'S0', x: 374, y: 40, state: 0 },
      // Bit 1
      { id: 'a1', kind: 'INPUT', label: 'A1', x: 28, y: 162, state: 1 },
      { id: 'b1', kind: 'INPUT', label: 'B1', x: 28, y: 204, state: 0 },
      { id: 'fa1', kind: 'FULL_ADDER', label: 'FA1', x: 224, y: 158, state: 0 },
      { id: 's1', kind: 'OUTPUT', label: 'S1', x: 416, y: 156, state: 0 },
      // Bit 2
      { id: 'a2', kind: 'INPUT', label: 'A2', x: 28, y: 274, state: 1 },
      { id: 'b2', kind: 'INPUT', label: 'B2', x: 28, y: 316, state: 1 },
      { id: 'fa2', kind: 'FULL_ADDER', label: 'FA2', x: 262, y: 270, state: 0 },
      { id: 's2', kind: 'OUTPUT', label: 'S2', x: 458, y: 268, state: 0 },
      // Bit 3 (MSB)
      { id: 'a3', kind: 'INPUT', label: 'A3', x: 28, y: 386, state: 0 },
      { id: 'b3', kind: 'INPUT', label: 'B3', x: 28, y: 428, state: 0 },
      { id: 'fa3', kind: 'FULL_ADDER', label: 'FA3', x: 300, y: 382, state: 0 },
      { id: 's3', kind: 'OUTPUT', label: 'S3', x: 500, y: 376, state: 0 },
      { id: 'cout', kind: 'OUTPUT', label: 'Cout', x: 500, y: 426, state: 0 },
    ],
    wires: [
      w('a0', 'out', 'fa0', 'a'),
      w('b0', 'out', 'fa0', 'b'),
      w('cin', 'out', 'fa0', 'cin'),
      w('fa0', 'sum', 's0', 'in'),
      w('fa0', 'cout', 'fa1', 'cin'),
      w('a1', 'out', 'fa1', 'a'),
      w('b1', 'out', 'fa1', 'b'),
      w('fa1', 'sum', 's1', 'in'),
      w('fa1', 'cout', 'fa2', 'cin'),
      w('a2', 'out', 'fa2', 'a'),
      w('b2', 'out', 'fa2', 'b'),
      w('fa2', 'sum', 's2', 'in'),
      w('fa2', 'cout', 'fa3', 'cin'),
      w('a3', 'out', 'fa3', 'a'),
      w('b3', 'out', 'fa3', 'b'),
      w('fa3', 'sum', 's3', 'in'),
      w('fa3', 'cout', 'cout', 'in'),
    ],
  };
}

export function createNandXorCircuit(): LogicCircuit {
  return {
    id: 'nand-xor',
    name: '4 个与非门构成异或 (万能门)',
    description: '仅用 NAND 门实现 XOR：验证与非门的功能完备性。',
    tickCount: 0,
    nodes: [
      { id: 'inA', kind: 'INPUT', label: 'A', x: 36, y: 78, state: 1 },
      { id: 'inB', kind: 'INPUT', label: 'B', x: 36, y: 204, state: 0 },
      { id: 'n1', kind: 'NAND', label: 'NAND1', x: 176, y: 136, state: 0 },
      { id: 'n2', kind: 'NAND', label: 'NAND2', x: 326, y: 72, state: 0 },
      { id: 'n3', kind: 'NAND', label: 'NAND3', x: 326, y: 198, state: 0 },
      { id: 'n4', kind: 'NAND', label: 'NAND4', x: 478, y: 136, state: 0 },
      { id: 'outY', kind: 'OUTPUT', label: 'A⊕B', x: 612, y: 141, state: 0 },
    ],
    wires: [
      w('inA', 'out', 'n1', 'a'),
      w('inB', 'out', 'n1', 'b'),
      w('inA', 'out', 'n2', 'a'),
      w('n1', 'out', 'n2', 'b'),
      w('n1', 'out', 'n3', 'a'),
      w('inB', 'out', 'n3', 'b'),
      w('n2', 'out', 'n4', 'a'),
      w('n3', 'out', 'n4', 'b'),
      w('n4', 'out', 'outY', 'in'),
    ],
  };
}

export function createDffShiftCircuit(): LogicCircuit {
  return {
    id: 'dff-shift',
    name: '2 位移位寄存器 (D 触发器)',
    description:
      '上升沿触发时序电路：修改 D 开关后点击「时钟脉冲 (CLK)」观察位数据逐拍右移至 Q0 → Q1。',
    tickCount: 0,
    nodes: [
      { id: 'inD', kind: 'INPUT', label: 'D_in', x: 36, y: 78, state: 1 },
      { id: 'clk', kind: 'CLOCK', label: 'CLK', x: 36, y: 196, state: 0 },
      {
        id: 'ff0',
        kind: 'DFF',
        label: 'DFF0',
        x: 196,
        y: 86,
        state: 0,
        prevClk: 0,
      },
      {
        id: 'ff1',
        kind: 'DFF',
        label: 'DFF1',
        x: 368,
        y: 86,
        state: 0,
        prevClk: 0,
      },
      { id: 'outQ0', kind: 'OUTPUT', label: 'Q0', x: 368, y: 22, state: 0 },
      { id: 'outQ1', kind: 'OUTPUT', label: 'Q1', x: 528, y: 82, state: 0 },
      { id: 'outQn', kind: 'OUTPUT', label: 'Q1̅', x: 528, y: 148, state: 0 },
    ],
    wires: [
      w('inD', 'out', 'ff0', 'd'),
      w('clk', 'out', 'ff0', 'clk'),
      w('ff0', 'q', 'ff1', 'd'),
      w('clk', 'out', 'ff1', 'clk'),
      w('ff0', 'q', 'outQ0', 'in'),
      w('ff1', 'q', 'outQ1', 'in'),
      w('ff1', 'qn', 'outQn', 'in'),
    ],
  };
}

export const LOGIC_PRESETS: ReadonlyArray<LogicPresetMeta> = [
  {
    id: 'full-adder',
    title: '一位全加器 (FA)',
    badge: '组合逻辑',
    create: createFullAdderCircuit,
  },
  {
    id: 'half-adder',
    title: '半加器 (HA)',
    badge: '入门',
    create: createHalfAdderCircuit,
  },
  {
    id: 'adder-4bit',
    title: '4 位行波进位加法器',
    badge: 'ALU 底座',
    create: create4BitAdderCircuit,
  },
  {
    id: 'nand-xor',
    title: '4-NAND 构成 XOR',
    badge: '万能门',
    create: createNandXorCircuit,
  },
  {
    id: 'dff-shift',
    title: '2 位移位寄存器 (D-FF)',
    badge: '时序电路',
    create: createDffShiftCircuit,
  },
];
