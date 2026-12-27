import type { PythonEvalResult, REvalResult } from '../terminal-api';
import {
  makeAnalysisBlockId,
  makeCodeLabCellId,
  parseIpynbJson,
  serializeIpynbJson,
  type CodeLabCell,
  type CodeLabOutputItem,
} from '../terminal-codelab-model';
import type { TerminalCodeLabLanguage } from '../terminal-types';

export function isIpynbPath(relativePath: string | null | undefined): boolean {
  if (!relativePath) return false;
  return relativePath.trim().toLowerCase().endsWith('.ipynb');
}

export function notebookStemTitle(relativePathOrName: string): string {
  const base = relativePathOrName.replace(/\\/g, '/').split('/').pop() ?? '';
  return base.replace(/\.ipynb$/i, '').trim() || '未命名笔记本';
}

export function createStarterIdeNotebookCells(
  fileNameOrPath: string,
  language: TerminalCodeLabLanguage = 'python',
): CodeLabCell[] {
  const title = notebookStemTitle(fileNameOrPath);
  const groupId = makeAnalysisBlockId();
  return [
    {
      id: makeCodeLabCellId(),
      kind: 'markdown',
      language,
      groupId,
      groupTitle: `${title} · 分区 1`,
      source: `# ${title}\n\n在此编写概念说明、数学推导（支持 \`$...$\` / \`$$...$$\` 公式）或实验记录。`,
      stdinInput: '',
      executionCount: null,
      status: 'idle',
      outputs: [],
    },
    {
      id: makeCodeLabCellId(),
      kind: 'code',
      language,
      groupId,
      groupTitle: `${title} · 分区 1`,
      source:
        language === 'r'
          ? '# 按 Shift+Enter 运行当前代码格\nx <- c(1, 2, 3)\nmean(x)\n'
          : '# 按 Shift+Enter 运行当前代码格，Ctrl+S 保存 .ipynb\n',
      stdinInput: '',
      executionCount: null,
      status: 'idle',
      outputs: [],
    },
  ];
}

export function createStarterIdeNotebookJson(
  fileNameOrPath: string,
  language: TerminalCodeLabLanguage = 'python',
): string {
  const title = notebookStemTitle(fileNameOrPath);
  const cells = createStarterIdeNotebookCells(fileNameOrPath, language);
  return serializeIpynbJson(cells, language, title);
}

export function createPartitionSectionCells(
  sectionTitle: string,
  language: TerminalCodeLabLanguage = 'python',
): CodeLabCell[] {
  const groupId = makeAnalysisBlockId();
  const cleanTitle = sectionTitle.trim() || '新建分区';
  return [
    {
      id: makeCodeLabCellId(),
      kind: 'markdown',
      language,
      groupId,
      groupTitle: cleanTitle,
      source: `## ${cleanTitle}\n\n在此补充本分区的核心要点或推导说明。`,
      stdinInput: '',
      executionCount: null,
      status: 'idle',
      outputs: [],
    },
    {
      id: makeCodeLabCellId(),
      kind: 'code',
      language,
      groupId,
      groupTitle: cleanTitle,
      source: '',
      stdinInput: '',
      executionCount: null,
      status: 'idle',
      outputs: [],
    },
  ];
}

export interface ParsedIdeNotebook {
  title: string;
  language: TerminalCodeLabLanguage;
  cells: CodeLabCell[];
  wasEmpty: boolean;
  parseFallback: boolean;
}

/**
 * Safely parses any `.ipynb` disk buffer (including 0-byte freshly created files or
 * partially edited non-JSON buffers) into editable Jupyter cells without ever losing data.
 */
export function parseIdeNotebookBuffer(
  rawText: string,
  fileNameOrPath: string,
): ParsedIdeNotebook {
  const fallbackTitle = notebookStemTitle(fileNameOrPath);
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      title: fallbackTitle,
      language: 'python',
      cells: createStarterIdeNotebookCells(fileNameOrPath, 'python'),
      wasEmpty: true,
      parseFallback: false,
    };
  }
  try {
    const parsed = parseIpynbJson(trimmed);
    const cells =
      parsed.cells.length > 0
        ? parsed.cells
        : createStarterIdeNotebookCells(fileNameOrPath, parsed.language);
    return {
      title:
        parsed.title && parsed.title !== '导入实验本'
          ? parsed.title
          : fallbackTitle,
      language: parsed.language,
      cells,
      wasEmpty: false,
      parseFallback: false,
    };
  } catch {
    return {
      title: fallbackTitle,
      language: 'python',
      cells: [
        {
          id: makeCodeLabCellId(),
          kind: 'code',
          language: 'python',
          source: rawText,
          stdinInput: '',
          executionCount: null,
          status: 'idle',
          outputs: [],
        },
      ],
      wasEmpty: false,
      parseFallback: true,
    };
  }
}

export function mapPythonEvalToOutputs(
  res: PythonEvalResult,
): CodeLabOutputItem[] {
  const outputs: CodeLabOutputItem[] = [];
  for (const formSpec of res.forms ?? []) {
    if (formSpec?.fields?.length) {
      outputs.push({ kind: 'seamind/form', spec: formSpec });
    }
  }
  if (res.stdout.trim()) {
    outputs.push({ kind: 'stream', name: 'stdout', text: res.stdout });
  }
  if (res.stderr.trim()) {
    outputs.push({ kind: 'stream', name: 'stderr', text: res.stderr });
  }
  const pyTables = res.tables ?? [];
  for (const tbl of pyTables) {
    outputs.push({
      kind: 'table',
      columns: tbl.columns,
      rows: tbl.rows,
      totalRows: tbl.totalRows ?? null,
      truncated: Boolean(tbl.truncated),
      engine: tbl.engine || 'pandas',
      boundVar: tbl.boundVar ?? undefined,
      message: tbl.message ?? undefined,
    });
  }
  const pyPlots = res.plots ?? [];
  for (const plotSpec of pyPlots) {
    outputs.push({ kind: 'seamind/plot', spec: plotSpec });
  }
  for (const img of res.images) {
    outputs.push({ kind: 'image/png', dataUrl: img });
  }
  for (const svg of res.svgs) {
    outputs.push({ kind: 'image/svg+xml', svg });
  }
  for (const html of res.htmls) {
    outputs.push({ kind: 'text/html', html });
  }
  for (const latex of res.latexes) {
    outputs.push({ kind: 'text/latex', latex });
  }
  if (
    res.resultText.trim() &&
    res.htmls.length === 0 &&
    res.svgs.length === 0 &&
    res.images.length === 0 &&
    pyTables.length === 0 &&
    pyPlots.length === 0
  ) {
    outputs.push({ kind: 'text', text: res.resultText });
  }
  if (!res.ok || res.error) {
    outputs.push({
      kind: 'error',
      message: res.error || res.stderr || '本地 Python 内核执行失败',
    });
  }
  return outputs;
}

export function mapREvalToOutputs(res: REvalResult): CodeLabOutputItem[] {
  const outputs: CodeLabOutputItem[] = [];
  if (res.stdout.trim()) {
    outputs.push({ kind: 'stream', name: 'stdout', text: res.stdout });
  }
  if (res.stderr.trim()) {
    outputs.push({ kind: 'stream', name: 'stderr', text: res.stderr });
  }
  for (const img of res.images) {
    outputs.push({ kind: 'image/png', dataUrl: img });
  }
  for (const html of res.htmls) {
    outputs.push({ kind: 'text/html', html });
  }
  if (
    res.resultText.trim() &&
    res.htmls.length === 0 &&
    res.images.length === 0
  ) {
    outputs.push({ kind: 'text', text: res.resultText });
  }
  if (!res.ok || res.error) {
    outputs.push({
      kind: 'error',
      message: res.error || res.stderr || '本地 R 内核执行失败',
    });
  }
  return outputs;
}
