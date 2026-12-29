import { describe, expect, it } from 'vitest';
import {
  buildIdeTerminalRunCommand,
  isRunnableIdeLanguage,
} from '../src/terminal/ide/ide-model';

describe('buildIdeTerminalRunCommand', () => {
  it('runs Python files unbuffered in PowerShell and uses selected env when set', () => {
    expect(
      buildIdeTerminalRunCommand({
        language: 'python',
        relativePath: '线性代数基础/while.py',
        shell: 'powershell',
      }),
    ).toBe("python -u '线性代数基础/while.py'");

    expect(
      buildIdeTerminalRunCommand({
        language: 'python',
        relativePath: "demo/it's.py",
        pythonPath: 'C:/Python313/python.exe',
        shell: 'powershell',
      }),
    ).toBe("& 'C:/Python313/python.exe' -u 'demo/it''s.py'");
  });

  it('builds compile-and-run commands for C/C++ across shells', () => {
    expect(
      buildIdeTerminalRunCommand({
        language: 'c',
        relativePath: 'algo/main.c',
        shell: 'powershell',
      }),
    ).toBe(
      "gcc 'algo/main.c' -o 'algo/main.exe' ; if ($?) { & './algo/main.exe' }",
    );

    expect(
      buildIdeTerminalRunCommand({
        language: 'cpp',
        relativePath: 'algo/main.cpp',
        shell: 'bash',
      }),
    ).toBe("g++ -std=c++17 'algo/main.cpp' -o 'algo/main' && './algo/main'");
  });

  it('supports JS/TS/Rust/R/Shell and ignores non-runnable files', () => {
    expect(
      buildIdeTerminalRunCommand({
        language: 'javascript',
        relativePath: 'index.js',
      }),
    ).toBe("node 'index.js'");
    expect(
      buildIdeTerminalRunCommand({
        language: 'typescript',
        relativePath: 'app.ts',
      }),
    ).toBe("npx tsx 'app.ts'");
    expect(
      buildIdeTerminalRunCommand({
        language: 'rust',
        relativePath: 'src/main.rs',
      }),
    ).toBe('cargo run');
    expect(
      buildIdeTerminalRunCommand({
        language: 'r',
        relativePath: 'stats.R',
      }),
    ).toBe("Rscript 'stats.R'");
    expect(
      buildIdeTerminalRunCommand({
        language: 'markdown',
        relativePath: 'README.md',
      }),
    ).toBeNull();
    expect(isRunnableIdeLanguage('python')).toBe(true);
    expect(isRunnableIdeLanguage('markdown')).toBe(false);
  });
});
