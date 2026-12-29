import { invoke } from '@tauri-apps/api/core';

export type Facing = 'E' | 'S' | 'W' | 'N';
export type TriggerMode = 'rising' | 'falling';
export type ShiftMode = 'lsl' | 'lsr' | 'asr';
export type PortDir = 'in' | 'out' | 'inout';
export type WireVisualState = 'low' | 'high' | 'unknown' | 'error' | 'bus';

export type EdaComponentKind =
  // Wiring & Bus
  | 'INPUT_PIN'
  | 'OUTPUT_PIN'
  | 'CLOCK'
  | 'CONSTANT'
  | 'PROBE'
  | 'TUNNEL'
  | 'SPLITTER'
  | 'TRI_STATE_BUFFER'
  | 'PULL_RESISTOR'
  // Configurable Gates
  | 'BUFFER'
  | 'NOT'
  | 'AND'
  | 'OR'
  | 'NAND'
  | 'NOR'
  | 'XOR'
  | 'XNOR'
  // Plexers
  | 'MUX'
  | 'DEMUX'
  | 'DECODER'
  | 'PRIORITY_ENCODER'
  // Arithmetic
  | 'HALF_ADDER'
  | 'FULL_ADDER'
  | 'ADDER'
  | 'SUBTRACTOR'
  | 'COMPARATOR'
  | 'SHIFTER'
  // Memory & Sequential
  | 'D_FLIP_FLOP'
  | 'SR_FLIP_FLOP'
  | 'JK_FLIP_FLOP'
  | 'T_FLIP_FLOP'
  | 'REGISTER'
  | 'COUNTER'
  | 'ROM'
  | 'RAM'
  // I/O Peripherals
  | 'BUTTON'
  | 'DIP_SWITCH'
  | 'SEVEN_SEG'
  | 'HEX_DISPLAY'
  | 'LED_MATRIX'
  // Hierarchy
  | 'SUBCIRCUIT';

export interface SplitSlice {
  start: number;
  width: number;
}

export interface ComponentAttrs {
  bitWidth: number;
  numInputs: number;
  facing: Facing;
  negateInputs: boolean[];
  constantValue: number;
  tunnelName: string;
  splitSlices: SplitSlice[];
  pullValue: number; // 0 = pull-down, 1 = pull-up
  selectBits: number;
  addrBits: number;
  trigger: TriggerMode;
  signed: boolean;
  shiftMode: ShiftMode;
  subcircuitId: string;
  memoryInit: number[];
}

export interface EdaNode {
  id: string;
  kind: EdaComponentKind;
  label: string;
  x: number;
  y: number;
  attrs: ComponentAttrs;
}

export interface EdaWire {
  id: string;
  fromNodeId: string;
  fromPort: string;
  toNodeId: string;
  toPort: string;
}

export interface EdaCircuit {
  id: string;
  name: string;
  description: string;
  nodes: EdaNode[];
  wires: EdaWire[];
}

export interface EdaProject {
  id: string;
  name: string;
  mainCircuitId: string;
  circuits: EdaCircuit[];
}

export interface PortSpec {
  id: string;
  label: string;
  dir: PortDir;
  width: number;
}

export interface WidthMismatchDiagnostic {
  wireIds: string[];
  expectedWidth: number;
  actualWidth: number;
  message: string;
}

export interface SerializedValue {
  width: number;
  value: number;
  unknown: number;
  error: number;
  state: WireVisualState;
  hex: string;
  bin: string;
  signed: number;
}

export interface MemoryViewSnapshot {
  nodeId: string;
  label: string;
  addrBits: number;
  dataBits: number;
  activeAddr: number | null;
  words: number[];
}

export interface LedMatrixSnapshot {
  nodeId: string;
  rows: number[];
}

export interface BreadcrumbItem {
  circuitId: string;
  circuitName: string;
  instanceNodeId: string | null;
  instanceLabel: string | null;
}

export interface CircuitEvalSnapshot {
  circuitId: string;
  circuitName: string;
  breadcrumb: BreadcrumbItem[];
  tickCount: number;
  eventCount: number;
  converged: boolean;
  oscillating: boolean;
  oscillatingNodes: string[];
  oscillatingWires: string[];
  widthMismatches: WidthMismatchDiagnostic[];
  portValues: Record<string, SerializedValue>;
  wireValues: Record<string, SerializedValue>;
  nodeStates: Record<string, SerializedValue>;
  memories: MemoryViewSnapshot[];
  ledMatrices: LedMatrixSnapshot[];
}

export interface EdaPaletteItem {
  kind: EdaComponentKind;
  name: string;
  code: string;
  hint: string;
}

export interface EdaPaletteGroup {
  id: string;
  label: string;
  items: EdaPaletteItem[];
}

export const EDA_PALETTE_GROUPS: ReadonlyArray<EdaPaletteGroup> = [
  {
    id: 'wiring',
    label: '布线与总线',
    items: [
      {
        kind: 'INPUT_PIN',
        name: '输入引脚',
        code: 'IN',
        hint: '1~64 位手动激励源（支持子电路外部端口）',
      },
      {
        kind: 'OUTPUT_PIN',
        name: '输出引脚',
        code: 'OUT',
        hint: '1~64 位输出端口（支持子电路外部端口）',
      },
      {
        kind: 'CLOCK',
        name: '时钟发生器',
        code: 'CLK',
        hint: '边沿同步时钟源，驱动时序器件',
      },
      {
        kind: 'CONSTANT',
        name: '常量源',
        code: 'CONST',
        hint: '固定位宽与数值的常量激励',
      },
      {
        kind: 'PROBE',
        name: '总线探针',
        code: 'PRB',
        hint: '无侵入式查看 4 态位宽/十六进制读数',
      },
      {
        kind: 'TUNNEL',
        name: '命名隧道',
        code: 'TNL',
        hint: '同名隧道跨区无连线直接等价连通',
      },
      {
        kind: 'SPLITTER',
        name: '分线器/合束器',
        code: 'SPL',
        hint: '双向多 bit 位切片拆分与合并',
      },
      {
        kind: 'TRI_STATE_BUFFER',
        name: '三态缓冲器',
        code: '3-ST',
        hint: 'EN=0 输出高阻 X，共享总线防冲突核心',
      },
      {
        kind: 'PULL_RESISTOR',
        name: '上下拉电阻',
        code: 'PULL',
        hint: '高阻浮空 X 线默认拉高 1 或拉低 0',
      },
    ],
  },
  {
    id: 'gates',
    label: '可配置逻辑门',
    items: [
      {
        kind: 'AND',
        name: '与门',
        code: 'AND',
        hint: '支持 1~64 位、2~4 输入与引脚取反气泡',
      },
      { kind: 'OR', name: '或门', code: 'OR', hint: '支持多 bit 并行按位或' },
      { kind: 'NOT', name: '非门', code: 'NOT', hint: '多 bit 按位取反' },
      {
        kind: 'NAND',
        name: '与非门',
        code: 'NAND',
        hint: '完备门 · 支持多 bit 与多输入',
      },
      {
        kind: 'NOR',
        name: '或非门',
        code: 'NOR',
        hint: '完备门 · 支持多 bit 与多输入',
      },
      {
        kind: 'XOR',
        name: '异或门',
        code: 'XOR',
        hint: '奇偶校验 / 加法器核心门',
      },
      { kind: 'XNOR', name: '同或门', code: 'XNOR', hint: '按位等价比较门' },
      {
        kind: 'BUFFER',
        name: '缓冲器',
        code: 'BUF',
        hint: '直通缓冲，支持输入气泡反相',
      },
    ],
  },
  {
    id: 'plexers',
    label: '多路与译码器',
    items: [
      {
        kind: 'MUX',
        name: '多路选择器',
        code: 'MUX',
        hint: '2/4/8 选 1 多位总线选择器',
      },
      {
        kind: 'DEMUX',
        name: '多路分配器',
        code: 'DMUX',
        hint: '1 分 2/4/8 总线分配器',
      },
      {
        kind: 'DECODER',
        name: '二进制译码器',
        code: 'DEC',
        hint: '2-4 / 3-8 译码器（带 EN 使能）',
      },
      {
        kind: 'PRIORITY_ENCODER',
        name: '优先编码器',
        code: 'PENC',
        hint: '高位优先编码 + Valid 标志',
      },
    ],
  },
  {
    id: 'arithmetic',
    label: '算术运算单元',
    items: [
      {
        kind: 'HALF_ADDER',
        name: '半加器',
        code: 'HA',
        hint: '1-bit 半加器 (S, C)',
      },
      {
        kind: 'FULL_ADDER',
        name: '全加器',
        code: 'FA',
        hint: '1-bit 全加器 (S, Cout)',
      },
      {
        kind: 'ADDER',
        name: '多位加法器',
        code: 'ADD',
        hint: '1~64 位带进位并行加法器',
      },
      {
        kind: 'SUBTRACTOR',
        name: '多位减法器',
        code: 'SUB',
        hint: '1~64 位带借位减法器',
      },
      {
        kind: 'COMPARATOR',
        name: '数值比较器',
        code: 'CMP',
        hint: '支持无符号 / 补码有符号 (<, =, >)',
      },
      {
        kind: 'SHIFTER',
        name: '桶形移位器',
        code: 'SHF',
        hint: '支持 LSL / LSR / ASR 移位模式',
      },
    ],
  },
  {
    id: 'memory',
    label: '时序与存储器',
    items: [
      {
        kind: 'D_FLIP_FLOP',
        name: 'D 触发器',
        code: 'D-FF',
        hint: '边沿触发，带异步清零 CLR',
      },
      {
        kind: 'SR_FLIP_FLOP',
        name: 'SR 触发器',
        code: 'SR-FF',
        hint: '置位/复位边沿触发器',
      },
      {
        kind: 'JK_FLIP_FLOP',
        name: 'JK 触发器',
        code: 'JK-FF',
        hint: 'J=K=1 翻转的全功能触发器',
      },
      {
        kind: 'T_FLIP_FLOP',
        name: 'T 触发器',
        code: 'T-FF',
        hint: '分频与二进制计数核心单元',
      },
      {
        kind: 'REGISTER',
        name: '多位寄存器',
        code: 'REG',
        hint: '1~64 位同步寄存器（EN + CLK + CLR）',
      },
      {
        kind: 'COUNTER',
        name: '同步计数器',
        code: 'CNT',
        hint: '支持并行置数 LD、递增与溢出 CY',
      },
      {
        kind: 'ROM',
        name: '只读存储器',
        code: 'ROM',
        hint: '异步查表 ROM，支持右侧 Hex 编辑',
      },
      {
        kind: 'RAM',
        name: '随机存储器',
        code: 'RAM',
        hint: '同步写/异步读 RAM，支持右侧 Hex 实时读写',
      },
    ],
  },
  {
    id: 'io',
    label: 'I/O 硬件外设',
    items: [
      {
        kind: 'BUTTON',
        name: '瞬态按键',
        code: 'BTN',
        hint: '按下输出 1，松开自动回 0',
      },
      {
        kind: 'DIP_SWITCH',
        name: '拨码开关排',
        code: 'DIP',
        hint: '多位并行拨码开关',
      },
      {
        kind: 'HEX_DISPLAY',
        name: '十六进制数码管',
        code: 'HEX',
        hint: '4-bit 十六进制 0~F 实时七段译码',
      },
      {
        kind: 'SEVEN_SEG',
        name: '七段数码管',
        code: '7SEG',
        hint: '7-bit 原始 a~g 段控驱动',
      },
      {
        kind: 'LED_MATRIX',
        name: '8×8 LED 点阵',
        code: 'MAT8',
        hint: '行扫描同步写入的 8×8 像素阵列',
      },
    ],
  },
];

export const EDA_KIND_META: Record<
  EdaComponentKind,
  { name: string; code: string }
> = (() => {
  const m = {} as Record<EdaComponentKind, { name: string; code: string }>;
  for (const g of EDA_PALETTE_GROUPS) {
    for (const it of g.items) {
      m[it.kind] = { name: it.name, code: it.code };
    }
  }
  m.SUBCIRCUIT = { name: '子电路芯片', code: 'SUB' };
  return m;
})();

export function defaultSplitterSlices(bitWidth: number): SplitSlice[] {
  const w = Math.max(2, Math.min(64, Math.floor(bitWidth)));
  if (w <= 4) {
    return Array.from({ length: w }, (_, i) => ({ start: i, width: 1 }));
  }
  const half = Math.floor(w / 2);
  return [
    { start: 0, width: half },
    { start: half, width: w - half },
  ];
}

export function defaultComponentAttrs(
  kind: EdaComponentKind,
  subcircuitId = '',
): ComponentAttrs {
  const base: ComponentAttrs = {
    bitWidth: 1,
    numInputs: 2,
    facing: 'E',
    negateInputs: [],
    constantValue: 0,
    tunnelName: kind === 'TUNNEL' ? 'BUS' : '',
    splitSlices: [],
    pullValue: 0,
    selectBits: 1,
    addrBits: 4,
    trigger: 'rising',
    signed: false,
    shiftMode: 'lsl',
    subcircuitId,
    memoryInit: [],
  };
  switch (kind) {
    case 'SPLITTER':
      base.bitWidth = 4;
      base.splitSlices = defaultSplitterSlices(4);
      break;
    case 'ADDER':
    case 'SUBTRACTOR':
    case 'COMPARATOR':
    case 'SHIFTER':
    case 'REGISTER':
    case 'COUNTER':
    case 'DIP_SWITCH':
      base.bitWidth = 4;
      break;
    case 'RAM':
    case 'ROM':
      base.bitWidth = 8;
      base.addrBits = 4;
      break;
    case 'DECODER':
    case 'PRIORITY_ENCODER':
      base.selectBits = 2;
      break;
    case 'HEX_DISPLAY':
      base.bitWidth = 4;
      break;
    case 'SEVEN_SEG':
      base.bitWidth = 7;
      break;
    default:
      break;
  }
  return base;
}

/** Exact TypeScript mirror of Rust `seamind_eda::model::component_ports`. */
export function computeEdaNodePorts(
  node: EdaNode,
  project: EdaProject,
): PortSpec[] {
  const w = Math.max(1, Math.min(64, node.attrs.bitWidth || 1));
  const nIn = Math.max(2, Math.min(4, node.attrs.numInputs || 2));
  const selB = Math.max(1, Math.min(3, node.attrs.selectBits || 1));
  const addrB = Math.max(2, Math.min(8, node.attrs.addrBits || 4));

  switch (node.kind) {
    case 'INPUT_PIN':
    case 'CONSTANT':
    case 'DIP_SWITCH':
      return [{ id: 'out', label: 'Q', dir: 'out', width: w }];
    case 'CLOCK':
    case 'BUTTON':
      return [{ id: 'out', label: 'Q', dir: 'out', width: 1 }];
    case 'OUTPUT_PIN':
    case 'PROBE':
      return [{ id: 'in', label: 'D', dir: 'in', width: w }];
    case 'TUNNEL':
    case 'PULL_RESISTOR':
      return [{ id: 'io', label: 'IO', dir: 'inout', width: w }];
    case 'SPLITTER': {
      const slices =
        node.attrs.splitSlices.length > 0
          ? node.attrs.splitSlices
          : defaultSplitterSlices(Math.max(2, w));
      const ports: PortSpec[] = [
        {
          id: 'bus',
          label: `B[${Math.max(2, w)}]`,
          dir: 'inout',
          width: Math.max(2, w),
        },
      ];
      slices.forEach((sl, idx) => {
        const lbl =
          sl.width === 1
            ? `${sl.start}`
            : `${sl.start}..${sl.start + sl.width - 1}`;
        ports.push({
          id: `b${idx}`,
          label: lbl,
          dir: 'inout',
          width: Math.max(1, Math.min(64, sl.width)),
        });
      });
      return ports;
    }
    case 'TRI_STATE_BUFFER':
      return [
        { id: 'in', label: 'D', dir: 'in', width: w },
        { id: 'en', label: 'EN', dir: 'in', width: 1 },
        { id: 'out', label: 'Y', dir: 'out', width: w },
      ];
    case 'BUFFER':
    case 'NOT':
      return [
        { id: 'a', label: 'A', dir: 'in', width: w },
        { id: 'out', label: 'Y', dir: 'out', width: w },
      ];
    case 'AND':
    case 'OR':
    case 'NAND':
    case 'NOR':
    case 'XOR':
    case 'XNOR': {
      const ids = ['a', 'b', 'c', 'd'];
      const lbls = ['A', 'B', 'C', 'D'];
      const ports: PortSpec[] = [];
      for (let i = 0; i < nIn; i++) {
        ports.push({ id: ids[i], label: lbls[i], dir: 'in', width: w });
      }
      ports.push({ id: 'out', label: 'Y', dir: 'out', width: w });
      return ports;
    }
    case 'MUX': {
      const cnt = 1 << selB;
      const ports: PortSpec[] = [];
      for (let i = 0; i < cnt; i++) {
        ports.push({ id: `d${i}`, label: `D${i}`, dir: 'in', width: w });
      }
      ports.push({ id: 'sel', label: 'S', dir: 'in', width: selB });
      ports.push({ id: 'out', label: 'Y', dir: 'out', width: w });
      return ports;
    }
    case 'DEMUX': {
      const cnt = 1 << selB;
      const ports: PortSpec[] = [
        { id: 'in', label: 'D', dir: 'in', width: w },
        { id: 'sel', label: 'S', dir: 'in', width: selB },
      ];
      for (let i = 0; i < cnt; i++) {
        ports.push({ id: `y${i}`, label: `Y${i}`, dir: 'out', width: w });
      }
      return ports;
    }
    case 'DECODER': {
      const cnt = 1 << selB;
      const ports: PortSpec[] = [
        { id: 'sel', label: 'S', dir: 'in', width: selB },
        { id: 'en', label: 'EN', dir: 'in', width: 1 },
      ];
      for (let i = 0; i < cnt; i++) {
        ports.push({ id: `y${i}`, label: `Y${i}`, dir: 'out', width: 1 });
      }
      return ports;
    }
    case 'PRIORITY_ENCODER': {
      const cnt = 1 << selB;
      const ports: PortSpec[] = [];
      for (let i = 0; i < cnt; i++) {
        ports.push({ id: `i${i}`, label: `I${i}`, dir: 'in', width: 1 });
      }
      ports.push({ id: 'out', label: 'Q', dir: 'out', width: selB });
      ports.push({ id: 'valid', label: 'V', dir: 'out', width: 1 });
      return ports;
    }
    case 'HALF_ADDER':
      return [
        { id: 'a', label: 'A', dir: 'in', width: 1 },
        { id: 'b', label: 'B', dir: 'in', width: 1 },
        { id: 'sum', label: 'S', dir: 'out', width: 1 },
        { id: 'cout', label: 'C', dir: 'out', width: 1 },
      ];
    case 'FULL_ADDER':
      return [
        { id: 'a', label: 'A', dir: 'in', width: 1 },
        { id: 'b', label: 'B', dir: 'in', width: 1 },
        { id: 'cin', label: 'Ci', dir: 'in', width: 1 },
        { id: 'sum', label: 'S', dir: 'out', width: 1 },
        { id: 'cout', label: 'Co', dir: 'out', width: 1 },
      ];
    case 'ADDER':
      return [
        { id: 'a', label: 'A', dir: 'in', width: w },
        { id: 'b', label: 'B', dir: 'in', width: w },
        { id: 'cin', label: 'Ci', dir: 'in', width: 1 },
        { id: 'sum', label: 'S', dir: 'out', width: w },
        { id: 'cout', label: 'Co', dir: 'out', width: 1 },
      ];
    case 'SUBTRACTOR':
      return [
        { id: 'a', label: 'A', dir: 'in', width: w },
        { id: 'b', label: 'B', dir: 'in', width: w },
        { id: 'bin', label: 'Bi', dir: 'in', width: 1 },
        { id: 'diff', label: 'D', dir: 'out', width: w },
        { id: 'bout', label: 'Bo', dir: 'out', width: 1 },
      ];
    case 'COMPARATOR':
      return [
        { id: 'a', label: 'A', dir: 'in', width: w },
        { id: 'b', label: 'B', dir: 'in', width: w },
        { id: 'lt', label: '<', dir: 'out', width: 1 },
        { id: 'eq', label: '=', dir: 'out', width: 1 },
        { id: 'gt', label: '>', dir: 'out', width: 1 },
      ];
    case 'SHIFTER': {
      const amtW = Math.max(1, Math.ceil(Math.log2(Math.max(2, w))));
      return [
        { id: 'in', label: 'D', dir: 'in', width: w },
        { id: 'amt', label: 'Sh', dir: 'in', width: amtW },
        { id: 'out', label: 'Y', dir: 'out', width: w },
      ];
    }
    case 'D_FLIP_FLOP':
      return [
        { id: 'd', label: 'D', dir: 'in', width: 1 },
        { id: 'clk', label: 'CLK', dir: 'in', width: 1 },
        { id: 'clr', label: 'CLR', dir: 'in', width: 1 },
        { id: 'q', label: 'Q', dir: 'out', width: 1 },
        { id: 'qn', label: 'Q̅', dir: 'out', width: 1 },
      ];
    case 'SR_FLIP_FLOP':
      return [
        { id: 's', label: 'S', dir: 'in', width: 1 },
        { id: 'r', label: 'R', dir: 'in', width: 1 },
        { id: 'clk', label: 'CLK', dir: 'in', width: 1 },
        { id: 'clr', label: 'CLR', dir: 'in', width: 1 },
        { id: 'q', label: 'Q', dir: 'out', width: 1 },
        { id: 'qn', label: 'Q̅', dir: 'out', width: 1 },
      ];
    case 'JK_FLIP_FLOP':
      return [
        { id: 'j', label: 'J', dir: 'in', width: 1 },
        { id: 'k', label: 'K', dir: 'in', width: 1 },
        { id: 'clk', label: 'CLK', dir: 'in', width: 1 },
        { id: 'clr', label: 'CLR', dir: 'in', width: 1 },
        { id: 'q', label: 'Q', dir: 'out', width: 1 },
        { id: 'qn', label: 'Q̅', dir: 'out', width: 1 },
      ];
    case 'T_FLIP_FLOP':
      return [
        { id: 't', label: 'T', dir: 'in', width: 1 },
        { id: 'clk', label: 'CLK', dir: 'in', width: 1 },
        { id: 'clr', label: 'CLR', dir: 'in', width: 1 },
        { id: 'q', label: 'Q', dir: 'out', width: 1 },
        { id: 'qn', label: 'Q̅', dir: 'out', width: 1 },
      ];
    case 'REGISTER':
      return [
        { id: 'd', label: 'D', dir: 'in', width: w },
        { id: 'en', label: 'EN', dir: 'in', width: 1 },
        { id: 'clk', label: 'CLK', dir: 'in', width: 1 },
        { id: 'clr', label: 'CLR', dir: 'in', width: 1 },
        { id: 'q', label: 'Q', dir: 'out', width: w },
      ];
    case 'COUNTER':
      return [
        { id: 'd', label: 'D', dir: 'in', width: w },
        { id: 'load', label: 'LD', dir: 'in', width: 1 },
        { id: 'en', label: 'EN', dir: 'in', width: 1 },
        { id: 'clk', label: 'CLK', dir: 'in', width: 1 },
        { id: 'clr', label: 'CLR', dir: 'in', width: 1 },
        { id: 'q', label: 'Q', dir: 'out', width: w },
        { id: 'ovf', label: 'CY', dir: 'out', width: 1 },
      ];
    case 'ROM':
      return [
        { id: 'addr', label: 'A', dir: 'in', width: addrB },
        { id: 'en', label: 'OE', dir: 'in', width: 1 },
        { id: 'dout', label: 'D', dir: 'out', width: w },
      ];
    case 'RAM':
      return [
        { id: 'addr', label: 'A', dir: 'in', width: addrB },
        { id: 'din', label: 'Di', dir: 'in', width: w },
        { id: 'we', label: 'WE', dir: 'in', width: 1 },
        { id: 'oe', label: 'OE', dir: 'in', width: 1 },
        { id: 'clk', label: 'CLK', dir: 'in', width: 1 },
        { id: 'dout', label: 'Do', dir: 'out', width: w },
      ];
    case 'SEVEN_SEG':
      return [{ id: 'segs', label: 'a-g', dir: 'in', width: 7 }];
    case 'HEX_DISPLAY':
      return [{ id: 'in', label: 'HEX', dir: 'in', width: 4 }];
    case 'LED_MATRIX':
      return [
        { id: 'row', label: 'R[3]', dir: 'in', width: 3 },
        { id: 'cols', label: 'C[8]', dir: 'in', width: 8 },
        { id: 'we', label: 'WE', dir: 'in', width: 1 },
        { id: 'clk', label: 'CLK', dir: 'in', width: 1 },
        { id: 'clr', label: 'CLR', dir: 'in', width: 1 },
      ];
    case 'SUBCIRCUIT': {
      const sub = project.circuits.find(
        (c) => c.id === node.attrs.subcircuitId,
      );
      if (!sub) return [];
      const ports: PortSpec[] = [];
      for (const sn of sub.nodes) {
        if (sn.kind === 'INPUT_PIN') {
          ports.push({
            id: sn.id,
            label: sn.label,
            dir: 'in',
            width: Math.max(1, Math.min(64, sn.attrs.bitWidth || 1)),
          });
        } else if (sn.kind === 'OUTPUT_PIN') {
          ports.push({
            id: sn.id,
            label: sn.label,
            dir: 'out',
            width: Math.max(1, Math.min(64, sn.attrs.bitWidth || 1)),
          });
        }
      }
      return ports;
    }
  }
}

export interface NodePortLayout {
  width: number;
  height: number;
  pins: Array<
    PortSpec & { rx: number; ry: number; side: 'left' | 'right' | 'bottom' }
  >;
}

/** Deterministic hardware box & pin layout for all 41 components. */
export function computeEdaNodeLayout(
  node: EdaNode,
  project: EdaProject,
): NodePortLayout {
  const ports = computeEdaNodePorts(node, project);

  if (node.kind === 'TUNNEL') {
    const w = Math.max(
      72,
      Math.min(130, (node.attrs.tunnelName || node.label).length * 7 + 34),
    );
    const h = 28;
    const isEast = node.attrs.facing === 'E';
    return {
      width: w,
      height: h,
      pins: ports.map((p) => ({
        ...p,
        rx: isEast ? w : 0,
        ry: h / 2,
        side: isEast ? 'right' : 'left',
      })),
    };
  }

  if (node.kind === 'PULL_RESISTOR') {
    return {
      width: 66,
      height: 28,
      pins: ports.map((p) => ({ ...p, rx: 0, ry: 14, side: 'left' })),
    };
  }

  if (node.kind === 'SPLITTER') {
    const bus = ports.find((p) => p.id === 'bus');
    const slices = ports.filter((p) => p.id !== 'bus');
    const h = Math.max(54, slices.length * 20 + 14);
    const w = 52;
    const isWest = node.attrs.facing === 'W';
    const pins: NodePortLayout['pins'] = [];
    if (bus) {
      pins.push({
        ...bus,
        rx: isWest ? w : 0,
        ry: h / 2,
        side: isWest ? 'right' : 'left',
      });
    }
    slices.forEach((p, idx) => {
      const ry = ((idx + 1) / (slices.length + 1)) * h;
      pins.push({
        ...p,
        rx: isWest ? 0 : w,
        ry,
        side: isWest ? 'left' : 'right',
      });
    });
    return { width: w, height: h, pins };
  }

  if (node.kind === 'TRI_STATE_BUFFER') {
    const w = 68;
    const h = 44;
    return {
      width: w,
      height: h,
      pins: [
        { ...ports[0], rx: 0, ry: 20, side: 'left' },
        { ...ports[1], rx: w / 2 - 4, ry: h, side: 'bottom' },
        { ...ports[2], rx: w, ry: 20, side: 'right' },
      ],
    };
  }

  if (node.kind === 'HEX_DISPLAY' || node.kind === 'SEVEN_SEG') {
    const w = 62;
    const h = 76;
    return {
      width: w,
      height: h,
      pins: ports.map((p) => ({ ...p, rx: 0, ry: h / 2, side: 'left' })),
    };
  }

  if (node.kind === 'LED_MATRIX') {
    const w = 134;
    const h = 122;
    const pins: NodePortLayout['pins'] = ports.map((p, idx) => ({
      ...p,
      rx: 0,
      ry: ((idx + 1) / (ports.length + 1)) * h,
      side: 'left',
    }));
    return { width: w, height: h, pins };
  }

  if (
    node.kind === 'INPUT_PIN' ||
    node.kind === 'CONSTANT' ||
    node.kind === 'CLOCK' ||
    node.kind === 'BUTTON' ||
    node.kind === 'DIP_SWITCH'
  ) {
    const bw = node.attrs.bitWidth || 1;
    const w = bw > 1 ? 94 : 80;
    const h = 36;
    return {
      width: w,
      height: h,
      pins: ports.map((p) => ({ ...p, rx: w, ry: h / 2, side: 'right' })),
    };
  }

  if (node.kind === 'OUTPUT_PIN' || node.kind === 'PROBE') {
    const bw = node.attrs.bitWidth || 1;
    const w = bw > 1 ? 96 : 82;
    const h = 36;
    return {
      width: w,
      height: h,
      pins: ports.map((p) => ({ ...p, rx: 0, ry: h / 2, side: 'left' })),
    };
  }

  if (
    node.kind === 'AND' ||
    node.kind === 'OR' ||
    node.kind === 'NAND' ||
    node.kind === 'NOR' ||
    node.kind === 'XOR' ||
    node.kind === 'XNOR' ||
    node.kind === 'NOT' ||
    node.kind === 'BUFFER'
  ) {
    const ins = ports.filter((p) => p.dir !== 'out');
    const outs = ports.filter((p) => p.dir === 'out');
    const w = node.kind === 'NOT' || node.kind === 'BUFFER' ? 66 : 78;
    const h = Math.max(46, ins.length * 16 + 14);
    const pins: NodePortLayout['pins'] = [
      ...ins.map((p, idx) => ({
        ...p,
        rx: 0,
        ry: ((idx + 1) / (ins.length + 1)) * h,
        side: 'left' as const,
      })),
      ...outs.map((p, idx) => ({
        ...p,
        rx: w,
        ry: ((idx + 1) / (outs.length + 1)) * h,
        side: 'right' as const,
      })),
    ];
    return { width: w, height: h, pins };
  }

  // Standard DIP / IC blocks (RAM, ROM, Register, Counter, Adder, Mux, Decoder, FlipFlops, Subcircuits)
  const leftPorts = ports.filter((p) => p.dir !== 'out');
  const rightPorts = ports.filter((p) => p.dir === 'out');
  const maxSide = Math.max(leftPorts.length, rightPorts.length, 2);
  const w =
    node.kind === 'RAM' || node.kind === 'ROM'
      ? 122
      : node.kind === 'SUBCIRCUIT'
        ? 114
        : 102;
  const h = Math.max(60, maxSide * 19 + 20);
  const pins: NodePortLayout['pins'] = [
    ...leftPorts.map((p, idx) => ({
      ...p,
      rx: 0,
      ry: ((idx + 1) / (leftPorts.length + 1)) * h,
      side: 'left' as const,
    })),
    ...rightPorts.map((p, idx) => ({
      ...p,
      rx: w,
      ry: ((idx + 1) / (rightPorts.length + 1)) * h,
      side: 'right' as const,
    })),
  ];
  return { width: w, height: h, pins };
}

export function getEdaPortAnchor(
  node: EdaNode,
  portId: string,
  project: EdaProject,
): { x: number; y: number } {
  const layout = computeEdaNodeLayout(node, project);
  const pin = layout.pins.find((p) => p.id === portId) ?? layout.pins[0];
  if (!pin)
    return { x: node.x + layout.width / 2, y: node.y + layout.height / 2 };
  return { x: node.x + pin.rx, y: node.y + pin.ry };
}

// =============================================================================
// Tauri Native Rust Engine Bridge (crates/seamind-eda)
// =============================================================================

export async function edaGetPresets(): Promise<EdaProject[]> {
  return invoke<EdaProject[]>('eda_get_presets');
}

export async function edaSyncProject(
  sessionId: string,
  project: EdaProject,
  path: string[],
): Promise<CircuitEvalSnapshot> {
  return invoke<CircuitEvalSnapshot>('eda_sync_project', {
    sessionId,
    project,
    path,
  });
}

export async function edaResetSession(
  sessionId: string,
  project: EdaProject,
  path: string[],
): Promise<CircuitEvalSnapshot> {
  return invoke<CircuitEvalSnapshot>('eda_reset_session', {
    sessionId,
    project,
    path,
  });
}

export async function edaSetInput(
  sessionId: string,
  path: string[],
  nodeId: string,
  value: number,
): Promise<CircuitEvalSnapshot> {
  return invoke<CircuitEvalSnapshot>('eda_set_input', {
    sessionId,
    path,
    nodeId,
    value,
  });
}

export async function edaTickClock(
  sessionId: string,
  path: string[],
  halfCycles = 1,
): Promise<CircuitEvalSnapshot> {
  return invoke<CircuitEvalSnapshot>('eda_tick_clock', {
    sessionId,
    path,
    halfCycles,
  });
}

export async function edaEditMemory(
  sessionId: string,
  path: string[],
  nodeId: string,
  addr: number,
  value: number,
): Promise<CircuitEvalSnapshot> {
  return invoke<CircuitEvalSnapshot>('eda_edit_memory', {
    sessionId,
    path,
    nodeId,
    addr,
    value,
  });
}

export async function edaGetSnapshot(
  sessionId: string,
  path: string[],
): Promise<CircuitEvalSnapshot> {
  return invoke<CircuitEvalSnapshot>('eda_get_snapshot', {
    sessionId,
    path,
  });
}

// =============================================================================
// R3 / R4: Combinational Analyzer, K-Map, Spine Synthesizer, Verilog/HDL/.circ
// =============================================================================

export type TruthCell = 'zero' | 'one' | 'dontcare' | 'error';
export type SynthesisMode = 'standard' | 'purenand';

export interface TruthTableOutput {
  name: string;
  cells: TruthCell[];
}

export interface Implicant {
  mask: number;
  bits: number;
  term: string;
  cells: number[];
}

export interface KMapCell {
  rowIndex: number;
  value: TruthCell;
}

export interface KMapLoop {
  implicantIndex: number;
  colorIndex: number;
  term: string;
  rowStart: number;
  rowSpan: number;
  colStart: number;
  colSpan: number;
  wrapsRow: boolean;
  wrapsCol: boolean;
  cellIndices: number[];
}

export interface KMapGrid {
  rowVars: string[];
  colVars: string[];
  rowLabels: string[];
  colLabels: string[];
  cells: KMapCell[][];
  loops: KMapLoop[];
}

export interface OutputAnalysis {
  name: string;
  sopExpression: string;
  posExpression: string;
  nandExpression: string;
  sopImplicants: Implicant[];
  posImplicants: Implicant[];
  kmap: KMapGrid | null;
}

export interface CombinationalAnalysis {
  inputs: string[];
  outputs: TruthTableOutput[];
  results: OutputAnalysis[];
  sourceCircuitId: string | null;
  truncated: boolean;
}

export interface SynthesizeRequest {
  name: string;
  inputs: string[];
  outputs: TruthTableOutput[];
  mode: SynthesisMode;
}

export async function edaAnalyzeCircuit(
  sessionId: string,
  path: string[],
): Promise<CombinationalAnalysis> {
  return invoke<CombinationalAnalysis>('eda_analyze_circuit', {
    sessionId,
    path,
  });
}

export async function edaAnalyzeTruthTable(
  inputs: string[],
  outputs: TruthTableOutput[],
): Promise<CombinationalAnalysis> {
  return invoke<CombinationalAnalysis>('eda_analyze_truth_table', {
    inputs,
    outputs,
  });
}

export async function edaParseExpression(
  expr: string,
  outputName?: string,
): Promise<CombinationalAnalysis> {
  return invoke<CombinationalAnalysis>('eda_parse_expression', {
    expr,
    outputName: outputName ?? null,
  });
}

export async function edaSynthesizeCircuit(
  req: SynthesizeRequest,
): Promise<EdaProject> {
  return invoke<EdaProject>('eda_synthesize_circuit', { req });
}

export async function edaExportHdl(
  project: EdaProject,
  format: 'verilog' | 'hdl' | 'json',
): Promise<string> {
  return invoke<string>('eda_export_hdl', { project, format });
}

export async function edaImportCirc(xml: string): Promise<EdaProject> {
  return invoke<EdaProject>('eda_import_circ', { xml });
}
