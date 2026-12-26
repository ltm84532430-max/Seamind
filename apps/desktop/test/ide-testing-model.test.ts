import { describe, expect, it } from 'vitest';
import {
  compareIdeCodeRuns,
  formatTestDuration,
  IDE_TEST_LANGUAGES,
  ideTestLanguageBadge,
  isTestableIdeLanguage,
} from '../src/terminal/ide/ide-testing-model';
import type { IdeCodeRunResult } from '../src/terminal/ide/ide-testing-types';

describe('IDE Testing & Timing Model (C++, R, Java, Python, Rust)', () => {
  it('recognizes all 5 required languages plus C cleanly', () => {
    expect(IDE_TEST_LANGUAGES.map((l) => l.id)).toEqual([
      'cpp',
      'r',
      'java',
      'python',
      'rust',
    ]);
    for (const lang of ['cpp', 'c', 'r', 'java', 'python', 'rust']) {
      expect(isTestableIdeLanguage(lang)).toBe(true);
    }
    expect(isTestableIdeLanguage('markdown')).toBe(false);
    expect(ideTestLanguageBadge('cpp')).toBe('C++');
    expect(ideTestLanguageBadge('r')).toBe('R');
    expect(ideTestLanguageBadge('java')).toBe('Java');
    expect(ideTestLanguageBadge('python')).toBe('Python');
    expect(ideTestLanguageBadge('rust')).toBe('Rust');
  });

  it('formats sub-ms, ms, second, and minute execution durations accurately', () => {
    expect(formatTestDuration(0.456)).toBe('0.46 ms');
    expect(formatTestDuration(142.34)).toBe('142.3 ms');
    expect(formatTestDuration(3650)).toBe('3.65 s');
    expect(formatTestDuration(75_500)).toBe('1m 15.5s');
    expect(formatTestDuration(null)).toBe('—');
  });

  it('computes compile/run duration deltas and test case status diffs accurately', () => {
    const before: IdeCodeRunResult = {
      id: 'run-1',
      title: 'matrix.cpp',
      language: 'cpp',
      mode: 'test',
      targetPath: 'src/matrix.cpp',
      tool: 'g++',
      command: 'g++ src/matrix.cpp && ./program',
      status: 'failed',
      exitCode: 1,
      compileMs: 220,
      runMs: 80,
      totalMs: 300,
      passedCount: 1,
      failedCount: 1,
      skippedCount: 0,
      cases: [
        { name: 'Matrix.Mul', status: 'passed', durationMs: 30, message: null },
        { name: 'Matrix.Inv', status: 'failed', durationMs: 50, message: null },
      ],
      stdout: '',
      stderr: '',
      timestamp: 1000,
    };

    const after: IdeCodeRunResult = {
      ...before,
      id: 'run-2',
      status: 'passed',
      exitCode: 0,
      compileMs: 200,
      runMs: 40,
      totalMs: 240,
      passedCount: 2,
      failedCount: 0,
      cases: [
        { name: 'Matrix.Mul', status: 'passed', durationMs: 18, message: null },
        { name: 'Matrix.Inv', status: 'passed', durationMs: 22, message: null },
      ],
      timestamp: 2000,
    };

    const diff = compareIdeCodeRuns(before, after);
    expect(diff.totalDeltaMs).toBe(-60);
    expect(diff.totalDeltaPct).toBeCloseTo(-20, 4);
    expect(diff.compileDeltaMs).toBe(-20);
    expect(diff.runDeltaMs).toBe(-40);
    expect(diff.passedDelta).toBe(1);
    expect(diff.failedDelta).toBe(-1);
    expect(diff.caseDiffs).toHaveLength(2);
    expect(diff.caseDiffs[1].beforeStatus).toBe('failed');
    expect(diff.caseDiffs[1].afterStatus).toBe('passed');
  });
});
