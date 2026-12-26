export type IdeTestableLanguage =
  'cpp' | 'c' | 'r' | 'java' | 'python' | 'rust';

export interface IdeToolchainStatus {
  language: string;
  label: string;
  compilerOrRuntime: string | null;
  staticTool: string | null;
  testTool: string | null;
  available: boolean;
  installHint: string;
}

export interface IdeStaticDiagnostic {
  file: string;
  line: number;
  column: number;
  severity: 'error' | 'warning' | 'info' | string;
  code: string | null;
  tool: string;
  message: string;
}

export interface IdeStaticCheckResult {
  id: string;
  language: string;
  scope: 'file' | 'project' | string;
  target: string;
  tool: string;
  command: string;
  passed: boolean;
  durationMs: number;
  errorCount: number;
  warningCount: number;
  diagnostics: IdeStaticDiagnostic[];
  rawOutput: string;
  timestamp: number;
}

export interface IdeTestCaseResult {
  name: string;
  status: 'passed' | 'failed' | 'skipped' | string;
  durationMs: number | null;
  message: string | null;
}

export interface IdeCodeRunResult {
  id: string;
  title: string;
  language: string;
  mode: 'run' | 'test' | string;
  targetPath: string | null;
  tool: string;
  command: string;
  status: 'passed' | 'failed' | 'compile_error' | 'timeout' | string;
  exitCode: number | null;
  compileMs: number | null;
  runMs: number;
  totalMs: number;
  passedCount: number;
  failedCount: number;
  skippedCount: number;
  cases: IdeTestCaseResult[];
  stdout: string;
  stderr: string;
  timestamp: number;
}

export type IdeTestingRecord =
  | {
      kind: 'code-run';
      id: string;
      projectRoot: string;
      result: IdeCodeRunResult;
    }
  | {
      kind: 'static-check';
      id: string;
      projectRoot: string;
      result: IdeStaticCheckResult;
    };

export interface IdeRunComparisonDelta {
  beforeId: string;
  afterId: string;
  totalDeltaMs: number;
  totalDeltaPct: number | null;
  compileDeltaMs: number | null;
  runDeltaMs: number;
  passedDelta: number;
  failedDelta: number;
  caseDiffs: Array<{
    name: string;
    beforeStatus: string | null;
    afterStatus: string | null;
    beforeMs: number | null;
    afterMs: number | null;
  }>;
}
