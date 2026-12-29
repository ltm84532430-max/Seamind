export type RvFormat = 'R' | 'I' | 'S' | 'B' | 'J';

export interface AssembledInstruction {
  index: number;
  pc: number;
  lineNumber: number;
  source: string;
  op: string;
  format: RvFormat;
  rd: number;
  rs1: number;
  rs2: number;
  imm: number;
  machineCode: number;
  hex: string;
  bitFields: Array<{ name: string; bits: string; value: string }>;
  x86Hint: string;
  reads: number[];
  writes: number | null;
  isLoad: boolean;
  isStore: boolean;
  isBranch: boolean;
  isJump: boolean;
}

export interface ControlSignals {
  RegWrite: 0 | 1;
  ALUSrc: 0 | 1;
  MemRead: 0 | 1;
  MemWrite: 0 | 1;
  MemToReg: 0 | 1;
  Branch: 0 | 1;
  Jump: 0 | 1;
  ALUOp: string;
}

export interface SingleCycleStep {
  step: number;
  pc: number;
  nextPc: number;
  inst: AssembledInstruction;
  aluA: number;
  aluB: number;
  aluResult: number;
  branchTaken: boolean;
  memAddr?: number;
  memReadVal?: number;
  memWriteVal?: number;
  changedReg?: { reg: number; prev: number; next: number };
  regs: number[];
  memory: Record<number, number>; // word-aligned address -> 32-bit int
  controls: ControlSignals;
}

export type PipelineStageLabel =
  'IF' | 'ID' | 'EX' | 'MEM' | 'WB' | 'STALL' | 'FLUSH';

export interface PipelineHazardNote {
  cycle: number;
  kind: 'RAW-Forward' | 'Load-Use-Stall' | 'RAW-Stall' | 'Control-Flush';
  detail: string;
}

export interface PipelineRow {
  execOrder: number;
  inst: AssembledInstruction;
  stages: Record<number, PipelineStageLabel>;
  firstCycle: number;
  lastCycle: number;
  flushed?: boolean;
}

export interface CpuSimulationResult {
  ok: boolean;
  error?: string;
  instructions: AssembledInstruction[];
  initialMemory: Record<number, number>;
  steps: SingleCycleStep[];
  pipeline: {
    forwarding: boolean;
    branchPredict: 'stall' | 'predict-not-taken';
    rows: PipelineRow[];
    totalCycles: number;
    retiredCount: number;
    cpi: number;
    stallCount: number;
    flushCount: number;
    forwardCount: number;
    hazards: PipelineHazardNote[];
  };
}

export const RV_ABI_NAMES: ReadonlyArray<string> = [
  'zero',
  'ra',
  'sp',
  'gp',
  'tp',
  't0',
  't1',
  't2',
  's0',
  's1',
  'a0',
  'a1',
  'a2',
  'a3',
  'a4',
  'a5',
  'a6',
  'a7',
  's2',
  's3',
  's4',
  's5',
  's6',
  's7',
  's8',
  's9',
  's10',
  's11',
  't3',
  't4',
  't5',
  't6',
];

const REG_ALIAS: Record<string, number> = (() => {
  const m: Record<string, number> = { fp: 8 };
  for (let i = 0; i < 32; i++) {
    m[`x${i}`] = i;
    m[RV_ABI_NAMES[i]] = i;
  }
  return m;
})();

function parseReg(token: string, lineNo: number): number {
  const key = token.trim().toLowerCase();
  if (key in REG_ALIAS) return REG_ALIAS[key];
  throw new Error(`第 ${lineNo} 行：未知寄存器 "${token}"`);
}

function parseImm(
  token: string,
  labels: Record<string, number>,
  pc: number,
  lineNo: number,
  relative = false,
): number {
  const clean = token.trim();
  if (clean in labels) {
    return relative ? labels[clean] - pc : labels[clean];
  }
  const num =
    clean.startsWith('0x') || clean.startsWith('-0x')
      ? parseInt(clean, 16)
      : parseInt(clean, 10);
  if (Number.isNaN(num)) {
    throw new Error(`第 ${lineNo} 行：无法解析立即数或标签 "${token}"`);
  }
  return num;
}

function parseMemOperand(
  token: string,
  lineNo: number,
): { imm: number; rs1: number } {
  const m = token.trim().match(/^(-?(?:0x[0-9a-fA-F]+|\d+))?\(([^)]+)\)$/);
  if (!m) {
    throw new Error(
      `第 ${lineNo} 行：访存格式应为 offset(reg)，实际为 "${token}"`,
    );
  }
  const imm = m[1] ? parseInt(m[1], m[1].includes('x') ? 16 : 10) : 0;
  const rs1 = parseReg(m[2], lineNo);
  return { imm, rs1 };
}

function bitsOf(val: number, width: number): string {
  return ((val >>> 0) & ((1 << width) - 1)).toString(2).padStart(width, '0');
}

function encodeRv32(
  op: string,
  rd: number,
  rs1: number,
  rs2: number,
  imm: number,
): {
  format: RvFormat;
  code: number;
  fields: Array<{ name: string; bits: string; value: string }>;
} {
  const rMap: Record<string, { f7: number; f3: number }> = {
    add: { f7: 0x00, f3: 0x0 },
    sub: { f7: 0x20, f3: 0x0 },
    sll: { f7: 0x00, f3: 0x1 },
    slt: { f7: 0x00, f3: 0x2 },
    xor: { f7: 0x00, f3: 0x4 },
    srl: { f7: 0x00, f3: 0x5 },
    sra: { f7: 0x20, f3: 0x5 },
    or: { f7: 0x00, f3: 0x6 },
    and: { f7: 0x00, f3: 0x7 },
  };
  if (op in rMap) {
    const { f7, f3 } = rMap[op];
    const opcode = 0x33;
    const code =
      ((f7 & 0x7f) << 25) |
      ((rs2 & 0x1f) << 20) |
      ((rs1 & 0x1f) << 15) |
      ((f3 & 0x7) << 12) |
      ((rd & 0x1f) << 7) |
      opcode;
    return {
      format: 'R',
      code: code >>> 0,
      fields: [
        { name: 'funct7', bits: bitsOf(f7, 7), value: `0x${f7.toString(16)}` },
        { name: 'rs2', bits: bitsOf(rs2, 5), value: `x${rs2}` },
        { name: 'rs1', bits: bitsOf(rs1, 5), value: `x${rs1}` },
        { name: 'funct3', bits: bitsOf(f3, 3), value: `${f3}` },
        { name: 'rd', bits: bitsOf(rd, 5), value: `x${rd}` },
        { name: 'opcode', bits: bitsOf(opcode, 7), value: '0110011' },
      ],
    };
  }

  const iMap: Record<string, { opcode: number; f3: number; f7?: number }> = {
    addi: { opcode: 0x13, f3: 0x0 },
    slti: { opcode: 0x13, f3: 0x2 },
    xori: { opcode: 0x13, f3: 0x4 },
    ori: { opcode: 0x13, f3: 0x6 },
    andi: { opcode: 0x13, f3: 0x7 },
    slli: { opcode: 0x13, f3: 0x1, f7: 0x00 },
    srli: { opcode: 0x13, f3: 0x5, f7: 0x00 },
    srai: { opcode: 0x13, f3: 0x5, f7: 0x20 },
    lw: { opcode: 0x03, f3: 0x2 },
    jalr: { opcode: 0x67, f3: 0x0 },
  };
  if (op in iMap) {
    const { opcode, f3, f7 } = iMap[op];
    const imm12 =
      f7 !== undefined ? ((f7 & 0x7f) << 5) | (imm & 0x1f) : imm & 0xfff;
    const code =
      (imm12 << 20) |
      ((rs1 & 0x1f) << 15) |
      ((f3 & 0x7) << 12) |
      ((rd & 0x1f) << 7) |
      opcode;
    return {
      format: 'I',
      code: code >>> 0,
      fields: [
        { name: 'imm[11:0]', bits: bitsOf(imm12, 12), value: `${imm}` },
        { name: 'rs1', bits: bitsOf(rs1, 5), value: `x${rs1}` },
        { name: 'funct3', bits: bitsOf(f3, 3), value: `${f3}` },
        { name: 'rd', bits: bitsOf(rd, 5), value: `x${rd}` },
        { name: 'opcode', bits: bitsOf(opcode, 7), value: bitsOf(opcode, 7) },
      ],
    };
  }

  if (op === 'sw') {
    const opcode = 0x23;
    const f3 = 0x2;
    const imm11_5 = (imm >> 5) & 0x7f;
    const imm4_0 = imm & 0x1f;
    const code =
      (imm11_5 << 25) |
      ((rs2 & 0x1f) << 20) |
      ((rs1 & 0x1f) << 15) |
      (f3 << 12) |
      (imm4_0 << 7) |
      opcode;
    return {
      format: 'S',
      code: code >>> 0,
      fields: [
        { name: 'imm[11:5]', bits: bitsOf(imm11_5, 7), value: `${imm}` },
        { name: 'rs2', bits: bitsOf(rs2, 5), value: `x${rs2}` },
        { name: 'rs1', bits: bitsOf(rs1, 5), value: `x${rs1}` },
        { name: 'funct3', bits: bitsOf(f3, 3), value: '2' },
        { name: 'imm[4:0]', bits: bitsOf(imm4_0, 5), value: '' },
        { name: 'opcode', bits: bitsOf(opcode, 7), value: '0100011' },
      ],
    };
  }

  const bMap: Record<string, number> = {
    beq: 0x0,
    bne: 0x1,
    blt: 0x4,
    bge: 0x5,
  };
  if (op in bMap) {
    const opcode = 0x63;
    const f3 = bMap[op];
    const b12 = (imm >> 12) & 1;
    const b10_5 = (imm >> 5) & 0x3f;
    const b4_1 = (imm >> 1) & 0xf;
    const b11 = (imm >> 11) & 1;
    const code =
      (b12 << 31) |
      (b10_5 << 25) |
      ((rs2 & 0x1f) << 20) |
      ((rs1 & 0x1f) << 15) |
      (f3 << 12) |
      (b4_1 << 8) |
      (b11 << 7) |
      opcode;
    return {
      format: 'B',
      code: code >>> 0,
      fields: [
        {
          name: 'imm[12|10:5]',
          bits: `${b12}${bitsOf(b10_5, 6)}`,
          value: `${imm}`,
        },
        { name: 'rs2', bits: bitsOf(rs2, 5), value: `x${rs2}` },
        { name: 'rs1', bits: bitsOf(rs1, 5), value: `x${rs1}` },
        { name: 'funct3', bits: bitsOf(f3, 3), value: `${f3}` },
        { name: 'imm[4:1|11]', bits: `${bitsOf(b4_1, 4)}${b11}`, value: '' },
        { name: 'opcode', bits: bitsOf(opcode, 7), value: '1100011' },
      ],
    };
  }

  // jal (J-type)
  const opcode = 0x6f;
  const j20 = (imm >> 20) & 1;
  const j10_1 = (imm >> 1) & 0x3ff;
  const j11 = (imm >> 11) & 1;
  const j19_12 = (imm >> 12) & 0xff;
  const code =
    (j20 << 31) |
    (j10_1 << 21) |
    (j11 << 20) |
    (j19_12 << 12) |
    ((rd & 0x1f) << 7) |
    opcode;
  return {
    format: 'J',
    code: code >>> 0,
    fields: [
      {
        name: 'imm[20|10:1|11|19:12]',
        bits: `${j20}${bitsOf(j10_1, 10)}${j11}${bitsOf(j19_12, 8)}`,
        value: `${imm}`,
      },
      { name: 'rd', bits: bitsOf(rd, 5), value: `x${rd}` },
      { name: 'opcode', bits: bitsOf(opcode, 7), value: '1101111' },
    ],
  };
}

function x86SemanticHint(
  op: string,
  rd: number,
  rs1: number,
  rs2: number,
  imm: number,
): string {
  const rn = (r: number) => RV_ABI_NAMES[r];
  switch (op) {
    case 'add':
      return `mov ${rn(rd)}, ${rn(rs1)}; add ${rn(rd)}, ${rn(rs2)}`;
    case 'sub':
      return `mov ${rn(rd)}, ${rn(rs1)}; sub ${rn(rd)}, ${rn(rs2)}`;
    case 'addi':
      return rs1 === 0
        ? `mov ${rn(rd)}, ${imm}`
        : `lea ${rn(rd)}, [${rn(rs1)} + ${imm}]`;
    case 'lw':
      return `mov ${rn(rd)}, DWORD PTR [${rn(rs1)} + ${imm}]`;
    case 'sw':
      return `mov DWORD PTR [${rn(rs1)} + ${imm}], ${rn(rs2)}`;
    case 'beq':
      return `cmp ${rn(rs1)}, ${rn(rs2)}; je PC+${imm}`;
    case 'bne':
      return `cmp ${rn(rs1)}, ${rn(rs2)}; jne PC+${imm}`;
    case 'blt':
      return `cmp ${rn(rs1)}, ${rn(rs2)}; jl PC+${imm}`;
    case 'bge':
      return `cmp ${rn(rs1)}, ${rn(rs2)}; jge PC+${imm}`;
    case 'jal':
      return rd === 0 ? `jmp PC+${imm}` : `call PC+${imm}`;
    case 'jalr':
      return rd === 0 && rs1 === 1 ? 'ret' : `call [${rn(rs1)} + ${imm}]`;
    default:
      return `${op} ${rn(rd)}, ${rn(rs1)}`;
  }
}

function deriveControlSignals(inst: AssembledInstruction): ControlSignals {
  if (inst.isLoad) {
    return {
      RegWrite: 1,
      ALUSrc: 1,
      MemRead: 1,
      MemWrite: 0,
      MemToReg: 1,
      Branch: 0,
      Jump: 0,
      ALUOp: 'ADD (基址+偏移)',
    };
  }
  if (inst.isStore) {
    return {
      RegWrite: 0,
      ALUSrc: 1,
      MemRead: 0,
      MemWrite: 1,
      MemToReg: 0,
      Branch: 0,
      Jump: 0,
      ALUOp: 'ADD (基址+偏移)',
    };
  }
  if (inst.isBranch) {
    return {
      RegWrite: 0,
      ALUSrc: 0,
      MemRead: 0,
      MemWrite: 0,
      MemToReg: 0,
      Branch: 1,
      Jump: 0,
      ALUOp: `CMP (${inst.op.toUpperCase()})`,
    };
  }
  if (inst.isJump) {
    return {
      RegWrite: inst.rd !== 0 ? 1 : 0,
      ALUSrc: 1,
      MemRead: 0,
      MemWrite: 0,
      MemToReg: 0,
      Branch: 0,
      Jump: 1,
      ALUOp: 'PC+4',
    };
  }
  return {
    RegWrite: inst.rd !== 0 ? 1 : 0,
    ALUSrc: inst.format === 'I' ? 1 : 0,
    MemRead: 0,
    MemWrite: 0,
    MemToReg: 0,
    Branch: 0,
    Jump: 0,
    ALUOp: inst.op.toUpperCase(),
  };
}

export function assembleRv32(source: string): {
  instructions: AssembledInstruction[];
  initialMemory: Record<number, number>;
} {
  const lines = source.split(/\r?\n/);
  const labels: Record<string, number> = {};
  const initialMemory: Record<number, number> = {};
  let section: 'text' | 'data' = 'text';
  let textPc = 0;
  let dataAddr = 0x1000;

  const rawTextLines: Array<{ pc: number; lineNumber: number; text: string }> =
    [];

  // Pass 1: collect labels & .data words
  for (let i = 0; i < lines.length; i++) {
    const lineNumber = i + 1;
    const stripped = lines[i].replace(/(#|\/\/).*$/, '').trim();
    if (!stripped) continue;

    let rest = stripped;
    const labelMatch = rest.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
    if (labelMatch) {
      labels[labelMatch[1]] = section === 'text' ? textPc : dataAddr;
      rest = labelMatch[2].trim();
      if (!rest) continue;
    }

    if (rest === '.data') {
      section = 'data';
      continue;
    }
    if (rest === '.text') {
      section = 'text';
      continue;
    }

    if (section === 'data') {
      const wordMatch = rest.match(/^\.word\s+(.+)$/i);
      if (wordMatch) {
        const vals = wordMatch[1]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        for (const v of vals) {
          const parsed =
            v.startsWith('0x') || v.startsWith('-0x')
              ? parseInt(v, 16)
              : parseInt(v, 10);
          if (Number.isNaN(parsed)) {
            throw new Error(`第 ${lineNumber} 行：无效 .word 数值 "${v}"`);
          }
          initialMemory[dataAddr] = parsed | 0;
          dataAddr += 4;
        }
        continue;
      }
      throw new Error(`第 ${lineNumber} 行：.data 段仅支持 .word 指令`);
    }

    rawTextLines.push({ pc: textPc, lineNumber, text: rest });
    textPc += 4;
  }

  // Pass 2: assemble instructions
  const instructions: AssembledInstruction[] = rawTextLines.map((row, idx) => {
    const m = row.text.match(/^([a-zA-Z]+)(?:\s+(.*))?$/);
    if (!m) {
      throw new Error(`第 ${row.lineNumber} 行：语法错误 "${row.text}"`);
    }
    let op = m[1].toLowerCase();
    const args = (m[2] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    let rd = 0;
    let rs1 = 0;
    let rs2 = 0;
    let imm = 0;

    // Pseudo-instructions expansion
    if (op === 'nop') {
      op = 'addi';
      rd = 0;
      rs1 = 0;
      imm = 0;
    } else if (op === 'li') {
      op = 'addi';
      rd = parseReg(args[0] ?? '', row.lineNumber);
      rs1 = 0;
      imm = parseImm(args[1] ?? '', labels, row.pc, row.lineNumber, false);
    } else if (op === 'mv') {
      op = 'addi';
      rd = parseReg(args[0] ?? '', row.lineNumber);
      rs1 = parseReg(args[1] ?? '', row.lineNumber);
      imm = 0;
    } else if (op === 'j') {
      op = 'jal';
      rd = 0;
      imm = parseImm(args[0] ?? '', labels, row.pc, row.lineNumber, true);
    } else if (op === 'ret') {
      op = 'jalr';
      rd = 0;
      rs1 = 1; // ra
      imm = 0;
    } else if (
      ['add', 'sub', 'and', 'or', 'xor', 'sll', 'srl', 'sra', 'slt'].includes(
        op,
      )
    ) {
      if (args.length !== 3) {
        throw new Error(
          `第 ${row.lineNumber} 行：${op} 需要 3 个操作数 (rd, rs1, rs2)`,
        );
      }
      rd = parseReg(args[0], row.lineNumber);
      rs1 = parseReg(args[1], row.lineNumber);
      rs2 = parseReg(args[2], row.lineNumber);
    } else if (
      ['addi', 'andi', 'ori', 'xori', 'slli', 'srli', 'srai', 'slti'].includes(
        op,
      )
    ) {
      if (args.length !== 3) {
        throw new Error(
          `第 ${row.lineNumber} 行：${op} 需要 3 个操作数 (rd, rs1, imm)`,
        );
      }
      rd = parseReg(args[0], row.lineNumber);
      rs1 = parseReg(args[1], row.lineNumber);
      imm = parseImm(args[2], labels, row.pc, row.lineNumber, false);
    } else if (op === 'lw') {
      if (args.length !== 2) {
        throw new Error(
          `第 ${row.lineNumber} 行：lw 格式为 lw rd, offset(rs1)`,
        );
      }
      rd = parseReg(args[0], row.lineNumber);
      const mem = parseMemOperand(args[1], row.lineNumber);
      rs1 = mem.rs1;
      imm = mem.imm;
    } else if (op === 'sw') {
      if (args.length !== 2) {
        throw new Error(
          `第 ${row.lineNumber} 行：sw 格式为 sw rs2, offset(rs1)`,
        );
      }
      rs2 = parseReg(args[0], row.lineNumber);
      const mem = parseMemOperand(args[1], row.lineNumber);
      rs1 = mem.rs1;
      imm = mem.imm;
    } else if (['beq', 'bne', 'blt', 'bge'].includes(op)) {
      if (args.length !== 3) {
        throw new Error(
          `第 ${row.lineNumber} 行：${op} 需要 3 个操作数 (rs1, rs2, label)`,
        );
      }
      rs1 = parseReg(args[0], row.lineNumber);
      rs2 = parseReg(args[1], row.lineNumber);
      imm = parseImm(args[2], labels, row.pc, row.lineNumber, true);
    } else if (op === 'jal') {
      if (args.length === 1) {
        rd = 1; // ra
        imm = parseImm(args[0], labels, row.pc, row.lineNumber, true);
      } else if (args.length === 2) {
        rd = parseReg(args[0], row.lineNumber);
        imm = parseImm(args[1], labels, row.pc, row.lineNumber, true);
      } else {
        throw new Error(`第 ${row.lineNumber} 行：jal 格式为 jal rd, label`);
      }
    } else if (op === 'jalr') {
      if (args.length === 3) {
        rd = parseReg(args[0], row.lineNumber);
        rs1 = parseReg(args[1], row.lineNumber);
        imm = parseImm(args[2], labels, row.pc, row.lineNumber, false);
      } else {
        throw new Error(
          `第 ${row.lineNumber} 行：jalr 格式为 jalr rd, rs1, imm`,
        );
      }
    } else {
      throw new Error(`第 ${row.lineNumber} 行：暂不支持指令 "${op}"`);
    }

    const enc = encodeRv32(op, rd, rs1, rs2, imm);
    const isLoad = op === 'lw';
    const isStore = op === 'sw';
    const isBranch = ['beq', 'bne', 'blt', 'bge'].includes(op);
    const isJump = op === 'jal' || op === 'jalr';

    const reads: number[] = [];
    if (enc.format !== 'J' && rs1 !== 0) reads.push(rs1);
    if (
      (enc.format === 'R' || enc.format === 'S' || enc.format === 'B') &&
      rs2 !== 0
    ) {
      if (!reads.includes(rs2)) reads.push(rs2);
    }
    const writes =
      enc.format !== 'S' && enc.format !== 'B' && rd !== 0 ? rd : null;

    return {
      index: idx,
      pc: row.pc,
      lineNumber: row.lineNumber,
      source: row.text,
      op,
      format: enc.format,
      rd,
      rs1,
      rs2,
      imm,
      machineCode: enc.code,
      hex: '0x' + enc.code.toString(16).toUpperCase().padStart(8, '0'),
      bitFields: enc.fields,
      x86Hint: x86SemanticHint(op, rd, rs1, rs2, imm),
      reads,
      writes,
      isLoad,
      isStore,
      isBranch,
      isJump,
    };
  });

  return { instructions, initialMemory };
}

/**
 * Simulates both single-cycle execution and 5-stage pipeline (IF/ID/EX/MEM/WB) timing.
 */
export function simulateRv32Program(
  source: string,
  options?: {
    forwarding?: boolean;
    branchPredict?: 'stall' | 'predict-not-taken';
    maxSteps?: number;
  },
): CpuSimulationResult {
  const forwarding = options?.forwarding ?? true;
  const branchPredict = options?.branchPredict ?? 'predict-not-taken';
  const maxSteps = options?.maxSteps ?? 120;

  try {
    const { instructions, initialMemory } = assembleRv32(source);
    const byPc = new Map<number, AssembledInstruction>(
      instructions.map((inst) => [inst.pc, inst]),
    );

    const regs = new Array<number>(32).fill(0);
    regs[2] = 0x2000; // sp initialized to top of stack
    const memory: Record<number, number> = { ...initialMemory };
    const steps: SingleCycleStep[] = [];

    let pc = 0;
    for (let stepIdx = 0; stepIdx < maxSteps; stepIdx++) {
      const inst = byPc.get(pc);
      if (!inst) break;

      const v1 = regs[inst.rs1] | 0;
      const v2 = regs[inst.rs2] | 0;
      const aluA = v1;
      const aluB =
        inst.format === 'I' || inst.format === 'S' ? inst.imm | 0 : v2;

      let aluResult = 0;
      let nextPc = pc + 4;
      let branchTaken = false;
      let memAddr: number | undefined;
      let memReadVal: number | undefined;
      let memWriteVal: number | undefined;
      let changedReg: SingleCycleStep['changedReg'];

      const writeReg = (reg: number, val: number) => {
        if (reg === 0) return;
        const prev = regs[reg];
        const next = val | 0;
        regs[reg] = next;
        changedReg = { reg, prev, next };
      };

      switch (inst.op) {
        case 'add':
          aluResult = (v1 + v2) | 0;
          writeReg(inst.rd, aluResult);
          break;
        case 'sub':
          aluResult = (v1 - v2) | 0;
          writeReg(inst.rd, aluResult);
          break;
        case 'and':
          aluResult = v1 & v2;
          writeReg(inst.rd, aluResult);
          break;
        case 'or':
          aluResult = v1 | v2;
          writeReg(inst.rd, aluResult);
          break;
        case 'xor':
          aluResult = v1 ^ v2;
          writeReg(inst.rd, aluResult);
          break;
        case 'sll':
          aluResult = v1 << (v2 & 31);
          writeReg(inst.rd, aluResult);
          break;
        case 'srl':
          aluResult = (v1 >>> (v2 & 31)) | 0;
          writeReg(inst.rd, aluResult);
          break;
        case 'sra':
          aluResult = v1 >> (v2 & 31);
          writeReg(inst.rd, aluResult);
          break;
        case 'slt':
          aluResult = v1 < v2 ? 1 : 0;
          writeReg(inst.rd, aluResult);
          break;
        case 'addi':
          aluResult = (v1 + inst.imm) | 0;
          writeReg(inst.rd, aluResult);
          break;
        case 'andi':
          aluResult = v1 & inst.imm;
          writeReg(inst.rd, aluResult);
          break;
        case 'ori':
          aluResult = v1 | inst.imm;
          writeReg(inst.rd, aluResult);
          break;
        case 'xori':
          aluResult = v1 ^ inst.imm;
          writeReg(inst.rd, aluResult);
          break;
        case 'slli':
          aluResult = v1 << (inst.imm & 31);
          writeReg(inst.rd, aluResult);
          break;
        case 'srli':
          aluResult = (v1 >>> (inst.imm & 31)) | 0;
          writeReg(inst.rd, aluResult);
          break;
        case 'srai':
          aluResult = v1 >> (inst.imm & 31);
          writeReg(inst.rd, aluResult);
          break;
        case 'slti':
          aluResult = v1 < inst.imm ? 1 : 0;
          writeReg(inst.rd, aluResult);
          break;
        case 'lw':
          aluResult = (v1 + inst.imm) | 0;
          memAddr = aluResult;
          memReadVal = memory[memAddr] ?? 0;
          writeReg(inst.rd, memReadVal);
          break;
        case 'sw':
          aluResult = (v1 + inst.imm) | 0;
          memAddr = aluResult;
          memWriteVal = v2;
          memory[memAddr] = v2;
          break;
        case 'beq':
          aluResult = (v1 - v2) | 0;
          branchTaken = v1 === v2;
          if (branchTaken) nextPc = pc + inst.imm;
          break;
        case 'bne':
          aluResult = (v1 - v2) | 0;
          branchTaken = v1 !== v2;
          if (branchTaken) nextPc = pc + inst.imm;
          break;
        case 'blt':
          aluResult = (v1 - v2) | 0;
          branchTaken = v1 < v2;
          if (branchTaken) nextPc = pc + inst.imm;
          break;
        case 'bge':
          aluResult = (v1 - v2) | 0;
          branchTaken = v1 >= v2;
          if (branchTaken) nextPc = pc + inst.imm;
          break;
        case 'jal':
          aluResult = pc + 4;
          branchTaken = true;
          writeReg(inst.rd, aluResult);
          nextPc = pc + inst.imm;
          break;
        case 'jalr':
          aluResult = pc + 4;
          branchTaken = true;
          writeReg(inst.rd, aluResult);
          nextPc = (v1 + inst.imm) & ~1;
          break;
      }

      steps.push({
        step: stepIdx + 1,
        pc,
        nextPc,
        inst,
        aluA,
        aluB,
        aluResult,
        branchTaken,
        memAddr,
        memReadVal,
        memWriteVal,
        changedReg,
        regs: [...regs],
        memory: { ...memory },
        controls: deriveControlSignals(inst),
      });

      pc = nextPc;
    }

    // ── Deterministic 5-Stage Pipeline Space-Time Schedule ─────────────────
    // Models classic 408 5-stage pipeline (IF -> ID -> EX -> MEM -> WB):
    // - Register File supports WB-first / ID-second in same cycle (half-cycle write/read).
    // - Without forwarding: consumer ID waits until producer finishes WB (so consumer EX >= producer WB + 1).
    // - With forwarding:
    //   - ALU producer -> EX ready at producer EX+1 (EX->EX forward, 0 stalls)
    //   - Load producer -> data ready after MEM, so Load-Use requires 1 STALL bubble (MEM->EX forward)
    // - Control hazard (Branch/Jump resolved in EX):
    //   - Taken branch/jump with predict-not-taken: 2 cycles flushed/wasted before target IF
    //   - Stall mode: next IF waits until branch EX completes (+2 cycles)
    const rows: PipelineRow[] = [];
    const hazards: PipelineHazardNote[] = [];
    let stallCount = 0;
    let flushCount = 0;
    let forwardCount = 0;

    // Track timing of previously scheduled real instructions
    const prevSchedule: Array<{
      inst: AssembledInstruction;
      ifC: number;
      idC: number;
      exC: number;
      memC: number;
      wbC: number;
      branchTaken: boolean;
    }> = [];

    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      const prev = prevSchedule[prevSchedule.length - 1];

      let ifC = prev ? prev.ifC + 1 : 1;

      // Control hazard from previous instruction if it was a taken branch/jump (or any branch in stall mode)
      if (prev && (prev.inst.isBranch || prev.inst.isJump)) {
        const triggerControlPenalty =
          branchPredict === 'stall' || prev.branchTaken;
        if (triggerControlPenalty) {
          const targetIfC = prev.exC + 1;
          if (targetIfC > ifC) {
            const penalty = targetIfC - ifC;
            if (branchPredict === 'predict-not-taken' && prev.branchTaken) {
              flushCount += penalty;
              hazards.push({
                cycle: prev.exC,
                kind: 'Control-Flush',
                detail: `指令 #${prev.inst.index + 1} (${prev.inst.op}) 跳转成立，冲刷 ${penalty} 拍误取指令`,
              });
              // Show a visual flushed speculative instruction row when next sequential PC exists
              const specInst = byPc.get(prev.inst.pc + 4);
              if (specInst) {
                const flStages: Record<number, PipelineStageLabel> = {};
                flStages[ifC] = 'IF';
                if (penalty >= 2) flStages[ifC + 1] = 'FLUSH';
                rows.push({
                  execOrder: rows.length + 1,
                  inst: specInst,
                  stages: flStages,
                  firstCycle: ifC,
                  lastCycle: ifC + Math.min(1, penalty - 1),
                  flushed: true,
                });
              }
            } else {
              stallCount += penalty;
              hazards.push({
                cycle: prev.idC,
                kind: 'Control-Flush',
                detail: `分支阻塞策略：等待 #${prev.inst.index + 1} (${prev.inst.op}) 在 EX 确认目标，停顿 ${penalty} 拍`,
              });
            }
            ifC = targetIfC;
          }
        }
      }

      // ID must start at least after previous instruction's ID (in-order pipeline)
      const idC = Math.max(ifC + 1, prev ? prev.idC + 1 : 2);
      // EX naturally follows ID, subject to RAW data hazards
      let exC = idC + 1;

      // Check RAW hazards against up to 2 most recent writers
      for (const reg of s.inst.reads) {
        const producer = [...prevSchedule]
          .reverse()
          .find((p) => p.inst.writes === reg);
        if (!producer) continue;

        if (forwarding) {
          if (producer.inst.isLoad) {
            // Load-Use: data available after MEM, so EX >= producer.memC + 1
            const neededEx = producer.memC + 1;
            if (neededEx > exC) {
              const stalls = neededEx - exC;
              stallCount += stalls;
              forwardCount += 1;
              hazards.push({
                cycle: exC,
                kind: 'Load-Use-Stall',
                detail: `Load-Use 冒险 (x${reg}/${RV_ABI_NAMES[reg]})：lw 在 MEM 后才出数，插入 ${stalls} 拍气泡再 MEM→EX 转发`,
              });
              exC = neededEx;
            } else if (producer.wbC >= exC) {
              forwardCount += 1;
              hazards.push({
                cycle: exC,
                kind: 'RAW-Forward',
                detail: `MEM→EX 旁路转发 x${reg} (${RV_ABI_NAMES[reg]})`,
              });
            }
          } else {
            // ALU -> EX: data ready after producer.exC, so EX >= producer.exC + 1
            const neededEx = producer.exC + 1;
            if (producer.wbC >= Math.max(exC, neededEx)) {
              forwardCount += 1;
              hazards.push({
                cycle: Math.max(exC, neededEx),
                kind: 'RAW-Forward',
                detail: `EX→EX 旁路转发 x${reg} (${RV_ABI_NAMES[reg]})，零气泡消除 RAW 冒险`,
              });
            }
            exC = Math.max(exC, neededEx);
          }
        } else {
          // No forwarding: consumer must read register in ID at or after producer.wbC (half-cycle write/read)
          const neededId = producer.wbC;
          if (neededId > idC) {
            const neededEx = neededId + 1;
            if (neededEx > exC) {
              const stalls = neededEx - exC;
              stallCount += stalls;
              hazards.push({
                cycle: idC,
                kind: 'RAW-Stall',
                detail: `关闭转发：x${reg} (${RV_ABI_NAMES[reg]}) 等待写回 WB，插入 ${stalls} 拍停顿气泡`,
              });
              exC = neededEx;
            }
          }
        }
      }

      // Ensure in-order EX stage
      if (prev && exC <= prev.exC) {
        exC = prev.exC + 1;
      }

      const memC = exC + 1;
      const wbC = memC + 1;

      const stages: Record<number, PipelineStageLabel> = {};
      stages[ifC] = 'IF';
      stages[idC] = 'ID';
      for (let c = idC + 1; c < exC; c++) {
        stages[c] = 'STALL';
      }
      stages[exC] = 'EX';
      stages[memC] = 'MEM';
      stages[wbC] = 'WB';

      rows.push({
        execOrder: rows.length + 1,
        inst: s.inst,
        stages,
        firstCycle: ifC,
        lastCycle: wbC,
      });

      prevSchedule.push({
        inst: s.inst,
        ifC,
        idC,
        exC,
        memC,
        wbC,
        branchTaken: s.branchTaken,
      });
    }

    const totalCycles =
      prevSchedule.length > 0 ? prevSchedule[prevSchedule.length - 1].wbC : 0;
    const retiredCount = steps.length;
    const cpi = retiredCount > 0 ? totalCycles / retiredCount : 0;

    return {
      ok: true,
      instructions,
      initialMemory,
      steps,
      pipeline: {
        forwarding,
        branchPredict,
        rows,
        totalCycles,
        retiredCount,
        cpi,
        stallCount,
        flushCount,
        forwardCount,
        hazards,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      instructions: [],
      initialMemory: {},
      steps: [],
      pipeline: {
        forwarding,
        branchPredict,
        rows: [],
        totalCycles: 0,
        retiredCount: 0,
        cpi: 0,
        stallCount: 0,
        flushCount: 0,
        forwardCount: 0,
        hazards: [],
      },
    };
  }
}

export interface CpuProgramPreset {
  id: string;
  title: string;
  badge: string;
  description: string;
  code: string;
}

export const CPU_PROGRAM_PRESETS: ReadonlyArray<CpuProgramPreset> = [
  {
    id: 'raw-load-use',
    title: '数据冒险 & Load-Use 转发',
    badge: '408 必考',
    description:
      '对比开启/关闭「旁路转发」时 RAW 与 Load-Use 气泡差异，直观观察 CPI 变化。',
    code: `.data
arr: .word 12, 25, 7

.text
li t0, 0x1000       # 数组首地址
lw s0, 0(t0)        # 加载 arr[0] = 12
add s1, s0, s0      # Load-Use 冒险：紧跟 lw 使用 s0
addi s2, s1, 6      # EX->EX RAW 冒险：依赖 s1
lw t1, 4(t0)        # 加载 arr[1] = 25
sub s3, t1, s2      # Load-Use：25 - 30 = -5
sw s3, 8(t0)        # 写回 arr[2]`,
  },
  {
    id: 'array-sum',
    title: '数组累加循环 (分支控制冒险)',
    badge: '循环 + 访存',
    description:
      '遍历内存中的 4 个整数求和，观察 bne 跳转触发的控制冒险冲刷与内存基址偏移。',
    code: `.data
nums: .word 10, 20, 30, 40

.text
li t0, 0x1000       # 指针 p = &nums[0]
li t1, 4            # 剩余计数 n = 4
li a0, 0            # sum = 0
loop:
lw t2, 0(t0)        # 读取 *p
add a0, a0, t2      # sum += *p
addi t0, t0, 4      # p++ (步长 4 字节)
addi t1, t1, -1     # n--
bne t1, zero, loop  # 若 n != 0 继续循环
sw a0, 0(t0)        # 将结果 100 写入 0x1010`,
  },
  {
    id: 'fibonacci',
    title: '斐波那契数列迭代',
    badge: 'ALU 迭代',
    description: '计算前 6 项斐波那契数列并把终值保存在 a0 与 0x1000。',
    code: `.text
li a0, 0            # f(0) = 0
li a1, 1            # f(1) = 1
li t0, 6            # 迭代 6 次
fib:
add t1, a0, a1      # next = a0 + a1
mv a0, a1           # a0 = a1
mv a1, t1           # a1 = next
addi t0, t0, -1     # count--
bne t0, zero, fib
li t2, 0x1000
sw a0, 0(t2)        # 存 f(6) = 8`,
  },
  {
    id: 'stack-call',
    title: '子程序调用与栈帧 (jal / sp)',
    badge: '栈帧机制',
    description:
      '演示函数调用时 jal 保存返回地址 ra、压栈 sw ra, 0(sp) 与 ret 返回全流程。',
    code: `.text
li a0, 9            # 参数 x = 9
jal ra, double_plus # 调用子函数
li t0, 0x1000
sw a0, 0(t0)        # 保存返回值 23
j done

double_plus:
addi sp, sp, -4     # 开辟栈帧
sw ra, 0(sp)        # 保存返回地址
add a0, a0, a0      # a0 = 2 * x
addi a0, a0, 5      # a0 = 2 * x + 5
lw ra, 0(sp)        # 恢复返回地址
addi sp, sp, 4      # 释放栈帧
ret                 # jalr zero, ra, 0

done:
nop`,
  },
];
