import type { TerminalCodeLabLanguage } from '../terminal-types';
import type {
  CodeLogicAnchorCellInput,
  CodeLogicVarSnapshot,
} from '../logic-graph/domain/types';
import type {
  IdeInteractiveRunEntry,
  IdeOpenFileBuffer,
  IdeTensorInspectItem,
} from './ide-types';

export const IDE_LOGIC_CELL_ID = 'ide-file';
export const IDE_LOGIC_OWNER_PREFIX = 'ide::';

export function isIdeLogicOwnerId(ownerId: string | null | undefined): boolean {
  return Boolean(ownerId && ownerId.startsWith(IDE_LOGIC_OWNER_PREFIX));
}

export function makeIdeLogicOwnerId(
  projectRoot: string,
  relativePath: string,
): string {
  const normRoot = projectRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const normRel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  return `${IDE_LOGIC_OWNER_PREFIX}${normRoot}::${normRel}`;
}

export function mapIdeLanguageToLogicLanguage(
  language: string,
): TerminalCodeLabLanguage {
  const lower = language.trim().toLowerCase();
  if (lower === 'python' || lower === 'py') return 'python';
  if (lower === 'sql') return 'sql';
  if (lower === 'r') return 'r';
  if (lower === 'c') return 'c';
  if (
    lower === 'cpp' ||
    lower === 'c++' ||
    lower === 'cc' ||
    lower === 'cxx' ||
    lower === 'rust' ||
    lower === 'rs' ||
    lower === 'java' ||
    lower === 'go' ||
    lower === 'typescript' ||
    lower === 'ts' ||
    lower === 'tsx' ||
    lower === 'javascript' ||
    lower === 'js' ||
    lower === 'jsx'
  ) {
    return 'cpp';
  }
  return 'python';
}

/**
 * Extracts the most relevant 1-based line number from a Python traceback or compiler error.
 */
export function extractErrorLineFromRun(
  run: IdeInteractiveRunEntry | null | undefined,
): number | null {
  if (!run || run.ok) return null;
  const text = `${run.stderr || ''}\n${run.error || ''}`;
  const pyMatches = Array.from(text.matchAll(/line\s+(\d+)/gi));
  if (pyMatches.length > 0) {
    const line = Number(pyMatches[pyMatches.length - 1][1]);
    if (Number.isFinite(line) && line >= 1) return line;
  }
  const colonMatch = text.match(/:(\d+):\d+\s*:/);
  if (colonMatch) {
    const line = Number(colonMatch[1]);
    if (Number.isFinite(line) && line >= 1) return line;
  }
  return null;
}

function toVarSnapshots(
  items: readonly IdeTensorInspectItem[],
): CodeLogicVarSnapshot[] {
  return items.slice(0, 64).map((item) => ({
    name: item.name,
    typeName: item.typeName,
    shape: item.shape,
    dtype: item.dtype,
    nullCount: item.nanCount,
    preview: item.preview,
  }));
}

export function buildIdeLogicGraphCells(
  buffer: Pick<IdeOpenFileBuffer, 'relativePath' | 'language' | 'content'>,
  options: {
    kernelState: 'idle' | 'starting' | 'ready' | 'running' | 'error';
    runs: readonly IdeInteractiveRunEntry[];
    inspectedVars: readonly IdeTensorInspectItem[];
  },
): CodeLogicAnchorCellInput[] {
  const latestForFile = options.runs.find(
    (run) => run.sourceFile === buffer.relativePath,
  );
  const status: CodeLogicAnchorCellInput['status'] =
    options.kernelState === 'running'
      ? 'running'
      : latestForFile
        ? latestForFile.ok
          ? 'success'
          : 'error'
        : 'idle';

  const varSnapshots =
    buffer.language === 'python' ? toVarSnapshots(options.inspectedVars) : [];
  const errorLine = extractErrorLineFromRun(latestForFile);

  return [
    {
      id: IDE_LOGIC_CELL_ID,
      kind: 'code',
      language: mapIdeLanguageToLogicLanguage(buffer.language),
      source: buffer.content,
      status,
      durationMs: latestForFile?.durationMs,
      runtimeTelemetry: {
        statementTimings: [],
        varSnapshots,
        errorLine,
      },
    },
  ];
}
