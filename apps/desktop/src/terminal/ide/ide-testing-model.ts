import type {
  IdeCodeRunResult,
  IdeRunComparisonDelta,
  IdeStaticCheckResult,
  IdeTestableLanguage,
  IdeTestingRecord,
} from './ide-testing-types';

export const IDE_TEST_RECORDS_STORAGE_KEY = 'seamind.ide.testing-records.v1';
export const IDE_TEST_RECORDS_CHANGED_EVENT =
  'seamind:ide-test-records-changed';
export const SEAMIND_OPEN_IDE_TESTING_EVENT = 'seamind:open-ide-testing';
const MAX_RECORDS = 80;

export const IDE_TEST_LANGUAGES: ReadonlyArray<{
  id: 'cpp' | 'r' | 'java' | 'python' | 'rust';
  label: string;
  shortLabel: string;
  staticSummary: string;
  dynamicSummary: string;
}> = [
  {
    id: 'cpp',
    label: 'C / C++',
    shortLabel: 'C++',
    staticSummary: 'g++ / clang++ -fsyntax-only -Wall -Wextra',
    dynamicSummary: '编译计时 + 运行 / CTest / GoogleTest',
  },
  {
    id: 'r',
    label: 'R 语言',
    shortLabel: 'R',
    staticSummary: 'Rscript parse() + lintr 规则检查',
    dynamicSummary: 'Rscript 计时执行 / testthat 单元测试',
  },
  {
    id: 'java',
    label: 'Java',
    shortLabel: 'Java',
    staticSummary: 'javac -Xlint:all 语法与静态警告检查',
    dynamicSummary: 'javac 编译计时 + java -ea 断言 / mvn test',
  },
  {
    id: 'python',
    label: 'Python',
    shortLabel: 'Python',
    staticSummary: 'ruff check / py_compile 静态分析',
    dynamicSummary: 'python 计时执行 / pytest / unittest',
  },
  {
    id: 'rust',
    label: 'Rust',
    shortLabel: 'Rust',
    staticSummary: 'cargo clippy / cargo check / rustc',
    dynamicSummary: 'cargo test / cargo run / rustc --test',
  },
];

export function isTestableIdeLanguage(
  language?: string | null,
): language is IdeTestableLanguage {
  return (
    language === 'cpp' ||
    language === 'c' ||
    language === 'r' ||
    language === 'java' ||
    language === 'python' ||
    language === 'rust'
  );
}

export function ideTestLanguageBadge(language: string): string {
  switch (language.toLowerCase()) {
    case 'cpp':
      return 'C++';
    case 'c':
      return 'C';
    case 'r':
      return 'R';
    case 'java':
      return 'Java';
    case 'python':
      return 'Python';
    case 'rust':
      return 'Rust';
    default:
      return language.toUpperCase();
  }
}

export function formatTestDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  if (ms >= 60_000) {
    const mins = Math.floor(ms / 60_000);
    const secs = (ms % 60_000) / 1000;
    return `${mins}m ${secs.toFixed(1)}s`;
  }
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  if (ms >= 10) return `${ms.toFixed(1)} ms`;
  return `${ms.toFixed(2)} ms`;
}

export function formatTestStatusZh(status: string): string {
  switch (status) {
    case 'passed':
      return '通过';
    case 'failed':
      return '失败';
    case 'compile_error':
      return '编译错误';
    case 'timeout':
      return '超时';
    case 'skipped':
      return '跳过';
    default:
      return status;
  }
}

export function loadIdeTestRecords(): IdeTestingRecord[] {
  try {
    const raw = localStorage.getItem(IDE_TEST_RECORDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_RECORDS) as IdeTestingRecord[];
  } catch {
    return [];
  }
}

export function saveIdeTestRecords(records: IdeTestingRecord[]): void {
  try {
    const trimmed = records.slice(0, MAX_RECORDS);
    localStorage.setItem(IDE_TEST_RECORDS_STORAGE_KEY, JSON.stringify(trimmed));
    window.dispatchEvent(new CustomEvent(IDE_TEST_RECORDS_CHANGED_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export function appendIdeCodeRunRecord(
  projectRoot: string,
  result: IdeCodeRunResult,
): IdeTestingRecord {
  const record: IdeTestingRecord = {
    kind: 'code-run',
    id: result.id,
    projectRoot,
    result,
  };
  const existing = loadIdeTestRecords().filter((r) => r.id !== record.id);
  saveIdeTestRecords([record, ...existing]);
  return record;
}

export function appendIdeStaticCheckRecord(
  projectRoot: string,
  result: IdeStaticCheckResult,
): IdeTestingRecord {
  const record: IdeTestingRecord = {
    kind: 'static-check',
    id: result.id,
    projectRoot,
    result,
  };
  const existing = loadIdeTestRecords().filter((r) => r.id !== record.id);
  saveIdeTestRecords([record, ...existing]);
  return record;
}

export function deleteIdeTestRecord(id: string): void {
  const next = loadIdeTestRecords().filter((r) => r.id !== id);
  saveIdeTestRecords(next);
}

export function clearIdeTestRecords(): void {
  saveIdeTestRecords([]);
}

/**
 * Compares two IDE code execution / dynamic test runs (duration delta + test case diff).
 */
export function compareIdeCodeRuns(
  before: IdeCodeRunResult,
  after: IdeCodeRunResult,
): IdeRunComparisonDelta {
  const totalDeltaMs = after.totalMs - before.totalMs;
  const totalDeltaPct =
    before.totalMs > 0.001
      ? ((after.totalMs - before.totalMs) / before.totalMs) * 100
      : null;
  const compileDeltaMs =
    before.compileMs !== null && after.compileMs !== null
      ? after.compileMs - before.compileMs
      : null;
  const runDeltaMs = after.runMs - before.runMs;

  const beforeMap = new Map(before.cases.map((c) => [c.name, c]));
  const afterMap = new Map(after.cases.map((c) => [c.name, c]));
  const allNames = Array.from(
    new Set([...beforeMap.keys(), ...afterMap.keys()]),
  );
  const caseDiffs = allNames.map((name) => {
    const b = beforeMap.get(name);
    const a = afterMap.get(name);
    return {
      name,
      beforeStatus: b?.status ?? null,
      afterStatus: a?.status ?? null,
      beforeMs: b?.durationMs ?? null,
      afterMs: a?.durationMs ?? null,
    };
  });

  return {
    beforeId: before.id,
    afterId: after.id,
    totalDeltaMs,
    totalDeltaPct,
    compileDeltaMs,
    runDeltaMs,
    passedDelta: after.passedCount - before.passedCount,
    failedDelta: after.failedCount - before.failedCount,
    caseDiffs,
  };
}
