import { describe, expect, it } from 'vitest';
import {
  compileFullStack,
  FULLSTACK_PRESETS,
  simulateStackVm,
} from '../src/cs408/engines/fullstack-compiler';
import {
  COMPILER_LANGUAGES,
  compileMultiLangFullStack,
  transpileJackToLanguage,
  type CompilerLang,
} from '../src/cs408/engines/multi-lang-compiler';
import {
  lowerVmToLlvmIr,
  lowerVmToPyBytecode,
  lowerVmToRiscV32,
  lowerVmToX86_64,
} from '../src/cs408/engines/multi-target-backend';

const ALL_LANGS: CompilerLang[] = COMPILER_LANGUAGES.map((l) => l.id);

describe('CS408 Multi-Language Compiler Bridge (M1 transpiler + M2 subset frontends)', () => {
  for (const preset of FULLSTACK_PRESETS) {
    describe(`preset: ${preset.id}`, () => {
      const baseCompile = compileFullStack(preset.code);
      const baseTrace = simulateStackVm(baseCompile.vmLines, 400);
      const expectedOutputs = baseTrace[baseTrace.length - 1]?.outputs ?? [];

      for (const lang of ALL_LANGS) {
        it(`transpiles (M1) and directly compiles (M2) with identical VM output in ${lang}`, () => {
          expect(baseCompile.ok).toBe(true);

          const transpiled = transpileJackToLanguage(preset.code, lang);
          expect(transpiled.ok).toBe(true);
          expect(transpiled.code.trim().length).toBeGreaterThan(10);
          expect(transpiled.lines.length).toBeGreaterThan(3);

          const recompiled = compileMultiLangFullStack(transpiled.code, lang);
          if (!recompiled.ok) {
            throw new Error(
              `[${preset.id} -> ${lang}] compile failed: ${recompiled.error}\n--- TRANSPILED ---\n${transpiled.code}\n--- LOWERED ---\n${recompiled.loweredJack}`,
            );
          }

          const trace = simulateStackVm(recompiled.vmLines, 400);
          const gotOutputs = trace[trace.length - 1]?.outputs ?? [];
          if (JSON.stringify(gotOutputs) !== JSON.stringify(expectedOutputs)) {
            throw new Error(
              `[${preset.id} -> ${lang}] got=${JSON.stringify(gotOutputs)} expected=${JSON.stringify(expectedOutputs)}\n--- TRANSPILED ---\n${transpiled.code}\n--- LOWERED ---\n${recompiled.loweredJack}`,
            );
          }
          expect(gotOutputs).toEqual(expectedOutputs);
        });
      }
    });
  }

  it('compiles hand-written custom Python, Rust, and R programs directly to Stack VM', () => {
    const py = `
def main():
    x = 3
    y = 4
    print(x * x + y * y)
`;
    const pyRes = compileMultiLangFullStack(py, 'python');
    expect(pyRes.ok).toBe(true);
    const pyTrace = simulateStackVm(pyRes.vmLines, 120);
    expect(pyTrace[pyTrace.length - 1]?.outputs).toEqual(['25']);

    const rs = `
fn main() {
    let mut i: i32 = 1;
    let mut s: i32 = 0;
    while i < 5 {
        s = s + i;
        i = i + 1;
    }
    println!("{}", s);
}
`;
    const rsRes = compileMultiLangFullStack(rs, 'rust');
    expect(rsRes.ok).toBe(true);
    const rsTrace = simulateStackVm(rsRes.vmLines, 200);
    expect(rsTrace[rsTrace.length - 1]?.outputs).toEqual(['10']);

    const rCode = `
double_add <- function(a, b) {
    return((a + b) * 2)
}

main <- function() {
    ans <- double_add(3, 5)
    cat(ans, "\\n")
}
`;
    const rRes = compileMultiLangFullStack(rCode, 'r');
    expect(rRes.ok).toBe(true);
    const rTrace = simulateStackVm(rRes.vmLines, 200);
    expect(rTrace[rTrace.length - 1]?.outputs).toEqual(['16']);
  });
});

describe('CS408 M3 Multi-Target Backends (Py Bytecode, LLVM IR, RISC-V RV32I, x86-64)', () => {
  const fibPreset = FULLSTACK_PRESETS.find((p) => p.id === 'fib-recursion')!;
  const compiled = compileFullStack(fibPreset.code);

  it('lowers Stack VM IR to CPython-style bytecode preserving vmIndex and sourceLine', () => {
    const pybc = lowerVmToPyBytecode(compiled.vmLines);
    expect(pybc.length).toBeGreaterThan(15);
    expect(pybc.some((l) => l.text.includes('LOAD_CONST'))).toBe(true);
    expect(pybc.some((l) => l.text.includes('CALL'))).toBe(true);
    expect(pybc.some((l) => l.text.includes('RETURN_VALUE'))).toBe(true);
    for (const row of pybc) {
      expect(row.vmIndex).toBeGreaterThanOrEqual(0);
      expect(row.sourceLine).toBeGreaterThanOrEqual(1);
    }
  });

  it('lifts Stack VM IR to SSA LLVM IR with define/icmp/call/ret instructions', () => {
    const llvm = lowerVmToLlvmIr(compiled.vmLines);
    expect(llvm.some((l) => l.text.startsWith('define i32 @Main.fib'))).toBe(
      true,
    );
    expect(llvm.some((l) => l.text.includes('icmp slt'))).toBe(true);
    expect(llvm.some((l) => l.text.includes('call i32 @Main.fib'))).toBe(true);
    expect(llvm.some((l) => l.text.includes('ret i32'))).toBe(true);
  });

  it('emits RISC-V RV32I assembly with valid 32-bit hex instruction words', () => {
    const rv = lowerVmToRiscV32(compiled.vmLines);
    const insts = rv.filter((r) => !r.isLabel);
    expect(insts.length).toBeGreaterThan(25);
    expect(insts.some((r) => r.text.includes('addi sp, sp,'))).toBe(true);
    expect(insts.some((r) => r.text.includes('jal  ra, Main_fib'))).toBe(true);
    for (const inst of insts) {
      expect(inst.encoding).toMatch(/^0x[0-9a-f]{8}$/i);
    }
  });

  it('emits x86-64 Intel assembly with prologue/epilogue and opcode bytes', () => {
    const x86 = lowerVmToX86_64(compiled.vmLines);
    const insts = x86.filter((r) => !r.isLabel);
    expect(insts.length).toBeGreaterThan(20);
    expect(insts.some((r) => r.text.includes('push rbp'))).toBe(true);
    expect(insts.some((r) => r.text.includes('mov  rbp, rsp'))).toBe(true);
    expect(insts.some((r) => r.text.includes('call Main_fib'))).toBe(true);
    expect(insts.some((r) => r.text.includes('ret'))).toBe(true);
  });
});
