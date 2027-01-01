import { describe, expect, it } from 'vitest';
import {
  buildIdeTerminalRunCommand,
  ensureIdeTerminalSession,
  isRunnableIdeLanguage,
  restartIdeTerminalSession,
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

describe('IDE persistent bottom terminal sessions', () => {
  it('preserves the first booted PTY session across hide/show cycles and only restarts explicitly', () => {
    const first = ensureIdeTerminalSession([], 'C:/proj/quant', 1, 1000);
    expect(first).toHaveLength(1);
    const firstTabId = first[0].tab.id;

    // Re-opening the terminal for the same project reuses the exact same session & tab id
    const reopened = ensureIdeTerminalSession(first, 'C:/proj/quant', 99, 2000);
    expect(reopened).toHaveLength(1);
    expect(reopened[0].tab.id).toBe(firstTabId);
    expect(reopened[0].lastUsedAt).toBe(2000);

    // Opening another project keeps the first project's live session intact
    const twoProjects = ensureIdeTerminalSession(
      reopened,
      'C:/proj/ml',
      1,
      3000,
    );
    expect(twoProjects).toHaveLength(2);
    expect(twoProjects[0].tab.id).toBe(firstTabId);

    // Explicit restart replaces only the active project's session with a fresh nonce
    const restarted = restartIdeTerminalSession(
      twoProjects,
      'C:/proj/quant',
      2,
      4000,
    );
    expect(restarted).toHaveLength(2);
    expect(
      restarted.find((s) => s.projectKey === 'C:/proj/quant')?.tab.id,
    ).not.toBe(firstTabId);
    expect(restarted.find((s) => s.projectKey === 'C:/proj/ml')?.tab.id).toBe(
      twoProjects[1].tab.id,
    );
  });

  it('evicts the least-recently-used project session when exceeding the cap', () => {
    let sessions = ensureIdeTerminalSession([], 'C:/p1', 1, 100, 3);
    sessions = ensureIdeTerminalSession(sessions, 'C:/p2', 1, 200, 3);
    sessions = ensureIdeTerminalSession(sessions, 'C:/p3', 1, 300, 3);
    // Touch p1 so p2 becomes least recently used
    sessions = ensureIdeTerminalSession(sessions, 'C:/p1', 1, 400, 3);
    sessions = ensureIdeTerminalSession(sessions, 'C:/p4', 1, 500, 3);
    expect(sessions.map((s) => s.projectKey)).toEqual([
      'C:/p1',
      'C:/p3',
      'C:/p4',
    ]);
  });

  it('keeps the bottom terminal drawer mounted in DOM when hidden so PTY stays alive', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const ideTsx = fs.readFileSync(
      path.resolve(__dirname, '../src/terminal/ide/ProjectIdeWorkspace.tsx'),
      'utf8',
    );
    const termTsx = fs.readFileSync(
      path.resolve(__dirname, '../src/terminal/TerminalSessionView.tsx'),
      'utf8',
    );
    expect(ideTsx).toContain(
      '{(terminalOpen || terminalSessions.length > 0) && (',
    );
    expect(ideTsx).toContain(
      "className={`ide-terminal-drawer${terminalOpen ? '' : ' is-hidden'}`}",
    );
    expect(termTsx).toContain('term.refresh(0, Math.max(0, term.rows - 1))');
  });
});
