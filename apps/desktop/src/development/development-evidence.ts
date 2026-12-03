import {
  architectureApi,
  PROJECT_NODE_ID,
} from './architecture/architecture-api';
import { gitHistoryApi } from './architecture/git-history';
import { developmentApi, type DevelopmentRun } from './development-api';
import {
  publicDevelopmentContext,
  readDevelopmentContext,
  type DevelopmentContext,
} from './development-context';
import { readNotebookReport } from './NotebookRunPanel';
import { filterRuntime, summarizeRuntime } from './runtime-analysis';
import { compareTraces, readTrace } from './trace-model';
import {
  NOTEBOOK_PHASE_LABEL,
  notebookPhaseTotals,
} from '../terminal/codelab-performance';

export type DevelopmentEvidenceKind =
  | 'context'
  | 'search'
  | 'inspect'
  | 'source'
  | 'git'
  | 'runs'
  | 'trace'
  | 'compare';
export type DevelopmentEvidence = (
  kind: DevelopmentEvidenceKind,
  input: Record<string, unknown>,
) => Promise<unknown>;

const value = (input: unknown) =>
  typeof input === 'string' ? input.trim() : '';
const bounded = (input: unknown, fallback: number, min: number, max: number) =>
  typeof input === 'number' && Number.isSafeInteger(input)
    ? Math.max(min, Math.min(max, input))
    : fallback;

function sourceExcerpt(source: string, input: Record<string, unknown>) {
  const lines = source.split(/\r?\n/);
  const firstLine = bounded(input.startLine, 1, 1, lines.length);
  const count = bounded(input.lineCount, 32, 1, 100);
  const excerpt = lines.slice(firstLine - 1, firstLine + count - 1).join('\n');
  return {
    firstLine,
    totalLines: lines.length,
    source: excerpt.slice(0, 8000),
    truncated: excerpt.length > 8000,
  };
}

function runMetadata(run: DevelopmentRun) {
  const { id, title, tool, status, durationMs, startedAt, hasReport } = run;
  return { id, title, tool, status, durationMs, startedAt, hasReport };
}

function traceEvidence(
  run: DevelopmentRun,
  report: unknown,
  snapshot: DevelopmentContext | null,
  limit: number,
) {
  const trace = readTrace(report, run.tool);
  const filter =
    run.id === snapshot?.runId ? snapshot.graph?.filter : undefined;
  const calls = filter ? filterRuntime(trace.calls, filter) : trace.calls;
  const result = summarizeRuntime(calls);
  const notebook = run.tool === 'notebook' ? readNotebookReport(report) : null;
  const selection = run.id === snapshot?.runId ? snapshot.graph : undefined;
  const shown = new Map(
    result.hotspots.slice(0, limit).map((item) => [item.id, item.name]),
  );
  return {
    run: runMetadata(run),
    filter,
    selection: {
      node: selection?.runtimeNode ?? selection?.node,
      link: selection?.runtimeLink,
    },
    originalCount: trace.calls.length,
    visibleCount: result.count,
    truncated: trace.truncated,
    coverage: result.coverage,
    repeatedQueries: result.repeatedQueries.slice(0, limit),
    services: result.services.slice(0, limit),
    hotspots: result.hotspots.slice(0, limit),
    calls: result.edges
      .filter((edge) => shown.has(edge.source) && shown.has(edge.target))
      .slice(0, limit * 2)
      .map((edge) => ({
        ...edge,
        source: shown.get(edge.source),
        target: shown.get(edge.target),
      })),
    notebook: notebook
      ? {
          measuredPhases: notebookPhaseTotals(notebook.cells),
          phaseLabels: NOTEBOOK_PHASE_LABEL,
          slowCells: [...notebook.cells]
            .sort((a, b) => b.durationMs - a.durationMs)
            .slice(0, limit)
            .map(({ index, language, durationMs, phases, ok }) => ({
              index,
              language,
              durationMs,
              phases,
              ok,
            })),
        }
      : undefined,
  };
}

export function createDevelopmentEvidence(
  getSnapshot = readDevelopmentContext,
): DevelopmentEvidence {
  return async (kind, input) => {
    const snapshot = getSnapshot();
    const root = snapshot?.root;
    const limit = bounded(input.limit, 12, 1, 30);
    if (kind === 'context') {
      return {
        context: publicDevelopmentContext(snapshot),
        index: root
          ? await architectureApi
              .status(root)
              .catch((error: unknown) => ({ error: String(error) }))
          : null,
      };
    }
    if (kind === 'runs' || kind === 'trace' || kind === 'compare') {
      const runs = await developmentApi.listRuns();
      if (kind === 'runs') return runs.slice(0, limit).map(runMetadata);
      const find = (id: string) => {
        const run = runs.find((item) => item.id === id && item.hasReport);
        if (!run)
          throw new Error(
            '没有找到含报告的运行记录。可先列出记录并使用其 ID。',
          );
        return run;
      };
      if (kind === 'trace') {
        const run = find(value(input.runId) || snapshot?.runId || '');
        return traceEvidence(
          run,
          (await developmentApi.readRun(run.id)).report,
          snapshot,
          limit,
        );
      }
      const before = find(
        value(input.baselineId) || snapshot?.baselineId || '',
      );
      const after = find(value(input.targetId) || snapshot?.targetId || '');
      if (before.tool !== after.tool)
        throw new Error('请选择两份同类型的运行记录。');
      const [a, b] = await Promise.all([
        developmentApi.readRun(before.id),
        developmentApi.readRun(after.id),
      ]);
      const first = traceEvidence(before, a.report, null, limit);
      const second = traceEvidence(after, b.report, null, limit);
      return {
        before: first,
        after: second,
        differences:
          before.tool === 'notebook'
            ? undefined
            : compareTraces(
                readTrace(a.report, before.tool).calls,
                readTrace(b.report, after.tool).calls,
              ).slice(0, limit),
      };
    }
    if (
      kind === 'source' &&
      !value(input.path) &&
      snapshot?.notebookSource?.length
    ) {
      const cells = snapshot.notebookSource;
      if (input.cellIndex !== undefined) {
        const cell = cells.find((item) => item.index === input.cellIndex);
        if (!cell)
          throw new Error(`单元格编号应在 1 到 ${cells.length} 之间。`);
        const { source, ...details } = cell;
        return {
          notebook: snapshot.notebookTitle,
          cell: { ...details, ...sourceExcerpt(source, input) },
        };
      }
      const start = bounded(input.cellStart, 1, 1, cells.length);
      return {
        notebook: snapshot.notebookTitle,
        cells: cells
          .slice(start - 1, start + limit - 1)
          .map(({ source, ...item }) => ({
            ...item,
            preview: source.slice(0, 120),
          })),
        totalCells: cells.length,
      };
    }
    if (!root) throw new Error('请先在开发工作台选择本地项目。');
    if (kind === 'search') {
      const query = value(input.query);
      if (!query) throw new Error('请提供符号、文件或模块名称。');
      return (await architectureApi.search(root, query)).slice(0, limit);
    }
    if (kind === 'inspect') {
      const id = value(input.id) || snapshot.graph?.node?.id || PROJECT_NODE_ID;
      const [slice, details, edge] = await Promise.all([
        architectureApi.slice(root, id),
        architectureApi.details(root, id),
        !value(input.id) && snapshot.graph?.link
          ? architectureApi.evidence(root, snapshot.graph.link)
          : Promise.resolve([]),
      ]);
      return {
        node: details.node,
        breadcrumbs: slice.breadcrumbs,
        children: slice.nodes.slice(0, limit),
        links: slice.links.slice(0, limit),
        selectedEdge: edge.slice(0, limit),
        inbound: details.inbound.slice(0, limit),
        outbound: details.outbound.slice(0, limit),
        unresolved: details.unresolved.slice(0, limit),
      };
    }
    if (kind === 'source') {
      const path =
        value(input.path) || snapshot.filePath || snapshot.graph?.node?.path;
      if (!path) throw new Error('请提供项目相对文件路径。');
      return {
        path,
        ...sourceExcerpt(await developmentApi.readFile(root, path), input),
      };
    }
    const hash = value(input.commit);
    if (hash) {
      const result = await gitHistoryApi.details(root, hash);
      return {
        commit: hash,
        message: result.message.slice(0, 3000),
        parents: result.parents,
        totalFiles: result.files.length,
        files: result.files.slice(0, limit),
      };
    }
    const path =
      value(input.path) ||
      snapshot.graph?.node?.path ||
      snapshot.filePath ||
      null;
    const history = await gitHistoryApi.list(root, path);
    return history
      ? {
          branch: history.branch,
          head: history.head,
          path,
          commits: history.commits.slice(0, limit),
        }
      : null;
  };
}
