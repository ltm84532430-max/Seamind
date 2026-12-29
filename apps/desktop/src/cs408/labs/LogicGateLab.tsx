import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as PE,
} from 'react';
import {
  createFullAdderCircuit,
  evaluateCircuit,
  generateTruthTable,
  getPortAnchor,
  LOGIC_GATE_SPECS,
  LOGIC_PRESETS,
  portKey,
  stepLogicCircuit,
  type LogicBit,
  type LogicCircuit,
  type LogicGateKind,
  type LogicNode,
} from '../engines/logic-sim';
import { logicCircuitToHdl } from '../engines/hdl-sim';
import { HdlSimulatorWorkbench } from './HdlSimulatorWorkbench';
import { RustEdaWorkbench } from './RustEdaWorkbench';
import {
  GateMiniIcon,
  LabDivider,
  LabPaneHeader,
  LabPresetSelect,
  LabToolGroup,
} from '../components/LabChrome';

const PALETTE_SECTIONS: ReadonlyArray<{
  id: string;
  label: string;
  items: ReadonlyArray<{ kind: LogicGateKind; name: string; code: string }>;
}> = [
  {
    id: 'io',
    label: '信号源与探针',
    items: [
      { kind: 'INPUT', name: '输入开关', code: 'IN' },
      { kind: 'CLOCK', name: '时钟脉冲', code: 'CLK' },
      { kind: 'OUTPUT', name: 'LED 探针', code: 'LED' },
    ],
  },
  {
    id: 'gates',
    label: '组合逻辑门',
    items: [
      { kind: 'AND', name: '与门', code: 'AND' },
      { kind: 'OR', name: '或门', code: 'OR' },
      { kind: 'NOT', name: '非门', code: 'NOT' },
      { kind: 'NAND', name: '与非门', code: 'NAND' },
      { kind: 'NOR', name: '或非门', code: 'NOR' },
      { kind: 'XOR', name: '异或门', code: 'XOR' },
      { kind: 'XNOR', name: '同或门', code: 'XNOR' },
      { kind: 'MUX2', name: '二选一选择', code: 'MUX2' },
    ],
  },
  {
    id: 'ic',
    label: '算术与时序芯片',
    items: [
      { kind: 'HALF_ADDER', name: '半加器', code: 'HA' },
      { kind: 'FULL_ADDER', name: '全加器', code: 'FA' },
      { kind: 'DFF', name: 'D 触发器', code: 'D-FF' },
    ],
  },
];

const GATE_BOOLEAN_FORMULA: Record<LogicGateKind, string> = {
  INPUT: 'SW ∈ {0, 1} · 手动电平激励',
  CLOCK: 'CLK(t) · 边沿同步时钟源',
  OUTPUT: 'LED = D · 输出电平探针',
  AND: 'Y = A · B',
  OR: 'Y = A + B',
  NOT: 'Y = A̅',
  NAND: 'Y = (A · B)̅ · 完备门',
  NOR: 'Y = (A + B)̅ · 完备门',
  XOR: 'Y = A ⊕ B = A̅B + AB̅',
  XNOR: 'Y = (A ⊕ B)̅ = AB + A̅B̅',
  MUX2: 'Y = S̅·D0 + S·D1',
  HALF_ADDER: 'S = A ⊕ B,  C = A · B',
  FULL_ADDER: 'S = A ⊕ B ⊕ Cin,  Cout = AB + Cin(A ⊕ B)',
  DFF: 'Q(t+1) = D  (↑CLK 上升沿锁存)',
};

const SEVEN_SEG_MAP: Record<
  string,
  [number, number, number, number, number, number, number]
> = {
  '0': [1, 1, 1, 1, 1, 1, 0],
  '1': [0, 1, 1, 0, 0, 0, 0],
  '2': [1, 1, 0, 1, 1, 0, 1],
  '3': [1, 1, 1, 1, 0, 0, 1],
  '4': [0, 1, 1, 0, 0, 1, 1],
  '5': [1, 0, 1, 1, 0, 1, 1],
  '6': [1, 0, 1, 1, 1, 1, 1],
  '7': [1, 1, 1, 0, 0, 0, 0],
  '8': [1, 1, 1, 1, 1, 1, 1],
  '9': [1, 1, 1, 1, 0, 1, 1],
  A: [1, 1, 1, 0, 1, 1, 1],
  B: [0, 0, 1, 1, 1, 1, 1],
  C: [1, 0, 0, 1, 1, 1, 0],
  D: [0, 1, 1, 1, 1, 0, 1],
  E: [1, 0, 0, 1, 1, 1, 1],
  F: [1, 0, 0, 0, 1, 1, 1],
  '-': [0, 0, 0, 0, 0, 0, 1],
};

function SevenSegDigit({ char }: { char: string }) {
  const seg = SEVEN_SEG_MAP[char.toUpperCase()] ?? SEVEN_SEG_MAP['-'];
  return (
    <svg viewBox="0 0 32 54" className="cs-7seg-digit" aria-hidden="true">
      <polygon
        points="6,3 26,3 23,7 9,7"
        className={`cs-7seg-bar${seg[0] ? ' is-on' : ''}`}
      />
      <polygon
        points="27,5 29,7 27,25 24,23 25,8"
        className={`cs-7seg-bar${seg[1] ? ' is-on' : ''}`}
      />
      <polygon
        points="26,29 28,31 26,48 23,45 24,31"
        className={`cs-7seg-bar${seg[2] ? ' is-on' : ''}`}
      />
      <polygon
        points="8,47 22,47 25,51 5,51"
        className={`cs-7seg-bar${seg[3] ? ' is-on' : ''}`}
      />
      <polygon
        points="5,29 8,31 7,45 4,48 3,31"
        className={`cs-7seg-bar${seg[4] ? ' is-on' : ''}`}
      />
      <polygon
        points="6,5 9,8 8,23 5,25 4,7"
        className={`cs-7seg-bar${seg[5] ? ' is-on' : ''}`}
      />
      <polygon
        points="7,27 10,25 23,25 25,27 23,29 10,29"
        className={`cs-7seg-bar${seg[6] ? ' is-on' : ''}`}
      />
    </svg>
  );
}

interface WaveformSample {
  tick: number;
  signals: Record<string, LogicBit>;
}

function wireBezier(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(28, Math.abs(x2 - x1) * 0.48);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function wireManhattan(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  laneShift = 0,
): { path: string; midX: number; midY: number } {
  if (Math.abs(y1 - y2) < 2 && x2 >= x1) {
    return { path: `M ${x1} ${y1} H ${x2}`, midX: (x1 + x2) / 2, midY: y1 };
  }
  const stub = 16;
  if (x2 >= x1 + stub * 2) {
    const midX = Math.round((x1 + x2) / 2 + laneShift);
    return {
      path: `M ${x1} ${y1} H ${midX} V ${y2} H ${x2}`,
      midX,
      midY: (y1 + y2) / 2,
    };
  }
  const outX = x1 + stub + Math.abs(laneShift);
  const inX = x2 - stub;
  const detourY = y1 <= y2 ? Math.min(y1, y2) - 34 : Math.max(y1, y2) + 34;
  return {
    path: `M ${x1} ${y1} H ${outX} V ${detourY} H ${inX} V ${y2} H ${x2}`,
    midX: (outX + inX) / 2,
    midY: detourY,
  };
}

function getDesignatorMap(
  nodes: ReadonlyArray<LogicNode>,
): Record<string, string> {
  const counters = { sw: 0, clk: 0, led: 0, ic: 0, gate: 0 };
  const map: Record<string, string> = {};
  for (const n of nodes) {
    if (n.kind === 'INPUT') map[n.id] = `SW${counters.sw++}`;
    else if (n.kind === 'CLOCK') map[n.id] = `CLK${counters.clk++}`;
    else if (n.kind === 'OUTPUT') map[n.id] = `D${counters.led++}`;
    else if (LOGIC_GATE_SPECS[n.kind].category === 'block')
      map[n.id] = `IC${++counters.ic}`;
    else map[n.id] = `U${++counters.gate}`;
  }
  return map;
}

function GateBodySvg({
  node,
  activeVal,
  designator,
}: {
  node: LogicNode;
  activeVal: LogicBit;
  designator: string;
}) {
  const spec = LOGIC_GATE_SPECS[node.kind];
  const { width: w, height: h } = spec;

  const refTag = (
    <text x={3} y={-5} className="cs-gate-ref">
      {designator}
    </text>
  );

  if (node.kind === 'INPUT' || node.kind === 'CLOCK') {
    const isHigh = node.state === 1;
    return (
      <g>
        {refTag}
        <rect
          x={0}
          y={0}
          width={w}
          height={h}
          rx={5}
          className={`cs-gate-body is-io${isHigh ? ' is-high' : ''}`}
        />
        <rect
          x={w - 26}
          y={7}
          width={20}
          height={22}
          rx={3}
          className={`cs-bit-pill${isHigh ? ' is-high' : ''}`}
        />
        <rect
          x={w - 24}
          y={isHigh ? 9 : 19}
          width={16}
          height={8}
          rx={2}
          className={`cs-dip-thumb${isHigh ? ' is-high' : ''}`}
        />
        <text x={8} y={15} className="cs-gate-title">
          {node.label}
        </text>
        <text x={8} y={29} className={`cs-bit-text${isHigh ? ' is-high' : ''}`}>
          {node.kind === 'CLOCK'
            ? isHigh
              ? '↑1'
              : '↓0'
            : isHigh
              ? 'HI·1'
              : 'LO·0'}
        </text>
      </g>
    );
  }

  if (node.kind === 'OUTPUT') {
    const isHigh = activeVal === 1;
    return (
      <g>
        {refTag}
        <rect
          x={0}
          y={0}
          width={w}
          height={h}
          rx={5}
          className={`cs-gate-body is-io${isHigh ? ' is-high' : ''}`}
        />
        {isHigh && <circle cx={17} cy={h / 2} r={10} className="cs-led-halo" />}
        <circle
          cx={17}
          cy={h / 2}
          r={6}
          className={`cs-led-bulb${isHigh ? ' is-high' : ''}`}
        />
        <text x={30} y={15} className="cs-gate-title">
          {node.label}
        </text>
        <text x={30} y={28} className="cs-gate-sub">
          {isHigh ? 'HIGH 1' : 'LOW 0'}
        </text>
      </g>
    );
  }

  if (node.kind === 'AND' || node.kind === 'NAND') {
    const bubble = node.kind === 'NAND';
    const rw = bubble ? w - 10 : w - 2;
    return (
      <g>
        {refTag}
        <line x1={0} y1={h / 3} x2={7} y2={h / 3} className="cs-pin-stub" />
        <line
          x1={0}
          y1={(h * 2) / 3}
          x2={7}
          y2={(h * 2) / 3}
          className="cs-pin-stub"
        />
        <line x1={w - 4} y1={h / 2} x2={w} y2={h / 2} className="cs-pin-stub" />
        <path
          d={`M 7 3 H ${rw * 0.56} A ${rw * 0.44} ${h / 2 - 3} 0 0 1 ${rw * 0.56} ${h - 3} H 7 Z`}
          className="cs-gate-body"
        />
        {bubble && (
          <circle cx={w - 6} cy={h / 2} r={4} className="cs-gate-bubble" />
        )}
        <text
          x={rw * 0.46}
          y={h / 2 + 4}
          textAnchor="middle"
          className="cs-gate-code"
        >
          {spec.shortLabel}
        </text>
      </g>
    );
  }

  if (
    node.kind === 'OR' ||
    node.kind === 'NOR' ||
    node.kind === 'XOR' ||
    node.kind === 'XNOR'
  ) {
    const bubble = node.kind === 'NOR' || node.kind === 'XNOR';
    const extraArc = node.kind === 'XOR' || node.kind === 'XNOR';
    const endX = bubble ? w - 10 : w - 3;
    const startX = extraArc ? 13 : 7;
    return (
      <g>
        {refTag}
        <line
          x1={0}
          y1={h / 3}
          x2={startX + 2}
          y2={h / 3}
          className="cs-pin-stub"
        />
        <line
          x1={0}
          y1={(h * 2) / 3}
          x2={startX + 2}
          y2={(h * 2) / 3}
          className="cs-pin-stub"
        />
        <line x1={w - 4} y1={h / 2} x2={w} y2={h / 2} className="cs-pin-stub" />
        {extraArc && (
          <path
            d={`M 6 4 Q 15 ${h / 2} 6 ${h - 4}`}
            fill="none"
            className="cs-gate-arc"
          />
        )}
        <path
          d={`M ${startX} 3 Q ${startX + 10} ${h / 2} ${startX} ${h - 3} Q ${endX * 0.65} ${h - 2} ${endX} ${h / 2} Q ${endX * 0.65} 2 ${startX} 3 Z`}
          className="cs-gate-body"
        />
        {bubble && (
          <circle cx={w - 6} cy={h / 2} r={4} className="cs-gate-bubble" />
        )}
        <text
          x={(startX + endX) / 2 - 1}
          y={h / 2 + 4}
          textAnchor="middle"
          className="cs-gate-code"
        >
          {spec.shortLabel}
        </text>
      </g>
    );
  }

  if (node.kind === 'NOT') {
    return (
      <g>
        {refTag}
        <line x1={0} y1={h / 2} x2={7} y2={h / 2} className="cs-pin-stub" />
        <line x1={w - 4} y1={h / 2} x2={w} y2={h / 2} className="cs-pin-stub" />
        <polygon
          points={`7,4 ${w - 11},${h / 2} 7,${h - 4}`}
          className="cs-gate-body"
        />
        <circle cx={w - 6} cy={h / 2} r={4} className="cs-gate-bubble" />
        <text
          x={24}
          y={h / 2 + 3.5}
          textAnchor="middle"
          className="cs-gate-code"
        >
          1
        </text>
      </g>
    );
  }

  return (
    <g>
      {refTag}
      <rect x={0} y={0} width={w} height={h} rx={5} className="cs-gate-block" />
      <path
        d={`M ${w / 2 - 7} 0 A 7 7 0 0 0 ${w / 2 + 7} 0`}
        className="cs-ic-notch"
      />
      <rect
        x={2}
        y={2}
        width={w - 4}
        height={16}
        rx={3}
        className="cs-ic-header-band"
      />
      <text x={w / 2} y={13} textAnchor="middle" className="cs-gate-title">
        {node.label}
      </text>
      <text x={w / 2} y={h - 8} textAnchor="middle" className="cs-gate-sub">
        {spec.shortLabel}
        {node.kind === 'DFF' ? ` · Q=${node.state}` : ''}
      </text>
    </g>
  );
}

function snapshotSignals(
  circuit: LogicCircuit,
  portValues: Record<string, LogicBit>,
): Record<string, LogicBit> {
  const sig: Record<string, LogicBit> = {};
  for (const n of circuit.nodes) {
    if (n.kind === 'CLOCK' || n.kind === 'INPUT') sig[n.id] = n.state;
    else if (n.kind === 'OUTPUT')
      sig[n.id] = portValues[portKey(n.id, 'in')] ?? 0;
  }
  return sig;
}

export function LogicGateLab() {
  const [labMode, setLabMode] = useState<'eda' | 'pcb' | 'hdl'>('eda');
  const [exportedHdl, setExportedHdl] = useState<{
    source: string;
    version: number;
  } | null>(null);
  const [circuit, setCircuit] = useState<LogicCircuit>(() =>
    createFullAdderCircuit(),
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [autoClock, setAutoClock] = useState(false);
  const [routingMode, setRoutingMode] = useState<'manhattan' | 'bezier'>(
    'manhattan',
  );
  const [showWireBits, setShowWireBits] = useState(false);
  const [zoom, setZoom] = useState<number>(1);
  const [showAnalyzer, setShowAnalyzer] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(true);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    io: true,
    gates: true,
    ic: true,
    presets: true,
  });
  const [waveform, setWaveform] = useState<WaveformSample[]>(() => {
    const init = createFullAdderCircuit();
    const ev = evaluateCircuit(init);
    return [{ tick: 0, signals: snapshotSignals(init, ev.portValues) }];
  });

  const [wiringFrom, setWiringFrom] = useState<{
    nodeId: string;
    portId: string;
    x: number;
    y: number;
    curX: number;
    curY: number;
  } | null>(null);
  const [dragState, setDragState] = useState<{
    nodeId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const evaluation = useMemo(() => evaluateCircuit(circuit), [circuit]);
  const truthTable = useMemo(() => generateTruthTable(circuit), [circuit]);
  const designators = useMemo(
    () => getDesignatorMap(circuit.nodes),
    [circuit.nodes],
  );

  const hasClock = useMemo(
    () => circuit.nodes.some((n) => n.kind === 'CLOCK' || n.kind === 'DFF'),
    [circuit.nodes],
  );

  function recordWaveformSample(nextCircuit: LogicCircuit) {
    const ev = evaluateCircuit(nextCircuit);
    const sigs = snapshotSignals(nextCircuit, ev.portValues);
    setWaveform((prev) => {
      const nextTick = prev.length > 0 ? prev[prev.length - 1].tick + 1 : 0;
      return [...prev.slice(-23), { tick: nextTick, signals: sigs }];
    });
  }

  function applyCircuitUpdate(
    updater: (prev: LogicCircuit) => LogicCircuit,
    captureWave = false,
  ) {
    setCircuit((prev) => {
      const next = updater(prev);
      if (captureWave) recordWaveformSample(next);
      return next;
    });
  }

  useEffect(() => {
    if (!autoClock || !hasClock) return;
    const id = window.setInterval(() => {
      applyCircuitUpdate((prev) => stepLogicCircuit(prev, true), true);
    }, 620);
    return () => window.clearInterval(id);
  }, [autoClock, hasClock]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!selectedNodeId || labMode !== 'pcb') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        setCircuit((prev) => ({
          ...prev,
          nodes: prev.nodes.filter((n) => n.id !== selectedNodeId),
          wires: prev.wires.filter(
            (w) =>
              w.fromNodeId !== selectedNodeId && w.toNodeId !== selectedNodeId,
          ),
        }));
        setSelectedNodeId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedNodeId, labMode]);

  const PCB_TOP_OFFSET = 42;

  function clientToSvg(clientX: number, clientY: number) {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return {
      x: (clientX - rect.left) / zoom,
      y: (clientY - rect.top - PCB_TOP_OFFSET) / zoom,
    };
  }

  const pcbCanvasBounds = useMemo(() => {
    let maxX = 760;
    let maxY = 400;
    for (const n of circuit.nodes) {
      const spec = LOGIC_GATE_SPECS[n.kind];
      maxX = Math.max(maxX, n.x + spec.width);
      maxY = Math.max(maxY, n.y + spec.height);
    }
    return {
      width: Math.ceil((maxX + 160) * zoom),
      height: Math.ceil((maxY + 120) * zoom + PCB_TOP_OFFSET),
    };
  }, [circuit.nodes, zoom]);

  function addGate(kind: LogicGateKind, dropPos?: { x: number; y: number }) {
    const spec = LOGIC_GATE_SPECS[kind];
    const count = circuit.nodes.filter((n) => n.kind === kind).length;
    const id = `${kind.toLowerCase()}_${Date.now().toString(36).slice(-4)}`;
    const x = dropPos
      ? Math.max(10, Math.round((dropPos.x - spec.width / 2) / 10) * 10)
      : 140 + ((circuit.nodes.length * 40) % 340);
    const y = dropPos
      ? Math.max(16, Math.round((dropPos.y - spec.height / 2) / 10) * 10)
      : 70 + ((circuit.nodes.length * 30) % 240);
    const newNode: LogicNode = {
      id,
      kind,
      label:
        kind === 'INPUT'
          ? `IN${count}`
          : kind === 'OUTPUT'
            ? `OUT${count}`
            : `${spec.shortLabel}${count + 1}`,
      x,
      y,
      state: 0,
      prevClk: 0,
    };
    applyCircuitUpdate(
      (prev) => ({ ...prev, nodes: [...prev.nodes, newNode] }),
      false,
    );
    setSelectedNodeId(id);
  }

  function toggleSwitch(nodeId: string) {
    applyCircuitUpdate((prev) => {
      const nextNodes = prev.nodes.map((n) =>
        n.id === nodeId ? { ...n, state: (n.state ? 0 : 1) as LogicBit } : n,
      );
      return stepLogicCircuit({ ...prev, nodes: nextNodes }, false);
    }, true);
  }

  function handleCanvasPointerMove(e: PE<SVGSVGElement>) {
    const pt = clientToSvg(e.clientX, e.clientY);
    if (dragState) {
      const dx = pt.x - dragState.startX;
      const dy = pt.y - dragState.startY;
      const moved = dragState.moved || Math.hypot(dx, dy) > 4;
      const nx = Math.max(10, Math.round((dragState.origX + dx) / 10) * 10);
      const ny = Math.max(16, Math.round((dragState.origY + dy) / 10) * 10);
      setDragState({ ...dragState, moved });
      if (moved) {
        setCircuit((prev) => ({
          ...prev,
          nodes: prev.nodes.map((n) =>
            n.id === dragState.nodeId ? { ...n, x: nx, y: ny } : n,
          ),
        }));
      }
      return;
    }
    if (wiringFrom) {
      setWiringFrom((prev) =>
        prev ? { ...prev, curX: pt.x, curY: pt.y } : null,
      );
    }
  }

  function handleCanvasPointerUp() {
    if (dragState) {
      if (!dragState.moved) {
        const node = circuit.nodes.find((n) => n.id === dragState.nodeId);
        if (node && (node.kind === 'INPUT' || node.kind === 'CLOCK')) {
          toggleSwitch(node.id);
        }
      }
      setDragState(null);
    }
    if (wiringFrom) setWiringFrom(null);
  }

  function completeWire(toNodeId: string, toPort: string) {
    if (!wiringFrom || wiringFrom.nodeId === toNodeId) {
      setWiringFrom(null);
      return;
    }
    const wireId = `${wiringFrom.nodeId}.${wiringFrom.portId}->${toNodeId}.${toPort}`;
    applyCircuitUpdate((prev) => {
      const filtered = prev.wires.filter(
        (w) => !(w.toNodeId === toNodeId && w.toPort === toPort),
      );
      return {
        ...prev,
        wires: [
          ...filtered,
          {
            id: wireId,
            fromNodeId: wiringFrom.nodeId,
            fromPort: wiringFrom.portId,
            toNodeId,
            toPort,
          },
        ],
      };
    }, true);
    setWiringFrom(null);
  }

  const selectedNode = circuit.nodes.find((n) => n.id === selectedNodeId);

  const driverFanout = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const w of circuit.wires) {
      const k = `${w.fromNodeId}:${w.fromPort}`;
      counts[k] = (counts[k] ?? 0) + 1;
    }
    return counts;
  }, [circuit.wires]);

  const outputNodes = circuit.nodes.filter((n) => n.kind === 'OUTPUT');
  const outBits = outputNodes.map(
    (n) => evaluation.portValues[portKey(n.id, 'in')] ?? 0,
  );
  const outBinary = outBits.join('');
  const outDecimal = useMemo(() => {
    if (circuit.id === 'adder-4bit') {
      const outBit = (id: string) =>
        evaluation.portValues[portKey(id, 'in')] ?? 0;
      return (
        outBit('s0') +
        outBit('s1') * 2 +
        outBit('s2') * 4 +
        outBit('s3') * 8 +
        outBit('cout') * 16
      );
    }
    if (outBits.length === 0) return null;
    return outBits.reduce<number>((acc, b) => (acc << 1) | b, 0);
  }, [circuit.id, evaluation.portValues, outBits]);

  const hexDisplay =
    outDecimal === null
      ? '--'
      : outDecimal.toString(16).toUpperCase().padStart(2, '0');

  const analyzerChannels = useMemo(() => {
    const order = (k: LogicGateKind) =>
      k === 'CLOCK' ? 0 : k === 'INPUT' ? 1 : 2;
    return circuit.nodes
      .filter(
        (n) => n.kind === 'CLOCK' || n.kind === 'INPUT' || n.kind === 'OUTPUT',
      )
      .sort((a, b) => order(a.kind) - order(b.kind));
  }, [circuit.nodes]);

  const presetOptions = useMemo(() => {
    const base = LOGIC_PRESETS.map((p) => ({ id: p.id, label: p.title }));
    if (!LOGIC_PRESETS.some((p) => p.id === circuit.id)) {
      return [{ id: circuit.id, label: circuit.name }, ...base];
    }
    return base;
  }, [circuit.id, circuit.name]);

  if (labMode === 'eda') {
    return <RustEdaWorkbench onSwitchMode={(m) => setLabMode(m)} />;
  }

  if (labMode === 'hdl') {
    return (
      <HdlSimulatorWorkbench
        externalHdl={exportedHdl}
        onSwitchToEda={() => setLabMode('eda')}
        onSwitchToPcb={() => setLabMode('pcb')}
        onSynthesizeToSchematic={(nextCircuit) => {
          const ev = evaluateCircuit(nextCircuit);
          setAutoClock(false);
          setSelectedNodeId(null);
          setCircuit(nextCircuit);
          setWaveform([
            { tick: 0, signals: snapshotSignals(nextCircuit, ev.portValues) },
          ]);
          setLabMode('pcb');
        }}
      />
    );
  }

  // Timeline grid slots for calibrated oscilloscope display (at least 16 ticks wide)
  const waveCols = Math.max(16, waveform.length);
  const stepW = 28;
  const waveSvgW = waveCols * stepW;

  return (
    <div className="cs-mode-shell">
      {/* Single Unified 36px Command Bar */}
      <div className="cs-cmdbar">
        <div className="cs-cmdbar-left">
          <div className="cs-segmented">
            <button type="button" onClick={() => setLabMode('eda')}>
              Rust EDA 工程台
            </button>
            <button type="button" className="is-on">
              经典 PCB
            </button>
            <button type="button" onClick={() => setLabMode('hdl')}>
              HDL 验真台
            </button>
          </div>
          <LabDivider />
          <LabPresetSelect
            label="电路"
            value={circuit.id}
            options={presetOptions}
            onChange={(id) => {
              const found = LOGIC_PRESETS.find((p) => p.id === id);
              if (!found) return;
              const next = found.create();
              const ev = evaluateCircuit(next);
              setAutoClock(false);
              setSelectedNodeId(null);
              setCircuit(next);
              setWaveform([
                { tick: 0, signals: snapshotSignals(next, ev.portValues) },
              ]);
            }}
          />
          {hasClock && (
            <>
              <LabDivider />
              <LabToolGroup>
                <button
                  type="button"
                  onClick={() =>
                    applyCircuitUpdate(
                      (prev) => stepLogicCircuit(prev, true),
                      true,
                    )
                  }
                >
                  CLK ↑ ({circuit.tickCount})
                </button>
                <button
                  type="button"
                  className={autoClock ? 'is-on' : ''}
                  onClick={() => setAutoClock((v) => !v)}
                >
                  {autoClock ? '暂停' : '自动'}
                </button>
              </LabToolGroup>
            </>
          )}
        </div>

        <div className="cs-cmdbar-right">
          <LabToolGroup title="走线样式">
            <button
              type="button"
              className={routingMode === 'manhattan' ? 'is-on' : ''}
              onClick={() => setRoutingMode('manhattan')}
            >
              PCB 直角
            </button>
            <button
              type="button"
              className={routingMode === 'bezier' ? 'is-on' : ''}
              onClick={() => setRoutingMode('bezier')}
            >
              曲线
            </button>
          </LabToolGroup>

          <LabToolGroup title="画布辅助视图">
            <button
              type="button"
              className={showWireBits ? 'is-on' : ''}
              onClick={() => setShowWireBits((v) => !v)}
            >
              电平标
            </button>
            <button
              type="button"
              className={showAnalyzer ? 'is-on' : ''}
              onClick={() => setShowAnalyzer((v) => !v)}
            >
              示波器
            </button>
          </LabToolGroup>

          <LabToolGroup title="缩放画布">
            <button
              type="button"
              disabled={zoom <= 0.75}
              onClick={() =>
                setZoom((z) =>
                  Math.max(0.75, Math.round((z - 0.15) * 100) / 100),
                )
              }
            >
              −
            </button>
            <button type="button" onClick={() => setZoom(1)}>
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              disabled={zoom >= 1.3}
              onClick={() =>
                setZoom((z) =>
                  Math.min(1.3, Math.round((z + 0.15) * 100) / 100),
                )
              }
            >
              +
            </button>
          </LabToolGroup>

          <button
            type="button"
            className="cs-ghost-btn"
            onClick={() => {
              setAutoClock(false);
              setSelectedNodeId(null);
              setCircuit({
                id: 'custom',
                name: '自定义数字电路',
                description: '从左侧元件库点选逻辑门并拖线连接搭建电路。',
                nodes: [],
                wires: [],
                tickCount: 0,
              });
              setWaveform([]);
            }}
          >
            清空
          </button>

          <LabDivider />

          <button
            type="button"
            className="cs-primary-btn"
            onClick={() => {
              setExportedHdl((prev) => ({
                source: logicCircuitToHdl(circuit),
                version: (prev?.version ?? 0) + 1,
              }));
              setLabMode('hdl');
            }}
          >
            导出 HDL →
          </button>
        </div>
      </div>

      {/* Docked 3-Column Hardware EDA Stage */}
      <div
        className={`cs-lab-layout is-structured-logic${paletteOpen ? '' : ' is-palette-collapsed'}`}
      >
        {/* Left Collapsible Tree Sidebar (Matches Seamind Explorer / Studio Library Style) */}
        {paletteOpen ? (
          <aside className="cs-side-palette is-docked is-tree-sidebar">
            <LabPaneHeader
              title="器件库"
              meta="IEEE"
              actions={
                <button
                  type="button"
                  className="cs-sidebar-icon-btn"
                  title="收起器件侧栏"
                  onClick={() => setPaletteOpen(false)}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M10 3.5L5.5 8L10 12.5" />
                  </svg>
                </button>
              }
            />

            <div className="cs-tree-search-wrap">
              <svg
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="7" cy="7" r="4.6" />
                <path d="M10.8 10.8L14 14" />
              </svg>
              <input
                type="text"
                className="cs-tree-search"
                placeholder="筛选器件 / 门电路…"
                aria-label="筛选逻辑器件"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
              />
              {paletteQuery && (
                <button
                  type="button"
                  className="cs-tree-clear"
                  onClick={() => setPaletteQuery('')}
                  title="清空搜索"
                >
                  ×
                </button>
              )}
            </div>

            <div className="cs-tree-scroll">
              {PALETTE_SECTIONS.map((sec) => {
                const q = paletteQuery.trim().toLowerCase();
                const items = q
                  ? sec.items.filter(
                      (it) =>
                        it.name.toLowerCase().includes(q) ||
                        it.code.toLowerCase().includes(q) ||
                        GATE_BOOLEAN_FORMULA[it.kind].toLowerCase().includes(q),
                    )
                  : sec.items;
                if (q && items.length === 0) return null;
                const isOpen = q ? true : (openSections[sec.id] ?? true);
                return (
                  <div key={sec.id} className="cs-tree-group">
                    <button
                      type="button"
                      className="cs-tree-folder"
                      onClick={() =>
                        setOpenSections((prev) => ({
                          ...prev,
                          [sec.id]: !isOpen,
                        }))
                      }
                    >
                      <span className="cs-tree-chevron">
                        {isOpen ? '▾' : '▸'}
                      </span>
                      <span className="cs-tree-folder-lbl">{sec.label}</span>
                      <span className="cs-tree-count cs-mono">
                        {items.length}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="cs-tree-children">
                        {items.map((item) => (
                          <div
                            key={item.kind}
                            className="cs-tree-item"
                            draggable
                            title={`${item.name} (${item.code}) — ${GATE_BOOLEAN_FORMULA[item.kind]} · 点击添加或拖拽至画布`}
                            onDragStart={(e) => {
                              e.dataTransfer.setData(
                                'application/x-cs408-gate',
                                item.kind,
                              );
                              e.dataTransfer.effectAllowed = 'copy';
                            }}
                            onClick={() => addGate(item.kind)}
                          >
                            <span className="cs-tree-grip" aria-hidden="true">
                              ⋮⋮
                            </span>
                            <GateMiniIcon kind={item.kind} />
                            <span className="cs-tree-item-name">
                              {item.name}
                            </span>
                            <span className="cs-tree-item-code cs-mono">
                              {item.code}
                            </span>
                            <button
                              type="button"
                              className="cs-tree-add-btn"
                              title={`放置 ${item.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                addGate(item.kind);
                              }}
                            >
                              +
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Collapsible Preset Circuits Folder inside Sidebar Tree */}
              {(() => {
                const q = paletteQuery.trim().toLowerCase();
                const presets = q
                  ? LOGIC_PRESETS.filter((p) =>
                      p.title.toLowerCase().includes(q),
                    )
                  : LOGIC_PRESETS;
                if (q && presets.length === 0) return null;
                const isOpen = q ? true : (openSections.presets ?? true);
                return (
                  <div className="cs-tree-group">
                    <button
                      type="button"
                      className="cs-tree-folder"
                      onClick={() =>
                        setOpenSections((prev) => ({
                          ...prev,
                          presets: !isOpen,
                        }))
                      }
                    >
                      <span className="cs-tree-chevron">
                        {isOpen ? '▾' : '▸'}
                      </span>
                      <span className="cs-tree-folder-lbl">预设电路案例</span>
                      <span className="cs-tree-count cs-mono">
                        {presets.length}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="cs-tree-children">
                        {presets.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            className={`cs-tree-preset-row${circuit.id === p.id ? ' is-active' : ''}`}
                            title={p.title}
                            onClick={() => {
                              const next = p.create();
                              const ev = evaluateCircuit(next);
                              setAutoClock(false);
                              setSelectedNodeId(null);
                              setCircuit(next);
                              setWaveform([
                                {
                                  tick: 0,
                                  signals: snapshotSignals(next, ev.portValues),
                                },
                              ]);
                            }}
                          >
                            <span className="cs-tree-dot" aria-hidden="true" />
                            <span className="cs-tree-item-name">{p.title}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="cs-palette-footer">
              拖拽或点击放置 · 点开关翻转 · 拖点连线 · Del 删除
            </div>
          </aside>
        ) : (
          <div className="cs-sidebar-rail">
            <button
              type="button"
              className="cs-sidebar-icon-btn"
              title="展开器件库侧栏"
              onClick={() => setPaletteOpen(true)}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M6 3.5L10.5 8L6 12.5" />
              </svg>
            </button>
            <span className="cs-sidebar-rail-label">器件库</span>
          </div>
        )}

        {/* Center Blueprint Schematic + Docked Logic Analyzer */}
        <section className="cs-main-stage">
          <div className="cs-canvas-viewport">
            {/* Subtle Floating Schematic Titleplate (Pinned inside Viewport) */}
            <div
              className="cs-canvas-titleplate"
              title={`${circuit.name} — ${circuit.description}`}
            >
              <strong>{circuit.name}</strong>
              <span>{circuit.description}</span>
              {!evaluation.converged && (
                <span className="cs-badge is-warn">组合震荡环路</span>
              )}
            </div>

            <div
              className="cs-circuit-wrap is-blueprint"
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('application/x-cs408-gate')) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'copy';
                }
              }}
              onDrop={(e) => {
                const kind = e.dataTransfer.getData(
                  'application/x-cs408-gate',
                ) as LogicGateKind;
                if (!kind || !(kind in LOGIC_GATE_SPECS)) return;
                e.preventDefault();
                const pt = clientToSvg(e.clientX, e.clientY);
                addGate(kind, { x: pt.x, y: Math.max(20, pt.y - 18) });
              }}
            >
              <svg
                ref={svgRef}
                className="cs-circuit-svg"
                style={{
                  width: `max(100%, ${pcbCanvasBounds.width}px)`,
                  height: `max(100%, ${pcbCanvasBounds.height}px)`,
                }}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onPointerDown={(e) => {
                  if (e.target === svgRef.current) setSelectedNodeId(null);
                }}
              >
                <g transform={`translate(0, ${PCB_TOP_OFFSET}) scale(${zoom})`}>
                  {/* PCB Traces */}
                  {circuit.wires.map((wire, wIdx) => {
                    const fromNode = circuit.nodes.find(
                      (n) => n.id === wire.fromNodeId,
                    );
                    const toNode = circuit.nodes.find(
                      (n) => n.id === wire.toNodeId,
                    );
                    if (!fromNode || !toNode) return null;
                    const a = getPortAnchor(fromNode, 'out', wire.fromPort);
                    const b = getPortAnchor(toNode, 'in', wire.toPort);
                    const isHigh = evaluation.wireValues[wire.id] === 1;
                    const laneShift = ((wIdx % 5) - 2) * 8;
                    const routed =
                      routingMode === 'manhattan'
                        ? wireManhattan(a.x, a.y, b.x, b.y, laneShift)
                        : {
                            path: wireBezier(a.x, a.y, b.x, b.y),
                            midX: (a.x + b.x) / 2,
                            midY: (a.y + b.y) / 2,
                          };
                    const hasFanout =
                      (driverFanout[`${wire.fromNodeId}:${wire.fromPort}`] ??
                        0) > 1;

                    return (
                      <g
                        key={wire.id}
                        className="cs-wire-group"
                        onClick={(e) => {
                          e.stopPropagation();
                          applyCircuitUpdate(
                            (prev) => ({
                              ...prev,
                              wires: prev.wires.filter((w) => w.id !== wire.id),
                            }),
                            true,
                          );
                        }}
                      >
                        <path d={routed.path} className="cs-wire-hit" />
                        <path
                          d={routed.path}
                          className={`cs-wire-line${isHigh ? ' is-high' : ''}`}
                        />
                        {hasFanout && routingMode === 'manhattan' && (
                          <circle
                            cx={a.x + 12}
                            cy={a.y}
                            r={3}
                            className={`cs-solder-dot${isHigh ? ' is-high' : ''}`}
                          />
                        )}
                        {showWireBits && (
                          <g
                            transform={`translate(${routed.midX}, ${routed.midY})`}
                            className="cs-wire-bit-tag"
                          >
                            <rect
                              x={-8}
                              y={-8}
                              width={16}
                              height={16}
                              rx={3}
                              className={isHigh ? 'is-high' : ''}
                            />
                            <text x={0} y={3.5} textAnchor="middle">
                              {isHigh ? '1' : '0'}
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  })}

                  {wiringFrom && (
                    <path
                      d={
                        routingMode === 'manhattan'
                          ? wireManhattan(
                              wiringFrom.x,
                              wiringFrom.y,
                              wiringFrom.curX,
                              wiringFrom.curY,
                            ).path
                          : wireBezier(
                              wiringFrom.x,
                              wiringFrom.y,
                              wiringFrom.curX,
                              wiringFrom.curY,
                            )
                      }
                      className="cs-wire-preview"
                    />
                  )}

                  {circuit.nodes.map((node) => {
                    const spec = LOGIC_GATE_SPECS[node.kind];
                    const isSelected = selectedNodeId === node.id;
                    const ledVal: LogicBit =
                      node.kind === 'OUTPUT'
                        ? (evaluation.portValues[portKey(node.id, 'in')] ?? 0)
                        : node.state;

                    return (
                      <g
                        key={node.id}
                        transform={`translate(${node.x}, ${node.y})`}
                        className={`cs-gate-node${isSelected ? ' is-selected' : ''}`}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setSelectedNodeId(node.id);
                          const pt = clientToSvg(e.clientX, e.clientY);
                          setDragState({
                            nodeId: node.id,
                            startX: pt.x,
                            startY: pt.y,
                            origX: node.x,
                            origY: node.y,
                            moved: false,
                          });
                        }}
                      >
                        <GateBodySvg
                          node={node}
                          activeVal={ledVal}
                          designator={designators[node.id] ?? 'U?'}
                        />

                        {spec.inputs.map((inp, idx) => {
                          const cy =
                            (spec.height / (spec.inputs.length + 1)) *
                            (idx + 1);
                          const bit =
                            evaluation.portValues[portKey(node.id, inp.id)] ??
                            0;
                          return (
                            <g
                              key={inp.id}
                              transform={`translate(0, ${cy})`}
                              className="cs-port-group"
                              onPointerUp={(e) => {
                                e.stopPropagation();
                                completeWire(node.id, inp.id);
                              }}
                            >
                              {spec.category === 'block' && (
                                <text x={8} y={3} className="cs-port-label">
                                  {inp.label}
                                </text>
                              )}
                              <circle
                                cx={0}
                                cy={0}
                                r={wiringFrom ? 6.2 : 4.2}
                                className={`cs-port-dot is-in${bit ? ' is-high' : ''}${wiringFrom ? ' is-target' : ''}`}
                              />
                            </g>
                          );
                        })}

                        {spec.outputs.map((out, idx) => {
                          const cy =
                            (spec.height / (spec.outputs.length + 1)) *
                            (idx + 1);
                          const bit =
                            evaluation.portValues[portKey(node.id, out.id)] ??
                            0;
                          return (
                            <g
                              key={out.id}
                              transform={`translate(${spec.width}, ${cy})`}
                              className="cs-port-group"
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                const anchor = getPortAnchor(
                                  node,
                                  'out',
                                  out.id,
                                );
                                setWiringFrom({
                                  nodeId: node.id,
                                  portId: out.id,
                                  x: anchor.x,
                                  y: anchor.y,
                                  curX: anchor.x,
                                  curY: anchor.y,
                                });
                              }}
                            >
                              {spec.category === 'block' && (
                                <text
                                  x={-8}
                                  y={3}
                                  textAnchor="end"
                                  className="cs-port-label"
                                >
                                  {out.label}
                                </text>
                              )}
                              <circle
                                cx={0}
                                cy={0}
                                r={4.2}
                                className={`cs-port-dot is-out${bit ? ' is-high' : ''}`}
                              />
                            </g>
                          );
                        })}
                      </g>
                    );
                  })}
                </g>
              </svg>
            </div>
          </div>

          {/* Docked Bottom Digital Logic Analyzer */}
          {showAnalyzer && (
            <div className="cs-analyzer-strip">
              <LabPaneHeader
                title="数字逻辑分析仪"
                meta={
                  <span className="cs-mono">
                    {waveform.length} 拍 · {analyzerChannels.length} 通道
                  </span>
                }
                actions={
                  <LabToolGroup>
                    <button
                      type="button"
                      onClick={() => recordWaveformSample(circuit)}
                    >
                      采样 +1
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setWaveform([
                          {
                            tick: 0,
                            signals: snapshotSignals(
                              circuit,
                              evaluation.portValues,
                            ),
                          },
                        ])
                      }
                    >
                      重置
                    </button>
                  </LabToolGroup>
                }
              />

              <div className="cs-analyzer-body">
                {analyzerChannels.length === 0 ? (
                  <p className="cs-empty-hint" style={{ padding: '8px 10px' }}>
                    添加开关 / 时钟 / LED 探针后即可观测实时方波时序。
                  </p>
                ) : (
                  analyzerChannels.slice(0, 8).map((ch) => {
                    const isOut = ch.kind === 'OUTPUT';
                    const isClk = ch.kind === 'CLOCK';
                    const curVal: LogicBit = isOut
                      ? (evaluation.portValues[portKey(ch.id, 'in')] ?? 0)
                      : ch.state;
                    let d = '';
                    waveform.forEach((sample, idx) => {
                      const v = sample.signals[ch.id] ?? 0;
                      const y = v ? 4 : 18;
                      const x0 = idx * stepW;
                      const x1 = (idx + 1) * stepW;
                      if (idx === 0) d += `M ${x0} ${y} H ${x1}`;
                      else d += ` V ${y} H ${x1}`;
                    });
                    return (
                      <div key={ch.id} className="cs-wave-row">
                        <div className="cs-wave-label">
                          <span className="cs-mono cs-muted">
                            {designators[ch.id]}
                          </span>
                          <strong className="cs-mono">{ch.label}</strong>
                          <span
                            className={`cs-wave-bit${curVal ? ' is-high' : ''}`}
                          >
                            {curVal}
                          </span>
                        </div>
                        <div className="cs-wave-track">
                          <svg
                            viewBox={`0 0 ${waveSvgW} 22`}
                            preserveAspectRatio="none"
                            className="cs-wave-svg"
                          >
                            {Array.from({ length: waveCols }, (_, i) => (
                              <line
                                key={i}
                                x1={i * stepW}
                                y1={0}
                                x2={i * stepW}
                                y2={22}
                                className="cs-wave-gridline"
                              />
                            ))}
                            {d && (
                              <path
                                d={d}
                                className={`cs-wave-line${isOut ? ' is-out' : isClk ? ' is-clk' : ' is-in'}`}
                              />
                            )}
                          </svg>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </section>

        {/* Right Docked Hardware Inspector (Zero Nested Card Soup) */}
        <aside className="cs-inspector is-docked">
          <div className="cs-dock-section">
            <LabPaneHeader title="总线与七段读数" meta="HEX" />
            <div className="cs-dock-body">
              <div className="cs-7seg-panel">
                <div className="cs-7seg-digits">
                  <SevenSegDigit char={hexDisplay[0] ?? '-'} />
                  <SevenSegDigit char={hexDisplay[1] ?? '-'} />
                </div>
                <div className="cs-7seg-meta">
                  <div>
                    <span className="cs-muted">BIN</span>
                    <strong className="cs-mono">{outBinary || '—'}</strong>
                  </div>
                  <div>
                    <span className="cs-muted">DEC</span>
                    <strong className="cs-mono">
                      {outDecimal === null ? '—' : outDecimal}
                    </strong>
                  </div>
                  <div>
                    <span className="cs-muted">器件/线</span>
                    <strong className="cs-mono">
                      {circuit.nodes.length}/{circuit.wires.length}
                    </strong>
                  </div>
                </div>
              </div>

              {circuit.id === 'adder-4bit' &&
                (() => {
                  const bit = (id: string) =>
                    circuit.nodes.find((n) => n.id === id)?.state ?? 0;
                  const outBit = (id: string) =>
                    evaluation.portValues[portKey(id, 'in')] ?? 0;
                  const valA =
                    bit('a0') + bit('a1') * 2 + bit('a2') * 4 + bit('a3') * 8;
                  const valB =
                    bit('b0') + bit('b1') * 2 + bit('b2') * 4 + bit('b3') * 8;
                  const cin = bit('cin');
                  const sum =
                    outBit('s0') +
                    outBit('s1') * 2 +
                    outBit('s2') * 4 +
                    outBit('s3') * 8 +
                    outBit('cout') * 16;
                  return (
                    <div className="cs-adder-readout">
                      <code>
                        A={valA} + B={valB} + Cin={cin} = <strong>{sum}</strong>
                        {outBit('cout') ? ' (Cout=1)' : ''}
                      </code>
                    </div>
                  );
                })()}
            </div>
          </div>

          {selectedNode && (
            <div className="cs-dock-section">
              <LabPaneHeader
                title={`器件 · ${designators[selectedNode.id]}`}
                meta={LOGIC_GATE_SPECS[selectedNode.kind].shortLabel}
              />
              <div className="cs-dock-body">
                <div className="cs-formula-bar cs-mono">
                  {GATE_BOOLEAN_FORMULA[selectedNode.kind]}
                </div>
                <div className="cs-inline-field">
                  <span className="cs-muted">标签</span>
                  <input
                    value={selectedNode.label}
                    onChange={(e) =>
                      setCircuit((prev) => ({
                        ...prev,
                        nodes: prev.nodes.map((n) =>
                          n.id === selectedNode.id
                            ? { ...n, label: e.target.value }
                            : n,
                        ),
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="cs-danger-btn"
                    onClick={() => {
                      setCircuit((prev) => ({
                        ...prev,
                        nodes: prev.nodes.filter(
                          (n) => n.id !== selectedNode.id,
                        ),
                        wires: prev.wires.filter(
                          (w) =>
                            w.fromNodeId !== selectedNode.id &&
                            w.toNodeId !== selectedNode.id,
                        ),
                      }));
                      setSelectedNodeId(null);
                    }}
                  >
                    删除
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="cs-dock-section is-grow">
            <LabPaneHeader
              title="自动真值表"
              meta={
                truthTable.truncated ? '前 5 输入 · 点击激励' : '点击行激励'
              }
            />
            {truthTable.rows.length === 0 ? (
              <p className="cs-empty-hint" style={{ padding: 10 }}>
                添加至少 1 个开关与 1 个 LED 后自动生成真值表。
              </p>
            ) : (
              <div className="cs-table-scroll">
                <table className="cs-truth-table">
                  <thead>
                    <tr>
                      {truthTable.inputs.map((inp) => (
                        <th key={inp.id}>{inp.label}</th>
                      ))}
                      <th className="cs-truth-sep" />
                      {truthTable.outputs.map((out) => (
                        <th key={out.id} className="is-out">
                          {out.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {truthTable.rows.map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className={row.isCurrent ? 'is-current' : ''}
                        onClick={() => {
                          applyCircuitUpdate(
                            (prev) => ({
                              ...prev,
                              nodes: prev.nodes.map((n) => {
                                const idx = truthTable.inputs.findIndex(
                                  (inp) => inp.id === n.id,
                                );
                                return idx >= 0
                                  ? { ...n, state: row.inputBits[idx] }
                                  : n;
                              }),
                            }),
                            true,
                          );
                        }}
                      >
                        {row.inputBits.map((b, i) => (
                          <td key={i} className={b ? 'is-high' : ''}>
                            {b}
                          </td>
                        ))}
                        <td className="cs-truth-sep" />
                        {row.outputBits.map((b, i) => (
                          <td key={i} className={b ? 'is-high' : ''}>
                            {b}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
