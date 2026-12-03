import type { TerminalCodeLabLanguage } from './terminal-types';

export interface NotebookExecutionContext {
  python: string;
  r: string;
  cwd: string;
  defaultConnectionId: string | null;
  connections: Array<{ id: string; name: string; dbType: string }>;
  mountedFiles: Array<{ alias: string; path: string; format: string }>;
}

export type NotebookPhase =
  | 'dbSetup'
  | 'dbQuery'
  | 'busExport'
  | 'transfer'
  | 'kernelSetup'
  | 'code'
  | 'render'
  | 'unattributed';

export interface NotebookHotspot {
  name: string;
  file: string;
  line: number;
  calls: number;
  selfMs: number;
  totalMs: number;
}

export interface PythonCellProfile {
  phaseMs: Partial<Record<NotebookPhase, number>>;
  codeCpuMs: number;
  hotspots: NotebookHotspot[];
}

export interface NotebookCellTiming {
  index: number;
  id: string;
  language: TerminalCodeLabLanguage;
  groupTitle?: string;
  source: string;
  startMs: number;
  durationMs: number;
  phases: Partial<Record<NotebookPhase, number>>;
  ok: boolean;
  engine?: string;
  driverPython?: string;
  connection?: string;
  rows?: number;
  exportedRows?: number | null;
  exported?: boolean;
  resultVar?: string;
  codeCpuMs?: number;
  hotspots?: NotebookHotspot[];
  error?: string;
}

export interface NotebookPerformanceReport {
  notebookProfileVersion: 1;
  title: string;
  startedAt: number;
  durationMs: number;
  plannedCells: number;
  status: 'success' | 'failed' | 'interrupted';
  mode: 'editor' | 'reference';
  scope: string;
  context: NotebookExecutionContext;
  cells: NotebookCellTiming[];
}

export const NOTEBOOK_PHASE_LABEL: Record<NotebookPhase, string> = {
  dbSetup: '连接与数据挂载',
  dbQuery: '查询与取数',
  busExport: '结果导出',
  transfer: '数据传递',
  kernelSetup: '内核准备',
  code: '代码执行',
  render: '图表与富输出',
  unattributed: '未细分耗时',
};

export function notebookPhaseTotals(cells: NotebookCellTiming[]) {
  const totals: Partial<Record<NotebookPhase, number>> = {};
  for (const cell of cells) {
    for (const key of Object.keys(NOTEBOOK_PHASE_LABEL) as NotebookPhase[]) {
      const value = cell.phases[key];
      if (value !== undefined) totals[key] = (totals[key] ?? 0) + value;
    }
  }
  return totals;
}

export function notebookError(value: unknown) {
  return (
    (value instanceof Error ? value.message : String(value))
      .replace(/(\w+:\/\/)[^\s/@]+:[^\s/@]+@/g, '$1[凭据]@')
      .replace(
        /\b(password|passwd|pwd)\s*[:=]\s*(?:'[^']*'|"[^"]*"|[^\s,;]+)/gi,
        '$1=[已隐藏]',
      )
      .split('\n')
      .filter((line) => line.trim())
      .at(-1)
      ?.slice(0, 1200) || '执行失败'
  );
}
