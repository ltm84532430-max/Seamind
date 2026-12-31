// Pure TypeScript M3 Multi-Target Compiler Backends for CS408 Compiler & Stack VM Lab.
//
// Lowers the canonical `VmInstruction[]` (with exact `vmIndex` and `sourceLine` mapping) into:
//   Pane 3 IR targets  : 'hack-vm' | 'py-bytecode' | 'llvm-ir'
//   Pane 4 ISA targets : 'hack-asm' | 'riscv32' | 'x86-64'
//
// Every emitted line carries `vmIndex` and `sourceLine` so 4-column synchronized highlighting
// and step-by-step VM execution work identically across all IR and ISA targets.

import type { VmInstruction } from './fullstack-compiler';

export type IrTargetId = 'hack-vm' | 'py-bytecode' | 'llvm-ir';
export type IsaTargetId = 'hack-asm' | 'riscv32' | 'x86-64';

export interface TargetMeta<T extends string> {
  id: T;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
}

export const IR_TARGETS: ReadonlyArray<TargetMeta<IrTargetId>> = [
  {
    id: 'hack-vm',
    label: 'Hack 栈式 VM',
    shortLabel: 'VM',
    badge: 'Stack IR',
    description:
      'Nand2Tetris 标准 16 位栈式虚拟机中间表示（push/pop/call/return）',
  },
  {
    id: 'py-bytecode',
    label: 'Python 字节码',
    shortLabel: 'PyBC',
    badge: 'CPython dis',
    description:
      '模拟 CPython dis 栈式字节码（LOAD_CONST / LOAD_FAST / BINARY_OP / CALL）',
  },
  {
    id: 'llvm-ir',
    label: 'LLVM SSA IR',
    shortLabel: 'LLVM',
    badge: 'SSA 3-Addr',
    description: '由栈式 IR 提升至静态单赋值（SSA）三地址虚拟寄存器形式',
  },
];

export const ISA_TARGETS: ReadonlyArray<TargetMeta<IsaTargetId>> = [
  {
    id: 'hack-asm',
    label: 'Hack 汇编 / 16b',
    shortLabel: 'Hack',
    badge: '16-bit',
    description: 'Nand2Tetris Hack 16 位指令集与真实 16 位二进制机器码',
  },
  {
    id: 'riscv32',
    label: 'RISC-V (RV32I)',
    shortLabel: 'RV32I',
    badge: '32-bit RISC',
    description: '32 位 RISC-V 精简指令集汇编与标准 32 位十六进制机器码编码',
  },
  {
    id: 'x86-64',
    label: 'x86-64 (Intel)',
    shortLabel: 'x86-64',
    badge: '64-bit CISC',
    description: 'x86-64 System V / Intel 语法汇编与变长字节码前缀对照',
  },
];

export interface TargetIrLine {
  index: number;
  gutter: string;
  text: string;
  meta?: string;
  vmIndex: number;
  sourceLine: number;
}

export interface TargetIsaLine {
  index: number;
  addr: string;
  text: string;
  encoding: string;
  vmIndex: number;
  sourceLine: number;
  isLabel?: boolean;
}

// ── 1. CPython `dis`-style Stack Bytecode Lowering ──────────────────────────

export function lowerVmToPyBytecode(vmLines: VmInstruction[]): TargetIrLine[] {
  const out: TargetIrLine[] = [];
  let offset = 0;

  const pushOp = (
    text: string,
    vmIndex: number,
    sourceLine: number,
    meta?: string,
    byteLen = 2,
  ) => {
    out.push({
      index: out.length,
      gutter: byteLen === 0 ? '·' : String(offset),
      text,
      meta,
      vmIndex,
      sourceLine,
    });
    offset += byteLen;
  };

  for (const v of vmLines) {
    switch (v.op) {
      case 'function': {
        offset = 0;
        pushOp(
          `Disassembly of <code ${v.arg1 ?? 'fn'}> (locals=${v.arg2 ?? 0}):`,
          v.index,
          v.sourceLine,
          undefined,
          0,
        );
        break;
      }
      case 'push': {
        const seg = v.arg1 ?? 'constant';
        const idx = v.arg2 ?? 0;
        if (seg === 'constant') {
          pushOp(`LOAD_CONST       ${idx}`, v.index, v.sourceLine, `(${idx})`);
        } else if (seg === 'local') {
          pushOp(
            `LOAD_FAST        ${idx}`,
            v.index,
            v.sourceLine,
            `(local_${idx})`,
          );
        } else if (seg === 'argument') {
          pushOp(
            `LOAD_FAST        ${idx}`,
            v.index,
            v.sourceLine,
            `(arg_${idx})`,
          );
        } else if (seg === 'this') {
          pushOp(
            `LOAD_ATTR        field_${idx}`,
            v.index,
            v.sourceLine,
            '(self)',
          );
        } else if (seg === 'that') {
          pushOp(`BINARY_SUBSCR    ${idx}`, v.index, v.sourceLine, '(heap)');
        } else if (seg === 'pointer') {
          pushOp(
            idx === 0 ? 'LOAD_FAST        self' : 'LOAD_FAST        that',
            v.index,
            v.sourceLine,
          );
        } else {
          pushOp(`LOAD_GLOBAL      ${seg}_${idx}`, v.index, v.sourceLine);
        }
        break;
      }
      case 'pop': {
        const seg = v.arg1 ?? 'local';
        const idx = v.arg2 ?? 0;
        if (seg === 'temp') {
          pushOp('POP_TOP', v.index, v.sourceLine, '(discard)');
        } else if (seg === 'local' || seg === 'argument') {
          pushOp(
            `STORE_FAST       ${idx}`,
            v.index,
            v.sourceLine,
            `(${seg}_${idx})`,
          );
        } else if (seg === 'this') {
          pushOp(
            `STORE_ATTR       field_${idx}`,
            v.index,
            v.sourceLine,
            '(self)',
          );
        } else if (seg === 'that') {
          pushOp('STORE_SUBSCR', v.index, v.sourceLine);
        } else {
          pushOp(`STORE_GLOBAL     ${seg}_${idx}`, v.index, v.sourceLine);
        }
        break;
      }
      case 'add':
        pushOp('BINARY_OP        0 (+)', v.index, v.sourceLine);
        break;
      case 'sub':
        pushOp('BINARY_OP        10 (-)', v.index, v.sourceLine);
        break;
      case 'and':
        pushOp('BINARY_OP        1 (&)', v.index, v.sourceLine);
        break;
      case 'or':
        pushOp('BINARY_OP        7 (|)', v.index, v.sourceLine);
        break;
      case 'neg':
        pushOp('UNARY_NEGATIVE', v.index, v.sourceLine);
        break;
      case 'not':
        pushOp('UNARY_NOT', v.index, v.sourceLine);
        break;
      case 'shiftleft':
        pushOp('BINARY_OP        3 (<< 1)', v.index, v.sourceLine);
        break;
      case 'shiftright':
        pushOp('BINARY_OP        9 (>> 1)', v.index, v.sourceLine);
        break;
      case 'eq':
        pushOp('COMPARE_OP       ==', v.index, v.sourceLine);
        break;
      case 'lt':
        pushOp('COMPARE_OP       <', v.index, v.sourceLine);
        break;
      case 'gt':
        pushOp('COMPARE_OP       >', v.index, v.sourceLine);
        break;
      case 'label':
        pushOp(`${v.arg1 ?? 'L'}:`, v.index, v.sourceLine, undefined, 0);
        break;
      case 'goto':
        pushOp(`JUMP_ABSOLUTE    ${v.arg1 ?? 'L'}`, v.index, v.sourceLine);
        break;
      case 'if-goto':
        pushOp(`POP_JUMP_IF_TRUE ${v.arg1 ?? 'L'}`, v.index, v.sourceLine);
        break;
      case 'call':
        pushOp(
          `CALL             ${v.arg1 ?? 'fn'} (${v.arg2 ?? 0} args)`,
          v.index,
          v.sourceLine,
          undefined,
          4,
        );
        break;
      case 'return':
        pushOp('RETURN_VALUE', v.index, v.sourceLine);
        break;
      default:
        pushOp(`NOP              ; ${v.text}`, v.index, v.sourceLine);
    }
  }

  return out;
}

// ── 2. Stack-to-SSA LLVM IR Lifting ─────────────────────────────────────────

export function lowerVmToLlvmIr(vmLines: VmInstruction[]): TargetIrLine[] {
  const out: TargetIrLine[] = [];
  let regSeq = 0;
  let stack: string[] = [];
  let inFunc = false;

  const nextReg = () => `%t${++regSeq}`;
  const popVal = () => stack.pop() ?? '0';
  const emit = (
    text: string,
    vmIndex: number,
    sourceLine: number,
    isHeader = false,
  ) => {
    out.push({
      index: out.length,
      gutter: isHeader ? '·' : String(out.length),
      text,
      vmIndex,
      sourceLine,
    });
  };

  for (const v of vmLines) {
    switch (v.op) {
      case 'function': {
        if (inFunc) {
          emit('}', v.index, v.sourceLine, true);
        }
        inFunc = true;
        regSeq = 0;
        stack = [];
        const fnName = v.arg1 ?? 'fn';
        const nLocals = v.arg2 ?? 0;
        emit(`define i32 @${fnName}(...) {`, v.index, v.sourceLine, true);
        emit('entry:', v.index, v.sourceLine, true);
        for (let k = 0; k < nLocals; k++) {
          emit(`  %lcl${k} = alloca i32`, v.index, v.sourceLine);
        }
        break;
      }
      case 'push': {
        const seg = v.arg1 ?? 'constant';
        const idx = v.arg2 ?? 0;
        if (seg === 'constant') {
          stack.push(String(idx));
        } else if (seg === 'local') {
          const r = nextReg();
          emit(`  ${r} = load i32, ptr %lcl${idx}`, v.index, v.sourceLine);
          stack.push(r);
        } else if (seg === 'argument') {
          stack.push(`%arg${idx}`);
        } else if (seg === 'this') {
          const p = nextReg();
          const r = nextReg();
          emit(
            `  ${p} = getelementptr i32, ptr %this, i32 ${idx}`,
            v.index,
            v.sourceLine,
          );
          emit(`  ${r} = load i32, ptr ${p}`, v.index, v.sourceLine);
          stack.push(r);
        } else if (seg === 'pointer') {
          stack.push(idx === 0 ? '%this' : '%that');
        } else {
          const r = nextReg();
          emit(`  ${r} = load i32, ptr @${seg}.${idx}`, v.index, v.sourceLine);
          stack.push(r);
        }
        break;
      }
      case 'pop': {
        const val = popVal();
        const seg = v.arg1 ?? 'local';
        const idx = v.arg2 ?? 0;
        if (seg === 'local') {
          emit(`  store i32 ${val}, ptr %lcl${idx}`, v.index, v.sourceLine);
        } else if (seg === 'this') {
          const p = nextReg();
          emit(
            `  ${p} = getelementptr i32, ptr %this, i32 ${idx}`,
            v.index,
            v.sourceLine,
          );
          emit(`  store i32 ${val}, ptr ${p}`, v.index, v.sourceLine);
        } else if (seg === 'pointer') {
          emit(
            `  ; set ${idx === 0 ? '%this' : '%that'} = ${val}`,
            v.index,
            v.sourceLine,
          );
        } else if (seg !== 'temp') {
          emit(`  store i32 ${val}, ptr @${seg}.${idx}`, v.index, v.sourceLine);
        }
        break;
      }
      case 'add':
      case 'sub':
      case 'and':
      case 'or': {
        const b = popVal();
        const a = popVal();
        const r = nextReg();
        emit(`  ${r} = ${v.op} i32 ${a}, ${b}`, v.index, v.sourceLine);
        stack.push(r);
        break;
      }
      case 'neg': {
        const a = popVal();
        const r = nextReg();
        emit(`  ${r} = sub i32 0, ${a}`, v.index, v.sourceLine);
        stack.push(r);
        break;
      }
      case 'not': {
        const a = popVal();
        const r = nextReg();
        emit(`  ${r} = xor i32 ${a}, -1`, v.index, v.sourceLine);
        stack.push(r);
        break;
      }
      case 'shiftleft': {
        const a = popVal();
        const r = nextReg();
        emit(`  ${r} = shl i32 ${a}, 1`, v.index, v.sourceLine);
        stack.push(r);
        break;
      }
      case 'shiftright': {
        const a = popVal();
        const r = nextReg();
        emit(`  ${r} = ashr i32 ${a}, 1`, v.index, v.sourceLine);
        stack.push(r);
        break;
      }
      case 'eq':
      case 'lt':
      case 'gt': {
        const b = popVal();
        const a = popVal();
        const pred = v.op === 'eq' ? 'eq' : v.op === 'lt' ? 'slt' : 'sgt';
        const r = nextReg();
        emit(`  ${r} = icmp ${pred} i32 ${a}, ${b}`, v.index, v.sourceLine);
        stack.push(r);
        break;
      }
      case 'label':
        emit(`${v.arg1 ?? 'L'}:`, v.index, v.sourceLine, true);
        break;
      case 'goto':
        emit(`  br label %${v.arg1 ?? 'L'}`, v.index, v.sourceLine);
        break;
      case 'if-goto': {
        const cond = popVal();
        emit(
          `  br i1 ${cond}, label %${v.arg1 ?? 'L'}, label %fallthrough`,
          v.index,
          v.sourceLine,
        );
        break;
      }
      case 'call': {
        const nArgs = v.arg2 ?? 0;
        const args: string[] = [];
        for (let k = 0; k < nArgs; k++) args.unshift(popVal());
        const r = nextReg();
        const argSig = args.map((a) => `i32 ${a}`).join(', ');
        emit(
          `  ${r} = call i32 @${v.arg1 ?? 'fn'}(${argSig})`,
          v.index,
          v.sourceLine,
        );
        stack.push(r);
        break;
      }
      case 'return': {
        const val = popVal();
        emit(`  ret i32 ${val}`, v.index, v.sourceLine);
        break;
      }
    }
  }
  if (inFunc) {
    const last = vmLines[vmLines.length - 1];
    emit('}', last?.index ?? 0, last?.sourceLine ?? 1, true);
  }
  return out;
}

// ── 3. RISC-V (RV32I) Assembly + Authentic 32-bit Hex Encoding ──────────────

function rvHex(word: number): string {
  return '0x' + (word >>> 0).toString(16).padStart(8, '0');
}

// Standard RV32I encoder helpers (opcode, funct3, funct7, rd, rs1, rs2, imm)
function encR(
  funct7: number,
  rs2: number,
  rs1: number,
  funct3: number,
  rd: number,
  op = 0x33,
): string {
  return rvHex(
    ((funct7 & 0x7f) << 25) |
      ((rs2 & 31) << 20) |
      ((rs1 & 31) << 15) |
      ((funct3 & 7) << 12) |
      ((rd & 31) << 7) |
      (op & 0x7f),
  );
}
function encI(
  imm: number,
  rs1: number,
  funct3: number,
  rd: number,
  op = 0x13,
): string {
  return rvHex(
    ((imm & 0xfff) << 20) |
      ((rs1 & 31) << 15) |
      ((funct3 & 7) << 12) |
      ((rd & 31) << 7) |
      (op & 0x7f),
  );
}
function encS(
  imm: number,
  rs2: number,
  rs1: number,
  funct3 = 2,
  op = 0x23,
): string {
  const hi = (imm >> 5) & 0x7f;
  const lo = imm & 0x1f;
  return rvHex(
    (hi << 25) |
      ((rs2 & 31) << 20) |
      ((rs1 & 31) << 15) |
      ((funct3 & 7) << 12) |
      (lo << 7) |
      (op & 0x7f),
  );
}

// Register numbers: x0=zero, x1=ra, x2=sp, x5=t0, x6=t1, x8=s0(fp), x9=s1(arg), x10=a0, x18=s2(this)
const RV_ZERO = 0;
const RV_RA = 1;
const RV_SP = 2;
const RV_T0 = 5;
const RV_T1 = 6;
const RV_FP = 8;
const RV_S1 = 9;
const RV_A0 = 10;
const RV_S2 = 18;

export function lowerVmToRiscV32(vmLines: VmInstruction[]): TargetIsaLine[] {
  const out: TargetIsaLine[] = [];
  let pc = 0x00400000;

  const emitLabel = (label: string, v: VmInstruction) => {
    out.push({
      index: out.length,
      addr: '·',
      text: `${label}:`,
      encoding: '',
      vmIndex: v.index,
      sourceLine: v.sourceLine,
      isLabel: true,
    });
  };
  const emitInst = (text: string, encoding: string, v: VmInstruction) => {
    out.push({
      index: out.length,
      addr: '0x' + pc.toString(16),
      text: `  ${text}`,
      encoding,
      vmIndex: v.index,
      sourceLine: v.sourceLine,
    });
    pc += 4;
  };
  const pushT0 = (v: VmInstruction) => {
    emitInst('addi sp, sp, -4', encI(-4, RV_SP, 0, RV_SP), v);
    emitInst('sw   t0, 0(sp)', encS(0, RV_T0, RV_SP), v);
  };
  const popReg = (regName: string, regNum: number, v: VmInstruction) => {
    emitInst(`lw   ${regName}, 0(sp)`, encI(0, RV_SP, 2, regNum, 0x03), v);
    emitInst('addi sp, sp, 4', encI(4, RV_SP, 0, RV_SP), v);
  };

  for (const v of vmLines) {
    switch (v.op) {
      case 'function': {
        const fn = (v.arg1 ?? 'fn').replace(/\./g, '_');
        const frameBytes = (v.arg2 ?? 0) * 4 + 8;
        emitLabel(fn, v);
        emitInst(
          `addi sp, sp, -${frameBytes}`,
          encI(-frameBytes, RV_SP, 0, RV_SP),
          v,
        );
        emitInst(
          `sw   ra, ${frameBytes - 4}(sp)`,
          encS(frameBytes - 4, RV_RA, RV_SP),
          v,
        );
        emitInst(
          `sw   s0, ${frameBytes - 8}(sp)`,
          encS(frameBytes - 8, RV_FP, RV_SP),
          v,
        );
        emitInst(
          `addi s0, sp, ${frameBytes}`,
          encI(frameBytes, RV_SP, 0, RV_FP),
          v,
        );
        break;
      }
      case 'push': {
        const seg = v.arg1 ?? 'constant';
        const idx = v.arg2 ?? 0;
        if (seg === 'constant') {
          emitInst(`addi t0, zero, ${idx}`, encI(idx, RV_ZERO, 0, RV_T0), v);
        } else if (seg === 'local') {
          const off = -(idx + 3) * 4;
          emitInst(`lw   t0, ${off}(s0)`, encI(off, RV_FP, 2, RV_T0, 0x03), v);
        } else if (seg === 'argument') {
          emitInst(
            `lw   t0, ${idx * 4}(s1)`,
            encI(idx * 4, RV_S1, 2, RV_T0, 0x03),
            v,
          );
        } else if (seg === 'this') {
          emitInst(
            `lw   t0, ${idx * 4}(s2)`,
            encI(idx * 4, RV_S2, 2, RV_T0, 0x03),
            v,
          );
        } else {
          emitInst(
            `addi t0, s2, ${idx * 4}`,
            encI(idx * 4, RV_S2, 0, RV_T0),
            v,
          );
        }
        pushT0(v);
        break;
      }
      case 'pop': {
        popReg('t0', RV_T0, v);
        const seg = v.arg1 ?? 'local';
        const idx = v.arg2 ?? 0;
        if (seg === 'local') {
          const off = -(idx + 3) * 4;
          emitInst(`sw   t0, ${off}(s0)`, encS(off, RV_T0, RV_FP), v);
        } else if (seg === 'this') {
          emitInst(`sw   t0, ${idx * 4}(s2)`, encS(idx * 4, RV_T0, RV_S2), v);
        } else if (seg === 'pointer' && idx === 0) {
          emitInst('addi s2, t0, 0', encI(0, RV_T0, 0, RV_S2), v);
        }
        break;
      }
      case 'add':
      case 'sub':
      case 'and':
      case 'or': {
        popReg('t1', RV_T1, v);
        popReg('t0', RV_T0, v);
        const map: Record<string, [number, number]> = {
          add: [0x00, 0],
          sub: [0x20, 0],
          and: [0x00, 7],
          or: [0x00, 6],
        };
        const [f7, f3] = map[v.op];
        emitInst(
          `${v.op.padEnd(4)} t0, t0, t1`,
          encR(f7, RV_T1, RV_T0, f3, RV_T0),
          v,
        );
        pushT0(v);
        break;
      }
      case 'neg':
        popReg('t0', RV_T0, v);
        emitInst('sub  t0, zero, t0', encR(0x20, RV_T0, RV_ZERO, 0, RV_T0), v);
        pushT0(v);
        break;
      case 'not':
        popReg('t0', RV_T0, v);
        emitInst('xori t0, t0, -1', encI(-1, RV_T0, 4, RV_T0), v);
        pushT0(v);
        break;
      case 'shiftleft':
        popReg('t0', RV_T0, v);
        emitInst('slli t0, t0, 1', encI(1, RV_T0, 1, RV_T0), v);
        pushT0(v);
        break;
      case 'shiftright':
        popReg('t0', RV_T0, v);
        emitInst('srai t0, t0, 1', encI(0x401, RV_T0, 5, RV_T0), v);
        pushT0(v);
        break;
      case 'lt':
      case 'gt':
      case 'eq': {
        popReg('t1', RV_T1, v);
        popReg('t0', RV_T0, v);
        if (v.op === 'lt') {
          emitInst('slt  t0, t0, t1', encR(0x00, RV_T1, RV_T0, 2, RV_T0), v);
        } else if (v.op === 'gt') {
          emitInst('slt  t0, t1, t0', encR(0x00, RV_T0, RV_T1, 2, RV_T0), v);
        } else {
          emitInst('sub  t0, t0, t1', encR(0x20, RV_T1, RV_T0, 0, RV_T0), v);
          emitInst('sltiu t0, t0, 1', encI(1, RV_T0, 3, RV_T0), v);
        }
        emitInst('sub  t0, zero, t0', encR(0x20, RV_T0, RV_ZERO, 0, RV_T0), v);
        pushT0(v);
        break;
      }
      case 'label':
        emitLabel(v.arg1 ?? 'L', v);
        break;
      case 'goto':
        emitInst(`jal  zero, ${v.arg1 ?? 'L'}`, '0x0000006f', v);
        break;
      case 'if-goto':
        popReg('t0', RV_T0, v);
        emitInst(`bne  t0, zero, ${v.arg1 ?? 'L'}`, '0x00029063', v);
        break;
      case 'call': {
        const target = (v.arg1 ?? 'fn').replace(/\./g, '_');
        emitInst(`jal  ra, ${target}`, '0x000000ef', v);
        emitInst('addi t0, a0, 0', encI(0, RV_A0, 0, RV_T0), v);
        pushT0(v);
        break;
      }
      case 'return':
        popReg('a0', RV_A0, v);
        emitInst('addi sp, s0, 0', encI(0, RV_FP, 0, RV_SP), v);
        emitInst('lw   ra, -4(s0)', encI(-4, RV_FP, 2, RV_RA, 0x03), v);
        emitInst('lw   s0, -8(s0)', encI(-8, RV_FP, 2, RV_FP, 0x03), v);
        emitInst('jalr zero, 0(ra)', encI(0, RV_RA, 0, RV_ZERO, 0x67), v);
        break;
    }
  }
  return out;
}

// ── 4. x86-64 (Intel Syntax) Assembly + Compact Bytecode Preview ────────────

export function lowerVmToX86_64(vmLines: VmInstruction[]): TargetIsaLine[] {
  const out: TargetIsaLine[] = [];
  let rip = 0x1000;

  const emitLabel = (label: string, v: VmInstruction) => {
    out.push({
      index: out.length,
      addr: '·',
      text: `${label}:`,
      encoding: '',
      vmIndex: v.index,
      sourceLine: v.sourceLine,
      isLabel: true,
    });
  };
  const emitInst = (text: string, bytes: string, v: VmInstruction) => {
    const byteCount = bytes.trim() ? bytes.trim().split(/\s+/).length : 1;
    out.push({
      index: out.length,
      addr: '0x' + rip.toString(16),
      text: `  ${text}`,
      encoding: bytes,
      vmIndex: v.index,
      sourceLine: v.sourceLine,
    });
    rip += byteCount;
  };

  for (const v of vmLines) {
    switch (v.op) {
      case 'function': {
        const fn = (v.arg1 ?? 'fn').replace(/\./g, '_');
        const bytes = (v.arg2 ?? 0) * 8;
        emitLabel(fn, v);
        emitInst('push rbp', '55', v);
        emitInst('mov  rbp, rsp', '48 89 e5', v);
        if (bytes > 0) {
          emitInst(
            `sub  rsp, ${bytes}`,
            `48 83 ec ${bytes.toString(16).padStart(2, '0')}`,
            v,
          );
        }
        break;
      }
      case 'push': {
        const seg = v.arg1 ?? 'constant';
        const idx = v.arg2 ?? 0;
        if (seg === 'constant') {
          emitInst(
            `push ${idx}`,
            idx < 128 ? `6a ${idx.toString(16).padStart(2, '0')}` : '68 ..',
            v,
          );
        } else if (seg === 'local') {
          const off = (idx + 1) * 8;
          emitInst(`mov  rax, [rbp-${off}]`, '48 8b 45 ..', v);
          emitInst('push rax', '50', v);
        } else if (seg === 'argument') {
          const off = (idx + 2) * 8;
          emitInst(`mov  rax, [rbp+${off}]`, '48 8b 45 ..', v);
          emitInst('push rax', '50', v);
        } else if (seg === 'this') {
          emitInst(`mov  rax, [r12+${idx * 8}]`, '49 8b 44 24 ..', v);
          emitInst('push rax', '50', v);
        } else {
          emitInst('push r12', '41 54', v);
        }
        break;
      }
      case 'pop': {
        const seg = v.arg1 ?? 'local';
        const idx = v.arg2 ?? 0;
        emitInst('pop  rax', '58', v);
        if (seg === 'local') {
          emitInst(`mov  [rbp-${(idx + 1) * 8}], rax`, '48 89 45 ..', v);
        } else if (seg === 'this') {
          emitInst(`mov  [r12+${idx * 8}], rax`, '49 89 44 24 ..', v);
        } else if (seg === 'pointer' && idx === 0) {
          emitInst('mov  r12, rax', '49 89 c4', v);
        }
        break;
      }
      case 'add':
      case 'sub':
      case 'and':
      case 'or': {
        emitInst('pop  rbx', '5b', v);
        emitInst('pop  rax', '58', v);
        const bytesMap: Record<string, string> = {
          add: '48 01 d8',
          sub: '48 29 d8',
          and: '48 21 d8',
          or: '48 09 d8',
        };
        emitInst(`${v.op.padEnd(4)} rax, rbx`, bytesMap[v.op], v);
        emitInst('push rax', '50', v);
        break;
      }
      case 'neg':
        emitInst('neg  qword [rsp]', '48 f7 1c 24', v);
        break;
      case 'not':
        emitInst('not  qword [rsp]', '48 f7 14 24', v);
        break;
      case 'shiftleft':
        emitInst('shl  qword [rsp], 1', '48 d1 24 24', v);
        break;
      case 'shiftright':
        emitInst('sar  qword [rsp], 1', '48 d1 3c 24', v);
        break;
      case 'eq':
      case 'lt':
      case 'gt': {
        emitInst('pop  rbx', '5b', v);
        emitInst('pop  rax', '58', v);
        emitInst('cmp  rax, rbx', '48 39 d8', v);
        const setcc = v.op === 'eq' ? 'sete' : v.op === 'lt' ? 'setl' : 'setg';
        emitInst(`${setcc} al`, '0f 9c c0', v);
        emitInst('movzx rax, al', '48 0f b6 c0', v);
        emitInst('neg  rax', '48 f7 d8', v);
        emitInst('push rax', '50', v);
        break;
      }
      case 'label':
        emitLabel(v.arg1 ?? 'L', v);
        break;
      case 'goto':
        emitInst(`jmp  ${v.arg1 ?? 'L'}`, 'e9 ..', v);
        break;
      case 'if-goto':
        emitInst('pop  rax', '58', v);
        emitInst('test rax, rax', '48 85 c0', v);
        emitInst(`jnz  ${v.arg1 ?? 'L'}`, '0f 85 ..', v);
        break;
      case 'call': {
        const target = (v.arg1 ?? 'fn').replace(/\./g, '_');
        emitInst(`call ${target}`, 'e8 ..', v);
        emitInst('push rax', '50', v);
        break;
      }
      case 'return':
        emitInst('pop  rax', '58', v);
        emitInst('leave', 'c9', v);
        emitInst('ret', 'c3', v);
        break;
    }
  }
  return out;
}
