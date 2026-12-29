// Pure TypeScript 16-bit Hack Computer Assembler, Gate-Level CPU Simulator (with Hebrew Univ. Shift extensions),
// and Memory-Mapped I/O (512x256 Screen Framebuffer at 0x4000 + Keyboard Register at 0x6000).

export const HACK_SCREEN_BASE = 16384; // 0x4000
export const HACK_SCREEN_WORDS = 8192; // 256 rows * 32 words (512 px wide)
export const HACK_SCREEN_WIDTH = 512;
export const HACK_SCREEN_HEIGHT = 256;
export const HACK_KBD_ADDR = 24576; // 0x6000

export interface HackDecodedInstruction {
  pc: number;
  lineNumber: number;
  source: string;
  word: number; // 16-bit unsigned
  binary: string;
  hex: string;
  kind: 'A' | 'C' | 'SHIFT';
  symbolHint?: string;
  // C-instruction decoded hardware control bits
  aBit: 0 | 1;
  zx: 0 | 1;
  nx: 0 | 1;
  zy: 0 | 1;
  ny: 0 | 1;
  f: 0 | 1;
  no: 0 | 1;
  destA: 0 | 1;
  destD: 0 | 1;
  destM: 0 | 1;
  jlt: 0 | 1;
  jeq: 0 | 1;
  jgt: 0 | 1;
  shiftOp?: 'D<<' | 'A<<' | 'M<<' | 'D>>' | 'A>>' | 'M>>';
}

export interface HackAssembleResult {
  ok: boolean;
  error?: string;
  instructions: HackDecodedInstruction[];
  symbols: Record<string, number>;
}

export interface HackHardwareTrace {
  pc: number;
  nextPc: number;
  inst: HackDecodedInstruction | null;
  inM: number;
  muxAOut: number;
  muxAMOut: number;
  aluOut: number;
  aluZr: 0 | 1;
  aluNg: 0 | 1;
  loadA: 0 | 1;
  loadD: 0 | 1;
  writeM: 0 | 1;
  addressM: number;
  jumpTaken: boolean;
}

export interface HackMachineState {
  rom: HackDecodedInstruction[];
  ram: Int16Array;
  regA: number;
  regD: number;
  pc: number;
  cycles: number;
  screenDirty: boolean;
  lastTrace: HackHardwareTrace;
}

export interface HackProgramPreset {
  id: string;
  title: string;
  badge: string;
  description: string;
  initialRam?: Record<number, number>;
  code: string;
}

const COMP_TABLE: Record<string, { a: 0 | 1; c: string }> = {
  '0': { a: 0, c: '101010' },
  '1': { a: 0, c: '111111' },
  '-1': { a: 0, c: '111010' },
  D: { a: 0, c: '001100' },
  A: { a: 0, c: '110000' },
  M: { a: 1, c: '110000' },
  '!D': { a: 0, c: '001101' },
  '!A': { a: 0, c: '110001' },
  '!M': { a: 1, c: '110001' },
  '-D': { a: 0, c: '001111' },
  '-A': { a: 0, c: '110011' },
  '-M': { a: 1, c: '110011' },
  'D+1': { a: 0, c: '011111' },
  '1+D': { a: 0, c: '011111' },
  'A+1': { a: 0, c: '110111' },
  '1+A': { a: 0, c: '110111' },
  'M+1': { a: 1, c: '110111' },
  '1+M': { a: 1, c: '110111' },
  'D-1': { a: 0, c: '001110' },
  'A-1': { a: 0, c: '110010' },
  'M-1': { a: 1, c: '110010' },
  'D+A': { a: 0, c: '000010' },
  'A+D': { a: 0, c: '000010' },
  'D+M': { a: 1, c: '000010' },
  'M+D': { a: 1, c: '000010' },
  'D-A': { a: 0, c: '010011' },
  'D-M': { a: 1, c: '010011' },
  'A-D': { a: 0, c: '000111' },
  'M-D': { a: 1, c: '000111' },
  'D&A': { a: 0, c: '000000' },
  'A&D': { a: 0, c: '000000' },
  'D&M': { a: 1, c: '000000' },
  'M&D': { a: 1, c: '000000' },
  'D|A': { a: 0, c: '010101' },
  'A|D': { a: 0, c: '010101' },
  'D|M': { a: 1, c: '010101' },
  'M|D': { a: 1, c: '010101' },
};

const SHIFT_COMP_TABLE: Record<
  string,
  { op: 'D<<' | 'A<<' | 'M<<' | 'D>>' | 'A>>' | 'M>>'; bits: number }
> = {
  'D<<': { op: 'D<<', bits: 0b0110000 },
  'D>>': { op: 'D>>', bits: 0b0010000 },
  'A<<': { op: 'A<<', bits: 0b0100000 },
  'A>>': { op: 'A>>', bits: 0b0000000 },
  'M<<': { op: 'M<<', bits: 0b1100000 },
  'M>>': { op: 'M>>', bits: 0b1000000 },
};

const JUMP_TABLE: Record<string, [0 | 1, 0 | 1, 0 | 1]> = {
  '': [0, 0, 0],
  JGT: [0, 0, 1],
  JEQ: [0, 1, 0],
  JGE: [0, 1, 1],
  JLT: [1, 0, 0],
  JNE: [1, 0, 1],
  JLE: [1, 1, 0],
  JMP: [1, 1, 1],
};

function createPredefinedSymbols(): Record<string, number> {
  const s: Record<string, number> = {
    SP: 0,
    LCL: 1,
    ARG: 2,
    THIS: 3,
    THAT: 4,
    SCREEN: HACK_SCREEN_BASE,
    KBD: HACK_KBD_ADDR,
  };
  for (let i = 0; i <= 15; i++) s[`R${i}`] = i;
  return s;
}

export function assembleHack(source: string): HackAssembleResult {
  const symbols = createPredefinedSymbols();
  const rawLines = source.split(/\r?\n/);
  const cleaned: Array<{ lineNumber: number; text: string }> = [];

  // Pass 1: strip comments & record (LABEL) PCs
  let romPc = 0;
  for (let i = 0; i < rawLines.length; i++) {
    const text = rawLines[i].replace(/\/\/.*$/, '').trim();
    if (!text) continue;
    const lblMatch = text.match(/^\(([^)\s]+)\)$/);
    if (lblMatch) {
      symbols[lblMatch[1]] = romPc;
      continue;
    }
    cleaned.push({ lineNumber: i + 1, text });
    romPc++;
  }

  // Pass 2: assemble A, C, and Hebrew-Univ Shift instructions
  let nextVarAddr = 16;
  const instructions: HackDecodedInstruction[] = [];

  for (let pc = 0; pc < cleaned.length; pc++) {
    const { lineNumber, text } = cleaned[pc];
    if (text.startsWith('@')) {
      const sym = text.slice(1).trim();
      if (!sym) {
        return {
          ok: false,
          error: `第 ${lineNumber} 行：@ 后缺少立即数或符号名`,
          instructions: [],
          symbols,
        };
      }
      let val: number;
      if (/^\d+$/.test(sym)) {
        val = Number(sym) & 0x7fff;
      } else if (/^0x[0-9a-fA-F]+$/.test(sym)) {
        val = parseInt(sym, 16) & 0x7fff;
      } else {
        if (!(sym in symbols)) {
          symbols[sym] = nextVarAddr++;
        }
        val = symbols[sym] & 0x7fff;
      }
      instructions.push({
        pc,
        lineNumber,
        source: text,
        word: val,
        binary: val.toString(2).padStart(16, '0'),
        hex: '0x' + val.toString(16).toUpperCase().padStart(4, '0'),
        kind: 'A',
        symbolHint: sym,
        aBit: 0,
        zx: 0,
        nx: 0,
        zy: 0,
        ny: 0,
        f: 0,
        no: 0,
        destA: 1,
        destD: 0,
        destM: 0,
        jlt: 0,
        jeq: 0,
        jgt: 0,
      });
      continue;
    }

    // Parse dest=comp;jump
    const compact = text.replace(/\s+/g, '');
    let destStr = '';
    let rest = compact;
    const eqIdx = rest.indexOf('=');
    if (eqIdx >= 0) {
      destStr = rest.slice(0, eqIdx).toUpperCase();
      rest = rest.slice(eqIdx + 1);
    }
    let compStr = rest;
    let jumpStr = '';
    const semiIdx = rest.indexOf(';');
    if (semiIdx >= 0) {
      compStr = rest.slice(0, semiIdx);
      jumpStr = rest.slice(semiIdx + 1).toUpperCase();
    }
    const compKey = compStr.toUpperCase();

    const jumpBits = JUMP_TABLE[jumpStr];
    if (!jumpBits) {
      return {
        ok: false,
        error: `第 ${lineNumber} 行：未知跳转助记符 "${jumpStr}"`,
        instructions: [],
        symbols,
      };
    }

    const destA: 0 | 1 = destStr.includes('A') ? 1 : 0;
    const destD: 0 | 1 = destStr.includes('D') ? 1 : 0;
    const destM: 0 | 1 = destStr.includes('M') ? 1 : 0;
    const destVal = (destA << 2) | (destD << 1) | destM;
    const jumpVal = (jumpBits[0] << 2) | (jumpBits[1] << 1) | jumpBits[2];

    // Check Hebrew Univ Shift instruction first
    const shiftInfo = SHIFT_COMP_TABLE[compKey];
    if (shiftInfo) {
      const word =
        (0b101 << 13) | (shiftInfo.bits << 6) | (destVal << 3) | jumpVal;
      instructions.push({
        pc,
        lineNumber,
        source: text,
        word,
        binary: word.toString(2).padStart(16, '0'),
        hex: '0x' + word.toString(16).toUpperCase().padStart(4, '0'),
        kind: 'SHIFT',
        aBit: compKey.startsWith('M') ? 1 : 0,
        zx: 0,
        nx: 0,
        zy: 0,
        ny: 0,
        f: 0,
        no: 0,
        destA,
        destD,
        destM,
        jlt: jumpBits[0],
        jeq: jumpBits[1],
        jgt: jumpBits[2],
        shiftOp: shiftInfo.op,
      });
      continue;
    }

    const compInfo = COMP_TABLE[compKey];
    if (!compInfo) {
      return {
        ok: false,
        error: `第 ${lineNumber} 行：无法识别的 ALU 表达式 "${compStr}"`,
        instructions: [],
        symbols,
      };
    }

    const cNum = parseInt(compInfo.c, 2);
    const word =
      (0b111 << 13) |
      (compInfo.a << 12) |
      (cNum << 6) |
      (destVal << 3) |
      jumpVal;
    const bits = compInfo.c
      .split('')
      .map((ch) => (ch === '1' ? 1 : 0) as 0 | 1);
    instructions.push({
      pc,
      lineNumber,
      source: text,
      word,
      binary: word.toString(2).padStart(16, '0'),
      hex: '0x' + word.toString(16).toUpperCase().padStart(4, '0'),
      kind: 'C',
      aBit: compInfo.a,
      zx: bits[0],
      nx: bits[1],
      zy: bits[2],
      ny: bits[3],
      f: bits[4],
      no: bits[5],
      destA,
      destD,
      destM,
      jlt: jumpBits[0],
      jeq: jumpBits[1],
      jgt: jumpBits[2],
    });
  }

  return { ok: true, instructions, symbols };
}

export function createHackMachine(
  rom: HackDecodedInstruction[],
  initialRam?: Record<number, number>,
): HackMachineState {
  const ram = new Int16Array(HACK_KBD_ADDR + 1);
  if (initialRam) {
    for (const [k, v] of Object.entries(initialRam)) {
      const addr = Number(k);
      if (addr >= 0 && addr < ram.length) {
        ram[addr] = (v << 16) >> 16;
      }
    }
  }
  return {
    rom,
    ram,
    regA: 0,
    regD: 0,
    pc: 0,
    cycles: 0,
    screenDirty: true,
    lastTrace: {
      pc: 0,
      nextPc: 0,
      inst: rom[0] ?? null,
      inM: 0,
      muxAOut: 0,
      muxAMOut: 0,
      aluOut: 0,
      aluZr: 1,
      aluNg: 0,
      loadA: 0,
      loadD: 0,
      writeM: 0,
      addressM: 0,
      jumpTaken: false,
    },
  };
}

function evalAlu16(
  x: number,
  y: number,
  zx: 0 | 1,
  nx: 0 | 1,
  zy: 0 | 1,
  ny: 0 | 1,
  f: 0 | 1,
  no: 0 | 1,
): { out: number; zr: 0 | 1; ng: 0 | 1 } {
  let vx = zx ? 0 : x & 0xffff;
  if (nx) vx = ~vx & 0xffff;
  let vy = zy ? 0 : y & 0xffff;
  if (ny) vy = ~vy & 0xffff;
  let out = f ? (vx + vy) & 0xffff : vx & vy & 0xffff;
  if (no) out = ~out & 0xffff;
  const signed = (out << 16) >> 16;
  return {
    out: signed,
    zr: signed === 0 ? 1 : 0,
    ng: signed < 0 ? 1 : 0,
  };
}

/**
 * Advances the Hack CPU by N clock cycles in place (high performance for live MMIO screen painting).
 */
export function stepHackMachine(
  m: HackMachineState,
  steps = 1,
): HackMachineState {
  for (let s = 0; s < steps; s++) {
    if (m.pc < 0 || m.pc >= m.rom.length) {
      break;
    }
    const curPc = m.pc;
    const inst = m.rom[curPc];
    const addrM = m.regA & 0x7fff;
    const inM = addrM < m.ram.length ? m.ram[addrM] : 0;

    if (inst.kind === 'A') {
      const val = inst.word & 0x7fff;
      m.regA = val;
      m.pc = curPc + 1;
      m.cycles++;
      if (s === steps - 1) {
        m.lastTrace = {
          pc: curPc,
          nextPc: m.pc,
          inst,
          inM,
          muxAOut: val,
          muxAMOut: val,
          aluOut: val,
          aluZr: val === 0 ? 1 : 0,
          aluNg: 0,
          loadA: 1,
          loadD: 0,
          writeM: 0,
          addressM: val,
          jumpTaken: false,
        };
      }
      continue;
    }

    const muxAMOut = inst.aBit ? inM : m.regA;
    let aluOut: number;
    let aluZr: 0 | 1;
    let aluNg: 0 | 1;

    if (inst.kind === 'SHIFT' && inst.shiftOp) {
      const raw = inst.shiftOp.startsWith('D')
        ? m.regD
        : inst.shiftOp.startsWith('M')
          ? inM
          : m.regA;
      const shifted = inst.shiftOp.endsWith('<<')
        ? ((raw << 1) << 16) >> 16
        : raw >> 1;
      aluOut = shifted;
      aluZr = shifted === 0 ? 1 : 0;
      aluNg = shifted < 0 ? 1 : 0;
    } else {
      const r = evalAlu16(
        m.regD,
        muxAMOut,
        inst.zx,
        inst.nx,
        inst.zy,
        inst.ny,
        inst.f,
        inst.no,
      );
      aluOut = r.out;
      aluZr = r.zr;
      aluNg = r.ng;
    }

    const writeM = inst.destM;
    const loadD = inst.destD;
    const loadA = inst.destA;
    const prevA = m.regA;

    if (writeM && addrM < m.ram.length) {
      m.ram[addrM] = aluOut;
      if (
        addrM >= HACK_SCREEN_BASE &&
        addrM < HACK_SCREEN_BASE + HACK_SCREEN_WORDS
      ) {
        m.screenDirty = true;
      }
    }
    if (loadD) m.regD = aluOut;
    if (loadA) m.regA = aluOut;

    const pos = !aluZr && !aluNg;
    const jumpTaken = Boolean(
      (inst.jlt && aluNg) || (inst.jeq && aluZr) || (inst.jgt && pos),
    );
    m.pc = jumpTaken ? prevA & 0x7fff : curPc + 1;
    m.cycles++;

    if (s === steps - 1) {
      m.lastTrace = {
        pc: curPc,
        nextPc: m.pc,
        inst,
        inM,
        muxAOut: aluOut,
        muxAMOut,
        aluOut,
        aluZr,
        aluNg,
        loadA,
        loadD,
        writeM,
        addressM: addrM,
        jumpTaken,
      };
    }
  }
  return m;
}

export const HACK_PROGRAM_PRESETS: ReadonlyArray<HackProgramPreset> = [
  {
    id: 'rect-mmio',
    title: 'MMIO 显存绘矩形 (Rect)',
    badge: '0x4000 显存',
    description:
      '向 Screen MMIO (0x4000) 连续写入 48 行 48 像素宽的实心矩形，直观体验统一编址 I/O：写内存即点亮像素！',
    initialRam: { 0: 48 },
    code: `// 在 MMIO 显存 (SCREEN = 0x4000) 绘制 R0 行高、48px 宽矩形
@R0
D=M
@n
M=D          // n = 48 行
@SCREEN
D=A
@addr
M=D          // addr = 0x4000 (显存左上角)
(LOOP)
@n
D=M
@END
D;JEQ
// 每行写入连续 3 个 16-bit 字 (3 * 16 = 48 像素全黑 -1)
@addr
A=M
M=-1
A=A+1
M=-1
A=A+1
M=-1
// 显存每行跨度 32 字 (512px / 16 = 32)
@32
D=A
@addr
M=D+M
@n
M=M-1
@LOOP
0;JMP
(END)
@END
0;JMP`,
  },
  {
    id: 'fill-kbd',
    title: '键盘实时涂屏 (Fill MMIO)',
    badge: '0x6000 键盘',
    description:
      '轮询键盘寄存器 KBD (0x6000)：按住下方屏幕区域的键盘任意键将显存涂黑，松开按键逐行清白！',
    code: `// 经典 408 程序查询 I/O 演示：监听 KBD (0x6000) 控制 SCREEN (0x4000)
(LISTEN)
@KBD
D=M
@SET_BLACK
D;JNE
@color
M=0
@DRAW_INIT
0;JMP
(SET_BLACK)
@color
M=-1
(DRAW_INIT)
@SCREEN
D=A
@ptr
M=D
@2048
D=A
@cnt
M=D
(DRAW_LOOP)
@cnt
D=M
@LISTEN
D;JEQ
@color
D=M
@ptr
A=M
M=D
@ptr
M=M+1
@cnt
M=M-1
@DRAW_LOOP
0;JMP`,
  },
  {
    id: 'shift-pattern',
    title: '希伯来移位光纹 (Shift MMIO)',
    badge: '扩展指令 <<',
    description:
      '使用希伯来大学扩展版 Hack 移位指令 D=D<< 与斜向像素模式，在显存绘出斜条纹与位图图案。',
    code: `// 利用扩展移位指令 D=D<< 在显存生成对角斜纹位图
@SCREEN
D=A
@ptr
M=D
@1
D=A
@pat
M=D
@1024
D=A
@cnt
M=D
(WAVE)
@cnt
D=M
@HALT
D;JEQ
@pat
D=M
@ptr
A=M
M=D          // 写入当前移位像素字
@pat
D=M
D=D<<        // 希伯来扩展指令：左移 1 位！
@RESET_PAT
D;JEQ
@pat
M=D
@NEXT
0;JMP
(RESET_PAT)
@1
D=A
@pat
M=D
(NEXT)
@ptr
M=M+1
@cnt
M=M-1
@WAVE
0;JMP
(HALT)
@HALT
0;JMP`,
  },
  {
    id: 'mult-loop',
    title: '循环乘法 R0×R1→R2 (Mult)',
    badge: '单步硬件透视',
    description:
      '计算 R0(6) × R1(7) → R2(42)，最适合逐拍点击「单步」观察 A/D 寄存器、Mux16 与 ALU 6 控制位如何协同。',
    initialRam: { 0: 6, 1: 7, 2: 0 },
    code: `// 计算 R2 = R0 * R1 (默认 R0=6, R1=7 -> R2=42)
@R2
M=0
@R1
D=M
@i
M=D
(LOOP)
@i
D=M
@END
D;JEQ
@R0
D=M
@R2
M=D+M
@i
M=M-1
@LOOP
0;JMP
(END)
@END
0;JMP`,
  },
];
