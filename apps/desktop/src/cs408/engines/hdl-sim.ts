// Pure TypeScript Nand2Tetris-inspired HDL Parser, 16-bit Multi-Bus Evaluator,
// Custom Chip Registry, Bidirectional LogicCircuit Converter, and Test Script Verifier.

import type {
  LogicCircuit,
  LogicGateKind,
  LogicNode,
  LogicWire,
} from './logic-sim';

export interface HdlPinDecl {
  name: string;
  width: number;
}

export interface HdlPinSlice {
  name: string;
  start: number;
  end: number; // inclusive; -1 means full width
  isConstant?: 'true' | 'false';
}

export interface HdlPartConnection {
  pin: HdlPinSlice; // formal pin on sub-chip
  wire: HdlPinSlice; // actual wire/pin in parent chip
}

export interface HdlPartAst {
  chipName: string;
  line: number;
  connections: HdlPartConnection[];
}

export interface HdlChipAst {
  name: string;
  inputs: HdlPinDecl[];
  outputs: HdlPinDecl[];
  parts: HdlPartAst[];
  internalWires: HdlPinDecl[];
}

export interface HdlParseResult {
  ok: boolean;
  ast?: HdlChipAst;
  error?: string;
}

export interface HdlPinState {
  name: string;
  width: number;
  value: number; // unsigned masked to width
  signed: number;
  binary: string;
  hex: string;
}

export interface HdlEvalSnapshot {
  ok: boolean;
  error?: string;
  converged: boolean;
  tickCount: number;
  phase: 'eval' | 'tick' | 'tock';
  inputs: HdlPinState[];
  outputs: HdlPinState[];
  internals: HdlPinState[];
}

export interface HdlTestStep {
  lineNumber: number;
  raw: string;
  action: 'set' | 'eval' | 'tick' | 'tock' | 'output';
  pin?: string;
  value?: number;
  expected?: Record<string, number>;
}

export interface HdlTestRowResult {
  stepIndex: number;
  lineNumber: number;
  label: string;
  inputs: Record<string, number>;
  outputs: Record<string, number>;
  expected: Record<string, number>;
  passed: boolean;
  mismatches: string[];
}

export interface HdlTestRunReport {
  ok: boolean;
  error?: string;
  steps: HdlTestStep[];
  rows: HdlTestRowResult[];
  allPassed: boolean;
  passCount: number;
  totalChecks: number;
  lastSnapshot: HdlEvalSnapshot | null;
}

export interface HdlLabPreset {
  id: string;
  title: string;
  badge: string;
  description: string;
  hdl: string;
  testScript: string;
}

function maskForWidth(width: number): number {
  if (width >= 31) return 0x7fffffff;
  return (1 << width) - 1;
}

function toSigned(val: number, width: number): number {
  const m = maskForWidth(width);
  const u = val & m;
  if (width <= 1) return u;
  const signBit = 1 << (width - 1);
  return u & signBit ? u - (1 << width) : u;
}

function fmtPinState(name: string, width: number, rawVal: number): HdlPinState {
  const u = rawVal & maskForWidth(width);
  const hexDigits = Math.max(1, Math.ceil(width / 4));
  return {
    name,
    width,
    value: u,
    signed: toSigned(u, width),
    binary: u.toString(2).padStart(width, '0'),
    hex: '0x' + u.toString(16).toUpperCase().padStart(hexDigits, '0'),
  };
}

function stripComments(src: string): string {
  // Preserve line breaks so line numbers stay aligned
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

function parsePinDeclList(text: string): HdlPinDecl[] {
  const out: HdlPinDecl[] = [];
  for (const part of text.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\[(\d+)\])?$/);
    if (!m) {
      throw new Error(`无效引脚声明 "${trimmed}"`);
    }
    const width = m[2] ? Math.max(1, Math.min(16, Number(m[2]))) : 1;
    out.push({ name: m[1], width });
  }
  return out;
}

function parseSlice(token: string): HdlPinSlice {
  const t = token.trim();
  if (t === 'true') {
    return { name: 'true', start: 0, end: -1, isConstant: 'true' };
  }
  if (t === 'false') {
    return { name: 'false', start: 0, end: -1, isConstant: 'false' };
  }
  const m = t.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\[(\d+)(?:\.\.(\d+))?\])?$/);
  if (!m) {
    throw new Error(`无效总线或引脚连接 "${t}"`);
  }
  if (m[2] !== undefined) {
    const s = Number(m[2]);
    const e = m[3] !== undefined ? Number(m[3]) : s;
    return { name: m[1], start: Math.min(s, e), end: Math.max(s, e) };
  }
  return { name: m[1], start: 0, end: -1 };
}

export function parseHdl(source: string): HdlParseResult {
  try {
    const clean = stripComments(source);
    const chipMatch = clean.match(
      /\bCHIP\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{([\s\S]*)\}/,
    );
    if (!chipMatch) {
      return {
        ok: false,
        error:
          '未找到有效的 CHIP <名称> { IN ...; OUT ...; PARTS: ... } 结构。',
      };
    }
    const name = chipMatch[1];
    const body = chipMatch[2];

    const inMatch = body.match(/\bIN\s+([^;]+);/);
    const outMatch = body.match(/\bOUT\s+([^;]+);/);
    if (!inMatch || !outMatch) {
      return {
        ok: false,
        error: 'CHIP 体必须包含以分号结尾的 IN ...; 与 OUT ...; 声明。',
      };
    }
    const inputs = parsePinDeclList(inMatch[1]);
    const outputs = parsePinDeclList(outMatch[1]);

    const partsIdx = body.search(/\bPARTS\s*:/);
    const parts: HdlPartAst[] = [];
    if (partsIdx >= 0) {
      const partsBody = body.slice(partsIdx).replace(/^\s*PARTS\s*:/, '');
      const stmtRe = /([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*;/g;
      let match: RegExpExecArray | null;
      while ((match = stmtRe.exec(partsBody)) !== null) {
        const chipName = match[1];
        const argStr = match[2];
        const connections: HdlPartConnection[] = [];
        for (const pair of argStr.split(',')) {
          const p = pair.trim();
          if (!p) continue;
          const eq = p.indexOf('=');
          if (eq < 0) {
            throw new Error(`元件 ${chipName} 连接缺少 "="："${p}"`);
          }
          const pin = parseSlice(p.slice(0, eq));
          const wire = parseSlice(p.slice(eq + 1));
          connections.push({ pin, wire });
        }
        const prefix = clean.slice(0, clean.indexOf(match[0]));
        const line = prefix.split('\n').length;
        parts.push({ chipName, line, connections });
      }
    }

    // Collect internal wire declarations with inferred widths
    const ioMap = new Map<string, number>();
    for (const p of inputs) ioMap.set(p.name, p.width);
    for (const p of outputs) ioMap.set(p.name, p.width);

    const internalMap = new Map<string, number>();
    for (const part of parts) {
      const spec = getBuiltinChipSpec(part.chipName);
      for (const conn of part.connections) {
        const w = conn.wire;
        if (w.isConstant) continue;
        if (ioMap.has(w.name)) continue;
        let inferredWidth = 1;
        if (w.end >= 0) {
          inferredWidth = w.end + 1;
        } else if (conn.pin.end >= 0) {
          inferredWidth = conn.pin.end - conn.pin.start + 1;
        } else if (spec) {
          const pinDecl =
            spec.inputs.find((i) => i.name === conn.pin.name) ??
            spec.outputs.find((o) => o.name === conn.pin.name);
          if (pinDecl) inferredWidth = pinDecl.width;
        }
        internalMap.set(
          w.name,
          Math.max(internalMap.get(w.name) ?? 1, inferredWidth),
        );
      }
    }

    const internalWires: HdlPinDecl[] = [...internalMap.entries()].map(
      ([wName, width]) => ({ name: wName, width }),
    );

    return {
      ok: true,
      ast: { name, inputs, outputs, parts, internalWires },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ── Built-In Primitive & Standard Nand2Tetris Chip Library ───────────────────

interface BuiltinChipSpec {
  name: string;
  inputs: HdlPinDecl[];
  outputs: HdlPinDecl[];
  clocked?: boolean;
  eval: (
    inputs: Record<string, number>,
    state: Record<string, number>,
  ) => Record<string, number>;
  tick?: (
    inputs: Record<string, number>,
    state: Record<string, number>,
  ) => void;
  tock?: (state: Record<string, number>) => void;
}

function evalHackAluCore(
  xRaw: number,
  yRaw: number,
  zx: number,
  nx: number,
  zy: number,
  ny: number,
  f: number,
  no: number,
): { out: number; zr: number; ng: number } {
  let x = zx ? 0 : xRaw & 0xffff;
  if (nx) x = ~x & 0xffff;
  let y = zy ? 0 : yRaw & 0xffff;
  if (ny) y = ~y & 0xffff;
  let out = f ? (x + y) & 0xffff : x & y & 0xffff;
  if (no) out = ~out & 0xffff;
  const zr = out === 0 ? 1 : 0;
  const ng = (out & 0x8000) !== 0 ? 1 : 0;
  return { out, zr, ng };
}

const BUILTIN_CHIPS: Record<string, BuiltinChipSpec> = {
  Nand: {
    name: 'Nand',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
    ],
    outputs: [{ name: 'out', width: 1 }],
    eval: (i) => ({ out: i.a & 1 && i.b & 1 ? 0 : 1 }),
  },
  Nand16: {
    name: 'Nand16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    eval: (i) => ({ out: ~(i.a & i.b) & 0xffff }),
  },
  Not: {
    name: 'Not',
    inputs: [{ name: 'in', width: 1 }],
    outputs: [{ name: 'out', width: 1 }],
    eval: (i) => ({ out: (i.in & 1) ^ 1 }),
  },
  Not16: {
    name: 'Not16',
    inputs: [{ name: 'in', width: 16 }],
    outputs: [{ name: 'out', width: 16 }],
    eval: (i) => ({ out: ~i.in & 0xffff }),
  },
  And: {
    name: 'And',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
    ],
    outputs: [{ name: 'out', width: 1 }],
    eval: (i) => ({ out: i.a & i.b & 1 }),
  },
  And16: {
    name: 'And16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    eval: (i) => ({ out: i.a & i.b & 0xffff }),
  },
  Or: {
    name: 'Or',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
    ],
    outputs: [{ name: 'out', width: 1 }],
    eval: (i) => ({ out: (i.a | i.b) & 1 }),
  },
  Or16: {
    name: 'Or16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    eval: (i) => ({ out: (i.a | i.b) & 0xffff }),
  },
  Or8Way: {
    name: 'Or8Way',
    inputs: [{ name: 'in', width: 8 }],
    outputs: [{ name: 'out', width: 1 }],
    eval: (i) => ({ out: (i.in & 0xff) !== 0 ? 1 : 0 }),
  },
  Xor: {
    name: 'Xor',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
    ],
    outputs: [{ name: 'out', width: 1 }],
    eval: (i) => ({ out: (i.a ^ i.b) & 1 }),
  },
  Xor16: {
    name: 'Xor16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    eval: (i) => ({ out: (i.a ^ i.b) & 0xffff }),
  },
  Mux: {
    name: 'Mux',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
      { name: 'sel', width: 1 },
    ],
    outputs: [{ name: 'out', width: 1 }],
    eval: (i) => ({ out: (i.sel & 1 ? i.b : i.a) & 1 }),
  },
  Mux16: {
    name: 'Mux16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
      { name: 'sel', width: 1 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    eval: (i) => ({ out: (i.sel & 1 ? i.b : i.a) & 0xffff }),
  },
  Mux4Way16: {
    name: 'Mux4Way16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
      { name: 'c', width: 16 },
      { name: 'd', width: 16 },
      { name: 'sel', width: 2 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    eval: (i) => {
      const s = i.sel & 3;
      return { out: ([i.a, i.b, i.c, i.d][s] ?? 0) & 0xffff };
    },
  },
  Mux8Way16: {
    name: 'Mux8Way16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
      { name: 'c', width: 16 },
      { name: 'd', width: 16 },
      { name: 'e', width: 16 },
      { name: 'f', width: 16 },
      { name: 'g', width: 16 },
      { name: 'h', width: 16 },
      { name: 'sel', width: 3 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    eval: (i) => {
      const s = i.sel & 7;
      return {
        out: ([i.a, i.b, i.c, i.d, i.e, i.f, i.g, i.h][s] ?? 0) & 0xffff,
      };
    },
  },
  DMux: {
    name: 'DMux',
    inputs: [
      { name: 'in', width: 1 },
      { name: 'sel', width: 1 },
    ],
    outputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
    ],
    eval: (i) => ({
      a: i.sel & 1 ? 0 : i.in & 1,
      b: i.sel & 1 ? i.in & 1 : 0,
    }),
  },
  HalfAdder: {
    name: 'HalfAdder',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
    ],
    outputs: [
      { name: 'sum', width: 1 },
      { name: 'carry', width: 1 },
    ],
    eval: (i) => ({
      sum: (i.a ^ i.b) & 1,
      carry: i.a & i.b & 1,
    }),
  },
  FullAdder: {
    name: 'FullAdder',
    inputs: [
      { name: 'a', width: 1 },
      { name: 'b', width: 1 },
      { name: 'c', width: 1 },
    ],
    outputs: [
      { name: 'sum', width: 1 },
      { name: 'carry', width: 1 },
    ],
    eval: (i) => {
      const s = (i.a & 1) + (i.b & 1) + (i.c & 1);
      return { sum: s & 1, carry: s >= 2 ? 1 : 0 };
    },
  },
  Add16: {
    name: 'Add16',
    inputs: [
      { name: 'a', width: 16 },
      { name: 'b', width: 16 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    eval: (i) => ({ out: (i.a + i.b) & 0xffff }),
  },
  Inc16: {
    name: 'Inc16',
    inputs: [{ name: 'in', width: 16 }],
    outputs: [{ name: 'out', width: 16 }],
    eval: (i) => ({ out: (i.in + 1) & 0xffff }),
  },
  ShiftLeft: {
    name: 'ShiftLeft',
    inputs: [{ name: 'in', width: 16 }],
    outputs: [{ name: 'out', width: 16 }],
    eval: (i) => ({ out: (i.in << 1) & 0xffff }),
  },
  ShiftRight: {
    name: 'ShiftRight',
    inputs: [{ name: 'in', width: 16 }],
    outputs: [{ name: 'out', width: 16 }],
    eval: (i) => {
      // Arithmetic shift right preserves MSB sign bit
      const sign = i.in & 0x8000;
      return { out: (((i.in & 0xffff) >>> 1) | sign) & 0xffff };
    },
  },
  ALU: {
    name: 'ALU',
    inputs: [
      { name: 'x', width: 16 },
      { name: 'y', width: 16 },
      { name: 'zx', width: 1 },
      { name: 'nx', width: 1 },
      { name: 'zy', width: 1 },
      { name: 'ny', width: 1 },
      { name: 'f', width: 1 },
      { name: 'no', width: 1 },
    ],
    outputs: [
      { name: 'out', width: 16 },
      { name: 'zr', width: 1 },
      { name: 'ng', width: 1 },
    ],
    eval: (i) => evalHackAluCore(i.x, i.y, i.zx, i.nx, i.zy, i.ny, i.f, i.no),
  },
  DFF: {
    name: 'DFF',
    clocked: true,
    inputs: [{ name: 'in', width: 1 }],
    outputs: [{ name: 'out', width: 1 }],
    eval: (_i, s) => ({ out: (s.q ?? 0) & 1 }),
    tick: (i, s) => {
      s.nextQ = i.in & 1;
    },
    tock: (s) => {
      s.q = (s.nextQ ?? s.q ?? 0) & 1;
    },
  },
  Bit: {
    name: 'Bit',
    clocked: true,
    inputs: [
      { name: 'in', width: 1 },
      { name: 'load', width: 1 },
    ],
    outputs: [{ name: 'out', width: 1 }],
    eval: (_i, s) => ({ out: (s.q ?? 0) & 1 }),
    tick: (i, s) => {
      s.nextQ = i.load & 1 ? i.in & 1 : (s.q ?? 0) & 1;
    },
    tock: (s) => {
      s.q = (s.nextQ ?? s.q ?? 0) & 1;
    },
  },
  Register: {
    name: 'Register',
    clocked: true,
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    eval: (_i, s) => ({ out: (s.q ?? 0) & 0xffff }),
    tick: (i, s) => {
      s.nextQ = i.load & 1 ? i.in & 0xffff : (s.q ?? 0) & 0xffff;
    },
    tock: (s) => {
      s.q = (s.nextQ ?? s.q ?? 0) & 0xffff;
    },
  },
  PC: {
    name: 'PC',
    clocked: true,
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
      { name: 'inc', width: 1 },
      { name: 'reset', width: 1 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    eval: (_i, s) => ({ out: (s.q ?? 0) & 0xffff }),
    tick: (i, s) => {
      const cur = (s.q ?? 0) & 0xffff;
      if (i.reset & 1) s.nextQ = 0;
      else if (i.load & 1) s.nextQ = i.in & 0xffff;
      else if (i.inc & 1) s.nextQ = (cur + 1) & 0xffff;
      else s.nextQ = cur;
    },
    tock: (s) => {
      s.q = (s.nextQ ?? s.q ?? 0) & 0xffff;
    },
  },
  RAM8: {
    name: 'RAM8',
    clocked: true,
    inputs: [
      { name: 'in', width: 16 },
      { name: 'load', width: 1 },
      { name: 'address', width: 3 },
    ],
    outputs: [{ name: 'out', width: 16 }],
    eval: (i, s) => {
      const addr = i.address & 7;
      return { out: (s[`m${addr}`] ?? 0) & 0xffff };
    },
    tick: (i, s) => {
      const addr = i.address & 7;
      s.nextAddr = addr;
      s.nextLoad = i.load & 1;
      s.nextVal = i.in & 0xffff;
    },
    tock: (s) => {
      if (s.nextLoad) {
        s[`m${s.nextAddr ?? 0}`] = (s.nextVal ?? 0) & 0xffff;
      }
    },
  },
};

export function getBuiltinChipSpec(name: string): BuiltinChipSpec | undefined {
  return BUILTIN_CHIPS[name];
}

export function listBuiltinChipNames(): string[] {
  return Object.keys(BUILTIN_CHIPS);
}

// ── Hierarchical HDL Runtime Instance ────────────────────────────────────────

interface RuntimeChipNode {
  kind: 'builtin' | 'composite';
  chipName: string;
  builtin?: BuiltinChipSpec;
  ast?: HdlChipAst;
  state: Record<string, number>;
  wires: Record<string, number>;
  children: RuntimeChipNode[];
}

function readSlice(
  wires: Record<string, number>,
  slice: HdlPinSlice,
  targetWidth: number,
): number {
  if (slice.isConstant === 'true') return maskForWidth(targetWidth);
  if (slice.isConstant === 'false') return 0;
  const raw = wires[slice.name] ?? 0;
  if (slice.end < 0) return raw & maskForWidth(targetWidth);
  const len = slice.end - slice.start + 1;
  return (raw >>> slice.start) & maskForWidth(len);
}

function writeSlice(
  wires: Record<string, number>,
  slice: HdlPinSlice,
  val: number,
  sourceWidth: number,
) {
  if (slice.isConstant) return;
  if (slice.end < 0) {
    wires[slice.name] = val & maskForWidth(sourceWidth);
    return;
  }
  const len = slice.end - slice.start + 1;
  const mask = maskForWidth(len) << slice.start;
  const cur = wires[slice.name] ?? 0;
  wires[slice.name] =
    (cur & ~mask) | ((val & maskForWidth(len)) << slice.start);
}

function buildRuntimeNode(
  chipName: string,
  astOverride: HdlChipAst | null,
  customChips: Record<string, HdlChipAst>,
  depth = 0,
): RuntimeChipNode {
  if (depth > 16) {
    throw new Error(`芯片嵌套过深或存在循环引用：${chipName}`);
  }
  const ast = astOverride ?? customChips[chipName];
  if (ast) {
    const children = ast.parts.map((part) => {
      // Avoid self-recursion if custom chip overrides a builtin of same name
      const childCustom =
        part.chipName === chipName
          ? { ...customChips, [chipName]: undefined as unknown as HdlChipAst }
          : customChips;
      return buildRuntimeNode(part.chipName, null, childCustom, depth + 1);
    });
    return {
      kind: 'composite',
      chipName: ast.name,
      ast,
      state: {},
      wires: {},
      children,
    };
  }
  const builtin = BUILTIN_CHIPS[chipName];
  if (!builtin) {
    throw new Error(`未知芯片 "${chipName}"：请检查拼写或先将该芯片封装入库。`);
  }
  return {
    kind: 'builtin',
    chipName,
    builtin,
    state: {},
    wires: {},
    children: [],
  };
}

function getPinMeta(
  node: RuntimeChipNode,
  pinName: string,
): { dir: 'in' | 'out'; width: number } | null {
  const ins = node.kind === 'builtin' ? node.builtin!.inputs : node.ast!.inputs;
  const outs =
    node.kind === 'builtin' ? node.builtin!.outputs : node.ast!.outputs;
  const foundIn = ins.find((p) => p.name === pinName);
  if (foundIn) return { dir: 'in', width: foundIn.width };
  const foundOut = outs.find((p) => p.name === pinName);
  if (foundOut) return { dir: 'out', width: foundOut.width };
  return null;
}

function evalRuntimeNode(
  node: RuntimeChipNode,
  inputValues: Record<string, number>,
): { outputs: Record<string, number>; converged: boolean } {
  if (node.kind === 'builtin') {
    const out = node.builtin!.eval(inputValues, node.state);
    return { outputs: out, converged: true };
  }
  const ast = node.ast!;
  for (const inp of ast.inputs) {
    node.wires[inp.name] =
      (inputValues[inp.name] ?? 0) & maskForWidth(inp.width);
  }
  let converged = false;
  for (let iter = 0; iter < 24; iter++) {
    let changed = false;
    for (let i = 0; i < ast.parts.length; i++) {
      const part = ast.parts[i];
      const child = node.children[i];
      const childIn: Record<string, number> = {};
      for (const conn of part.connections) {
        const meta = getPinMeta(child, conn.pin.name);
        if (!meta) {
          throw new Error(
            `芯片 ${part.chipName} 不存在引脚 "${conn.pin.name}"`,
          );
        }
        if (meta.dir === 'in') {
          const val = readSlice(node.wires, conn.wire, meta.width);
          if (conn.pin.end >= 0) {
            const len = conn.pin.end - conn.pin.start + 1;
            const mask = maskForWidth(len) << conn.pin.start;
            childIn[conn.pin.name] =
              ((childIn[conn.pin.name] ?? 0) & ~mask) |
              ((val & maskForWidth(len)) << conn.pin.start);
          } else {
            childIn[conn.pin.name] = val;
          }
        }
      }
      const res = evalRuntimeNode(child, childIn);
      for (const conn of part.connections) {
        const meta = getPinMeta(child, conn.pin.name);
        if (meta && meta.dir === 'out') {
          let outVal = res.outputs[conn.pin.name] ?? 0;
          let width = meta.width;
          if (conn.pin.end >= 0) {
            width = conn.pin.end - conn.pin.start + 1;
            outVal = (outVal >>> conn.pin.start) & maskForWidth(width);
          }
          const prev = node.wires[conn.wire.name] ?? 0;
          writeSlice(node.wires, conn.wire, outVal, width);
          if ((node.wires[conn.wire.name] ?? 0) !== prev) {
            changed = true;
          }
        }
      }
    }
    if (!changed) {
      converged = true;
      break;
    }
  }
  const outputs: Record<string, number> = {};
  for (const o of ast.outputs) {
    outputs[o.name] = (node.wires[o.name] ?? 0) & maskForWidth(o.width);
  }
  return { outputs, converged };
}

function tickRuntimeNode(
  node: RuntimeChipNode,
  inputValues: Record<string, number>,
) {
  if (node.kind === 'builtin') {
    node.builtin!.tick?.(inputValues, node.state);
    return;
  }
  evalRuntimeNode(node, inputValues);
  const ast = node.ast!;
  for (let i = 0; i < ast.parts.length; i++) {
    const part = ast.parts[i];
    const child = node.children[i];
    const childIn: Record<string, number> = {};
    for (const conn of part.connections) {
      const meta = getPinMeta(child, conn.pin.name);
      if (meta && meta.dir === 'in') {
        const val = readSlice(node.wires, conn.wire, meta.width);
        if (conn.pin.end >= 0) {
          const len = conn.pin.end - conn.pin.start + 1;
          const mask = maskForWidth(len) << conn.pin.start;
          childIn[conn.pin.name] =
            ((childIn[conn.pin.name] ?? 0) & ~mask) |
            ((val & maskForWidth(len)) << conn.pin.start);
        } else {
          childIn[conn.pin.name] = val;
        }
      }
    }
    tickRuntimeNode(child, childIn);
  }
}

function tockRuntimeNode(node: RuntimeChipNode) {
  if (node.kind === 'builtin') {
    node.builtin!.tock?.(node.state);
    return;
  }
  for (const child of node.children) {
    tockRuntimeNode(child);
  }
}

export class HdlSimulatorSession {
  public readonly ast: HdlChipAst;
  private root: RuntimeChipNode;
  private inputMap: Record<string, number> = {};
  private tickCount = 0;

  constructor(ast: HdlChipAst, customChips: Record<string, HdlChipAst> = {}) {
    this.ast = ast;
    this.root = buildRuntimeNode(ast.name, ast, customChips);
    for (const inp of ast.inputs) {
      this.inputMap[inp.name] = 0;
    }
  }

  public setInput(pin: string, value: number) {
    const decl = this.ast.inputs.find((i) => i.name === pin);
    if (!decl) return;
    this.inputMap[pin] = value & maskForWidth(decl.width);
  }

  public getInputs(): Record<string, number> {
    return { ...this.inputMap };
  }

  public eval(phase: 'eval' | 'tick' | 'tock' = 'eval'): HdlEvalSnapshot {
    try {
      const { converged } = evalRuntimeNode(this.root, this.inputMap);
      return {
        ok: true,
        converged,
        tickCount: this.tickCount,
        phase,
        inputs: this.ast.inputs.map((p) =>
          fmtPinState(p.name, p.width, this.inputMap[p.name] ?? 0),
        ),
        outputs: this.ast.outputs.map((p) =>
          fmtPinState(p.name, p.width, this.root.wires[p.name] ?? 0),
        ),
        internals: this.ast.internalWires.map((p) =>
          fmtPinState(p.name, p.width, this.root.wires[p.name] ?? 0),
        ),
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        converged: false,
        tickCount: this.tickCount,
        phase,
        inputs: [],
        outputs: [],
        internals: [],
      };
    }
  }

  public tick(): HdlEvalSnapshot {
    tickRuntimeNode(this.root, this.inputMap);
    return this.eval('tick');
  }

  public tock(): HdlEvalSnapshot {
    tockRuntimeNode(this.root);
    this.tickCount += 1;
    return this.eval('tock');
  }
}

// ── Test Script Parser & Step-by-Step Verification Runner ────────────────────

function parseNumLiteral(raw: string): number {
  const s = raw.trim();
  if (s.startsWith('%B') || s.startsWith('0b')) {
    return parseInt(s.slice(2), 2);
  }
  if (s.startsWith('%X') || s.startsWith('0x')) {
    return parseInt(s.slice(2), 16);
  }
  return Number(s);
}

export function parseHdlTestScript(script: string): HdlTestStep[] {
  const steps: HdlTestStep[] = [];
  const lines = script.split(/\r?\n/);
  lines.forEach((rawLine, idx) => {
    const clean = rawLine.replace(/\/\/.*$/, '').trim();
    if (!clean) return;
    const lineNumber = idx + 1;
    // Allow comma-separated commands on one line, ending optionally with ;
    const pieces = clean
      .replace(/;$/, '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    for (const p of pieces) {
      const setM = p.match(/^set\s+([A-Za-z_][A-Za-z0-9_]*)\s+([^\s,;]+)$/i);
      if (setM) {
        steps.push({
          lineNumber,
          raw: p,
          action: 'set',
          pin: setM[1],
          value: parseNumLiteral(setM[2]),
        });
        continue;
      }
      if (/^eval$/i.test(p)) {
        steps.push({ lineNumber, raw: p, action: 'eval' });
        continue;
      }
      if (/^tick$/i.test(p)) {
        steps.push({ lineNumber, raw: p, action: 'tick' });
        continue;
      }
      if (/^tock$/i.test(p)) {
        steps.push({ lineNumber, raw: p, action: 'tock' });
        continue;
      }
      const expM = p.match(/^expect\s+(.+)$/i);
      if (expM) {
        const expected: Record<string, number> = {};
        for (const kv of expM[1].split(/\s+/)) {
          const eq = kv.indexOf('=');
          if (eq > 0) {
            expected[kv.slice(0, eq)] = parseNumLiteral(kv.slice(eq + 1));
          }
        }
        steps.push({ lineNumber, raw: p, action: 'output', expected });
        continue;
      }
      if (/^output$/i.test(p)) {
        steps.push({ lineNumber, raw: p, action: 'output', expected: {} });
      }
    }
  });
  return steps;
}

export function runHdlTestScript(
  hdlSource: string,
  testScript: string,
  customChips: Record<string, HdlChipAst> = {},
  maxSteps?: number,
): HdlTestRunReport {
  const parsed = parseHdl(hdlSource);
  if (!parsed.ok || !parsed.ast) {
    return {
      ok: false,
      error: parsed.error,
      steps: [],
      rows: [],
      allPassed: false,
      passCount: 0,
      totalChecks: 0,
      lastSnapshot: null,
    };
  }
  const steps = parseHdlTestScript(testScript);
  let session: HdlSimulatorSession;
  try {
    session = new HdlSimulatorSession(parsed.ast, customChips);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      steps,
      rows: [],
      allPassed: false,
      passCount: 0,
      totalChecks: 0,
      lastSnapshot: null,
    };
  }

  const limit =
    maxSteps === undefined ? steps.length : Math.min(maxSteps, steps.length);
  const rows: HdlTestRowResult[] = [];
  let snap: HdlEvalSnapshot = session.eval();

  for (let i = 0; i < limit; i++) {
    const st = steps[i];
    if (st.action === 'set' && st.pin !== undefined && st.value !== undefined) {
      session.setInput(st.pin, st.value);
    } else if (st.action === 'eval') {
      snap = session.eval('eval');
    } else if (st.action === 'tick') {
      snap = session.tick();
    } else if (st.action === 'tock') {
      snap = session.tock();
    } else if (st.action === 'output') {
      snap = session.eval(snap.phase);
      const inputsRec: Record<string, number> = {};
      const outputsRec: Record<string, number> = {};
      for (const p of snap.inputs) inputsRec[p.name] = p.signed;
      for (const p of snap.outputs) outputsRec[p.name] = p.signed;
      const expected = st.expected ?? {};
      const mismatches: string[] = [];
      for (const [k, expVal] of Object.entries(expected)) {
        const decl = parsed.ast.outputs.find((o) => o.name === k);
        const actualObj = snap.outputs.find((o) => o.name === k);
        if (!actualObj || !decl) {
          mismatches.push(`未知输出 ${k}`);
          continue;
        }
        const expMasked = expVal & maskForWidth(decl.width);
        if (actualObj.value !== expMasked) {
          mismatches.push(
            `${k}: 实际 ${actualObj.signed} ≠ 期望 ${toSigned(expMasked, decl.width)}`,
          );
        }
      }
      rows.push({
        stepIndex: i,
        lineNumber: st.lineNumber,
        label: `T${snap.tickCount}${snap.phase === 'tick' ? '+' : ''}`,
        inputs: inputsRec,
        outputs: outputsRec,
        expected,
        passed: mismatches.length === 0,
        mismatches,
      });
    }
  }

  const passCount = rows.filter((r) => r.passed).length;
  return {
    ok: true,
    steps,
    rows,
    allPassed: rows.length > 0 && passCount === rows.length,
    passCount,
    totalChecks: rows.length,
    lastSnapshot: snap,
  };
}

// ── Bidirectional Visual Circuit ↔ HDL Conversion ────────────────────────────

const VISUAL_TO_HDL_NAME: Partial<Record<LogicGateKind, string>> = {
  AND: 'And',
  OR: 'Or',
  NOT: 'Not',
  NAND: 'Nand',
  XOR: 'Xor',
  MUX2: 'Mux',
  HALF_ADDER: 'HalfAdder',
  FULL_ADDER: 'FullAdder',
  DFF: 'DFF',
};

function sanitizeIdent(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_]/g, '');
  if (!cleaned || /^[0-9]/.test(cleaned)) return fallback;
  return cleaned;
}

/**
 * Exports a visual LogicCircuit from LogicGateLab into clean, runnable HDL netlist source.
 */
export function logicCircuitToHdl(circuit: LogicCircuit): string {
  const chipName = sanitizeIdent(
    circuit.id.replace(/(^|[-_])([a-z])/g, (_, __, c: string) =>
      c.toUpperCase(),
    ),
    'CustomChip',
  );
  const inputs = circuit.nodes.filter(
    (n) => n.kind === 'INPUT' || n.kind === 'CLOCK',
  );
  const outputs = circuit.nodes.filter((n) => n.kind === 'OUTPUT');
  const gates = circuit.nodes.filter(
    (n) => n.kind !== 'INPUT' && n.kind !== 'CLOCK' && n.kind !== 'OUTPUT',
  );

  const wireNames = new Map<string, string>();
  inputs.forEach((n, i) =>
    wireNames.set(`${n.id}:out`, sanitizeIdent(n.label, `in${i}`)),
  );
  const outputMap = new Map<string, string>();
  outputs.forEach((n, i) => {
    const outPin = sanitizeIdent(n.label, `out${i}`);
    const driver = circuit.wires.find((w) => w.toNodeId === n.id);
    if (driver) {
      outputMap.set(`${driver.fromNodeId}:${driver.fromPort}`, outPin);
    }
  });

  let wIdx = 1;
  for (const g of gates) {
    for (const w of circuit.wires.filter((cw) => cw.fromNodeId === g.id)) {
      const key = `${w.fromNodeId}:${w.fromPort}`;
      if (!wireNames.has(key)) {
        wireNames.set(key, outputMap.get(key) ?? `w${wIdx++}`);
      }
    }
  }

  const lines: string[] = [
    `// 由 Seamind 原理图自动导出：${circuit.name}`,
    `CHIP ${chipName} {`,
    `    IN ${inputs.map((n, i) => sanitizeIdent(n.label, `in${i}`)).join(', ') || 'a'};`,
    `    OUT ${outputs.map((n, i) => sanitizeIdent(n.label, `out${i}`)).join(', ') || 'out'};`,
    `    PARTS:`,
  ];

  const pinRename: Record<string, Record<string, string>> = {
    NOT: { a: 'in', out: 'out' },
    MUX2: { a: 'a', b: 'b', sel: 'sel', out: 'out' },
    HALF_ADDER: { a: 'a', b: 'b', sum: 'sum', carry: 'carry' },
    FULL_ADDER: { a: 'a', b: 'b', cin: 'c', sum: 'sum', cout: 'carry' },
    DFF: { d: 'in', q: 'out' },
  };

  for (const g of gates) {
    const hdlKind = VISUAL_TO_HDL_NAME[g.kind] ?? 'Nand';
    const inWires = circuit.wires.filter((w) => w.toNodeId === g.id);
    const outWires = circuit.wires.filter((w) => w.fromNodeId === g.id);
    const conns: string[] = [];
    const seenPins = new Set<string>();

    for (const w of inWires) {
      const formal = pinRename[g.kind]?.[w.toPort] ?? w.toPort;
      if (seenPins.has(formal)) continue;
      seenPins.add(formal);
      const srcWire = wireNames.get(`${w.fromNodeId}:${w.fromPort}`) ?? 'false';
      conns.push(`${formal}=${srcWire}`);
    }
    for (const w of outWires) {
      const formal = pinRename[g.kind]?.[w.fromPort] ?? w.fromPort;
      if (seenPins.has(formal)) continue;
      seenPins.add(formal);
      const dstWire =
        outputMap.get(`${w.fromNodeId}:${w.fromPort}`) ??
        wireNames.get(`${w.fromNodeId}:${w.fromPort}`) ??
        `w${wIdx++}`;
      conns.push(`${formal}=${dstWire}`);
    }
    if (conns.length > 0) {
      lines.push(`    ${hdlKind}(${conns.join(', ')});`);
    }
  }

  lines.push('}');
  return lines.join('\n');
}

/**
 * Generates an auto-laid-out LogicCircuit preview from a 1-bit combinational HDL chip AST
 * so users can inspect HDL topology visually on the Manhattan PCB canvas.
 */
export function hdlAstToVisualCircuit(ast: HdlChipAst): LogicCircuit {
  const nodes: LogicNode[] = [];
  const wires: LogicWire[] = [];
  const driverOfWire = new Map<string, { nodeId: string; portId: string }>();

  // Column 0: Inputs
  ast.inputs.forEach((inp, idx) => {
    const id = `hdl_in_${inp.name}`;
    nodes.push({
      id,
      kind: 'INPUT',
      label: inp.width > 1 ? `${inp.name}[${inp.width}]` : inp.name,
      x: 24,
      y: 44 + idx * 62,
      state: 0,
      prevClk: 0,
    });
    driverOfWire.set(inp.name, { nodeId: id, portId: 'out' });
  });

  const hdlToVisualKind: Record<string, LogicGateKind> = {
    Nand: 'NAND',
    Not: 'NOT',
    And: 'AND',
    Or: 'OR',
    Xor: 'XOR',
    Mux: 'MUX2',
    HalfAdder: 'HALF_ADDER',
    FullAdder: 'FULL_ADDER',
    DFF: 'DFF',
    Bit: 'DFF',
  };

  // Middle columns: Parts (layered in 2-column grid for clean readability)
  const partNodes: Array<{
    id: string;
    part: HdlPartAst;
    kind: LogicGateKind;
  }> = [];
  ast.parts.forEach((part, idx) => {
    const kind = hdlToVisualKind[part.chipName] ?? 'MUX2';
    const id = `hdl_p_${idx}`;
    const col = Math.floor(idx / 3);
    const row = idx % 3;
    nodes.push({
      id,
      kind,
      label: part.chipName,
      x: 170 + col * 146,
      y: 44 + row * 82,
      state: 0,
      prevClk: 0,
    });
    partNodes.push({ id, part, kind });

    // Register outputs driven by this part
    const spec = BUILTIN_CHIPS[part.chipName];
    for (const conn of part.connections) {
      const isOut = spec
        ? spec.outputs.some((o) => o.name === conn.pin.name)
        : conn.pin.name === 'out' ||
          conn.pin.name === 'sum' ||
          conn.pin.name === 'carry';
      if (isOut && !conn.wire.isConstant) {
        const portId =
          kind === 'HALF_ADDER'
            ? conn.pin.name
            : kind === 'FULL_ADDER'
              ? conn.pin.name === 'carry'
                ? 'cout'
                : 'sum'
              : kind === 'DFF'
                ? 'q'
                : 'out';
        driverOfWire.set(conn.wire.name, { nodeId: id, portId });
      }
    }
  });

  // Connect part inputs
  partNodes.forEach(({ id, part, kind }) => {
    const spec = BUILTIN_CHIPS[part.chipName];
    for (const conn of part.connections) {
      const isIn = spec
        ? spec.inputs.some((i) => i.name === conn.pin.name)
        : conn.pin.name !== 'out' &&
          conn.pin.name !== 'sum' &&
          conn.pin.name !== 'carry';
      if (!isIn || conn.wire.isConstant) continue;
      const drv = driverOfWire.get(conn.wire.name);
      if (!drv) continue;
      const toPort =
        kind === 'NOT'
          ? 'a'
          : kind === 'FULL_ADDER' && conn.pin.name === 'c'
            ? 'cin'
            : kind === 'DFF'
              ? 'd'
              : conn.pin.name;
      wires.push({
        id: `${drv.nodeId}.${drv.portId}->${id}.${toPort}`,
        fromNodeId: drv.nodeId,
        fromPort: drv.portId,
        toNodeId: id,
        toPort,
      });
    }
  });

  // Right column: Outputs
  const maxColX = 170 + Math.max(1, Math.ceil(ast.parts.length / 3)) * 146 + 24;
  ast.outputs.forEach((out, idx) => {
    const id = `hdl_out_${out.name}`;
    nodes.push({
      id,
      kind: 'OUTPUT',
      label: out.width > 1 ? `${out.name}[${out.width}]` : out.name,
      x: maxColX,
      y: 62 + idx * 66,
      state: 0,
      prevClk: 0,
    });
    const drv = driverOfWire.get(out.name);
    if (drv) {
      wires.push({
        id: `${drv.nodeId}.${drv.portId}->${id}.in`,
        fromNodeId: drv.nodeId,
        fromPort: drv.portId,
        toNodeId: id,
        toPort: 'in',
      });
    }
  });

  return {
    id: `hdl-${ast.name.toLowerCase()}`,
    name: `HDL 综合原理图 · ${ast.name}`,
    description: `由 ${ast.parts.length} 个子芯片网表实时综合生成`,
    nodes,
    wires,
    tickCount: 0,
  };
}

// ── Original MIT-Safe Curriculum HDL Presets & Verification Scripts ──────────

export const HDL_LAB_PRESETS: ReadonlyArray<HdlLabPreset> = [
  {
    id: 'xor-from-nand',
    title: '01 · 仅用 Nand 搭 Xor',
    badge: '1-bit · 完备门',
    description:
      'Nand2Tetris 第一课：仅用 4 个 Nand 门合成异或门，右侧脚本自动穷举验证 4 组输入。',
    hdl: `// 仅用 4 个 Nand 门构造异或门 (Xor)
CHIP XorFromNand {
    IN a, b;
    OUT out;
    PARTS:
    Nand(a=a, b=b, out=nab);
    Nand(a=a, b=nab, out=left);
    Nand(a=nab, b=b, out=right);
    Nand(a=left, b=right, out=out);
}`,
    testScript: `// Xor 自动验真脚本 (set / eval / expect)
set a 0, set b 0, eval, expect out=0;
set a 0, set b 1, eval, expect out=1;
set a 1, set b 0, eval, expect out=1;
set a 1, set b 1, eval, expect out=0;`,
  },
  {
    id: 'mux-selector',
    title: '02 · 二选一 Mux 门级合成',
    badge: '1-bit · 选择器',
    description:
      '用 Not、And、Or 搭建数据选择器：sel=0 输出 a，sel=1 输出 b，可观察内部引脚 nsel / wa / wb。',
    hdl: `CHIP MuxGate {
    IN a, b, sel;
    OUT out;
    PARTS:
    Not(in=sel, out=nsel);
    And(a=a, b=nsel, out=wa);
    And(a=b, b=sel, out=wb);
    Or(a=wa, b=wb, out=out);
}`,
    testScript: `set a 0, set b 1, set sel 0, eval, expect out=0;
set a 0, set b 1, set sel 1, eval, expect out=1;
set a 1, set b 0, set sel 0, eval, expect out=1;
set a 1, set b 0, set sel 1, eval, expect out=0;`,
  },
  {
    id: 'full-adder-hdl',
    title: '03 · 全加器层级封装',
    badge: '1-bit · 层次抽象',
    description:
      '用两个已封装的 HalfAdder 与一个 Or 门搭建 FullAdder，演示自底向上的硬件模块化抽象。',
    hdl: `CHIP FullAdderChip {
    IN a, b, c;
    OUT sum, carry;
    PARTS:
    HalfAdder(a=a, b=b, sum=s1, carry=c1);
    HalfAdder(a=s1, b=c, sum=sum, carry=c2);
    Or(a=c1, b=c2, out=carry);
}`,
    testScript: `set a 0, set b 0, set c 0, eval, expect sum=0 carry=0;
set a 0, set b 1, set c 1, eval, expect sum=0 carry=1;
set a 1, set b 0, set c 1, eval, expect sum=0 carry=1;
set a 1, set b 1, set c 0, eval, expect sum=0 carry=1;
set a 1, set b 1, set c 1, eval, expect sum=1 carry=1;`,
  },
  {
    id: 'hack-alu-16',
    title: '04 · 16 位 Hack ALU (6 控制位)',
    badge: '16-bit · 核心算术',
    description:
      '用 Mux16 / Not16 / And16 / Add16 纯门级拼接 16 位 Hack ALU：仅靠 zx/nx/zy/ny/f/no 六位控制码实现 18 种运算！',
    hdl: `// 16 位 Hack ALU：6 个控制位驱动 18 种运算 + 零/负标志位
CHIP HackAlu {
    IN x[16], y[16], zx, nx, zy, ny, f, no;
    OUT out[16], zr, ng;
    PARTS:
    // 1. x 通道清零与按位取反
    Mux16(a=x, b=false, sel=zx, out=x1);
    Not16(in=x1, out=notx1);
    Mux16(a=x1, b=notx1, sel=nx, out=x2);

    // 2. y 通道清零与按位取反
    Mux16(a=y, b=false, sel=zy, out=y1);
    Not16(in=y1, out=noty1);
    Mux16(a=y1, b=noty1, sel=ny, out=y2);

    // 3. f=1 执行补码加法，f=0 执行按位与
    Add16(a=x2, b=y2, out=sumxy);
    And16(a=x2, b=y2, out=andxy);
    Mux16(a=andxy, b=sumxy, sel=f, out=fout);

    // 4. 输出取反与标志位 (zr: 全0, ng: 符号位 bit15)
    Not16(in=fout, out=nfout);
    Mux16(a=fout, b=nfout, sel=no, out=out, out[0..7]=low8, out[8..15]=high8, out[15]=ng);
    Or8Way(in=low8, out=orLow);
    Or8Way(in=high8, out=orHigh);
    Or(a=orLow, b=orHigh, out=anyOne);
    Not(in=anyOne, out=zr);
}`,
    testScript: `// 分别测试 0, 1, -1, x+y, x-y, x&y, x|y
set x 12, set y 5, set zx 1, set nx 0, set zy 1, set ny 0, set f 1, set no 0, eval, expect out=0 zr=1 ng=0;
set x 12, set y 5, set zx 1, set nx 1, set zy 1, set ny 1, set f 1, set no 1, eval, expect out=1 zr=0 ng=0;
set x 12, set y 5, set zx 0, set nx 0, set zy 0, set ny 0, set f 1, set no 0, eval, expect out=17 zr=0 ng=0;
set x 5, set y 12, set zx 0, set nx 1, set zy 0, set ny 0, set f 1, set no 1, eval, expect out=-7 zr=0 ng=1;
set x 12, set y 5, set zx 0, set nx 0, set zy 0, set ny 0, set f 0, set no 0, eval, expect out=4 zr=0 ng=0;
set x 12, set y 5, set zx 0, set nx 1, set zy 0, set ny 1, set f 0, set no 1, eval, expect out=13 zr=0 ng=0;`,
  },
  {
    id: 'bit-dff-seq',
    title: '05 · 1-bit 时序锁存器 (Bit)',
    badge: '时序 · tick/tock',
    description:
      '用 Mux + DFF 构建带写使能 load 的 1 位存储器：演示 tick（上升沿采样）与 tock（下降沿更新输出）的同步时序行为。',
    hdl: `CHIP BitCell {
    IN in, load;
    OUT out;
    PARTS:
    Mux(a=loop, b=in, sel=load, out=dIn);
    DFF(in=dIn, out=loop, out=out);
}`,
    testScript: `// load=1 写入 1，经 tick/tock 后锁存输出 1
set in 1, set load 1, tick, tock, expect out=1;
// load=0 时改变 in=0，输出应保持为 1
set in 0, set load 0, tick, tock, expect out=1;
// load=1 写入 0，输出翻转为 0
set in 0, set load 1, tick, tock, expect out=0;`,
  },
];
