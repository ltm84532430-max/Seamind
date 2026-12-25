import { open } from '@tauri-apps/plugin-dialog';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useWorkspaceStore } from '../stores/use-workspace-store';
import {
  getCodeLabLiveBridge,
  openCodeLabSourceNotebook,
  profileCodeLabNotebook,
  type CodeLabSourceNotebook,
} from '../terminal/codelab-live-bridge';
import { terminalApi, type PythonEnvInfo } from '../terminal/terminal-api';
import {
  CODELAB_COLLECTION_EVENT,
  loadCodeLabCollection,
  loadDataLabBaseProfile,
  loadDataLabConnections,
  loadDataLabFiles,
  parseIpynbJson,
  serializeIpynbJson,
} from '../terminal/terminal-codelab-model';
import type {
  NotebookExecutionContext,
  NotebookPerformanceReport,
} from '../terminal/codelab-performance';
import { CodePreview } from './CodePreview';
import { DevelopmentFileIcon } from './DevelopmentFileIcon';
import { NotebookReference } from './NotebookReference';
import { ArchMenu } from './architecture/ArchitectureChrome';
import { AtlasIcon } from './architecture/ArchitectureIcon';
import { ArchitectureWorkspace } from './architecture/ArchitectureWorkspace';
import {
  NetTraceWorkspace,
  type NetTraceContextSummary,
} from './nettrace/NetTraceWorkspace';
import { ProcessSwarmWorkspace } from './swarm/ProcessSwarmWorkspace';
import { DevelopmentAnalysis } from './DevelopmentAnalysis';
import {
  publishDevelopmentContext,
  type DevelopmentSwarmContext,
} from './development-context';
import {
  developmentApi,
  type DevelopmentEntry,
  type DevelopmentListing,
  type DevelopmentLocations,
  type DevelopmentRun,
  type DevelopmentSource,
  type TraceTool,
} from './development-api';
import {
  formatRunDate,
  RUN_STATUS,
  TRACE_TOOL_LABEL,
  TraceComparePanel,
  TraceRunPanel,
} from './TraceRunPanel';
import './development-workspace.css';

type Section =
  'code' | 'architecture' | 'swarm' | 'runs' | 'compare' | 'nettrace';
type SourceView =
  | { kind: 'project'; root: string }
  | { kind: 'editor' }
  | { kind: 'reference'; category: string };

interface SelectedFile {
  source: Extract<DevelopmentSource, { kind: 'file' }>;
  title: string;
  context: string;
  fromReference: boolean;
}

interface EditorNotebook extends CodeLabSourceNotebook {
  id: string;
  context: string;
}

const PROJECTS_KEY = 'seamind:development-projects:v1';

function readProjects(): string[] {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(PROJECTS_KEY) ?? '[]',
    );
    return Array.isArray(value)
      ? value
          .filter((path): path is string => typeof path === 'string')
          .slice(0, 12)
      : [];
  } catch {
    return [];
  }
}

function baseName(path: string) {
  return path.split(/[/\\]/).filter(Boolean).at(-1) ?? path;
}
function sizeLabel(size: number) {
  return size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KiB`;
}

function readEditorNotebooks(): EditorNotebook[] {
  const bridge = getCodeLabLiveBridge();
  const live = bridge?.readSourceNotebook?.();
  const notebooks: EditorNotebook[] = loadCodeLabCollection()
    .filter((notebook) => notebook.id !== live?.fileId)
    .map((notebook) => {
      const match = bridge?.readSourceNotebook?.({ fileId: notebook.id });
      const open = match?.fileId === notebook.id ? match : null;
      return {
        ...notebook,
        ...open,
        id: `saved:${notebook.id}`,
        fileId: notebook.id,
        context: open
          ? '已在编辑器打开'
          : notebook.folder
            ? `已保存 · ${notebook.folder}`
            : '已保存',
      };
    });
  if (live) {
    notebooks.unshift({
      ...live,
      id: live.fileId ? `saved:${live.fileId}` : `live:${live.tabId}`,
      context: '当前编辑器',
    });
  }
  return notebooks;
}

function notebookFileName(title: string): string {
  const stem = title
    .replace(/\.(ipynb|py|sql|r|c|cpp)$/i, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 62);
  return `${stem || '编辑器'}.ipynb`;
}

function currentNotebookEnvironment(): NotebookExecutionContext {
  const active = getCodeLabLiveBridge()?.readNotebookEnvironment?.();
  if (active) return active;
  const profile = loadDataLabBaseProfile();
  return {
    python: profile.pythonPath || 'pyodide',
    r: profile.rscriptPath || '',
    cwd: '',
    defaultConnectionId: profile.defaultConnectionId || null,
    connections: loadDataLabConnections().map(({ id, name, dbType }) => ({
      id,
      name,
      dbType,
    })),
    mountedFiles: loadDataLabFiles().map(({ alias, path, format }) => ({
      alias,
      path,
      format,
    })),
  };
}

function useDirectory(root: string, directory: string, revision: number) {
  const [result, setResult] = useState<{
    key: string;
    listing: DevelopmentListing | null;
    error: string;
  }>();
  const key = `${root}\0${directory}\0${revision}`;
  useEffect(() => {
    if (!root) return;
    let current = true;
    void developmentApi.listFiles(root, directory).then(
      (listing) => {
        if (current) setResult({ key, listing, error: '' });
      },
      (error: unknown) => {
        if (current) setResult({ key, listing: null, error: String(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [root, directory, key]);
  return result?.key === key ? result : null;
}

function RecordForm({
  defaultPython,
  source,
  onClose,
  onSubmit,
}: {
  defaultPython: string;
  source: SelectedFile;
  onClose: () => void;
  onSubmit: (
    tool: TraceTool,
    python: string,
    args: string[],
    packages: string[],
  ) => Promise<void>;
}) {
  const [tool, setTool] = useState<TraceTool>('viztracer');
  const [python, setPython] = useState(defaultPython);
  const [args, setArgs] = useState('');
  const [packages, setPackages] = useState('');
  const [envs, setEnvs] = useState<PythonEnvInfo[]>([]);
  const [issue, setIssue] = useState('');
  const [running, setRunning] = useState(false);

  useEffect(() => {
    let current = true;
    void terminalApi.detectPythonEnvs().then(
      (found) => {
        if (current) setEnvs(found);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, []);

  async function choosePython() {
    try {
      const chosen = await open({
        title: '选择 Python 解释器',
        multiple: false,
      });
      if (typeof chosen === 'string') setPython(chosen);
    } catch (error) {
      setIssue(String(error));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setRunning(true);
    setIssue('');
    try {
      await onSubmit(
        tool,
        python.trim(),
        args.split(/\r?\n/).filter((arg) => arg.length > 0),
        packages.split(/[,，\s]+/).filter(Boolean),
      );
    } catch (error) {
      setIssue(String(error));
    } finally {
      setRunning(false);
    }
  }

  return (
    <form className="dev-record-form" onSubmit={(event) => void submit(event)}>
      <div className="dev-panel-heading">
        <div>
          <h3>追踪运行</h3>
          <p>{source.title}</p>
        </div>
        <button type="button" disabled={running} onClick={onClose}>
          返回
        </button>
      </div>
      <div className="dev-form-grid">
        <label>
          工具
          <select
            value={tool}
            onChange={(event) =>
              setTool(event.target.value === 'appmap' ? 'appmap' : 'viztracer')
            }
            disabled={running}
          >
            <option value="viztracer">VizTracer · 执行耗时</option>
            <option value="appmap">AppMap · 模块调用</option>
          </select>
        </label>
        <label>
          Python 解释器
          <div className="dev-field-row">
            <select
              value={python}
              onChange={(event) => setPython(event.target.value)}
              disabled={running}
            >
              <option value="">PATH 中的 Python</option>
              {defaultPython && (
                <option value={defaultPython}>工作区追踪环境</option>
              )}
              {envs
                .filter((env) => env.pythonPath !== defaultPython)
                .map((env) => (
                  <option value={env.pythonPath} key={env.id}>
                    {env.label}
                    {env.version ? ` · ${env.version}` : ''}
                  </option>
                ))}
              {python &&
                python !== defaultPython &&
                !envs.some((env) => env.pythonPath === python) && (
                  <option value={python}>{python}</option>
                )}
            </select>
            <button
              type="button"
              onClick={() => void choosePython()}
              disabled={running}
            >
              浏览
            </button>
          </div>
        </label>
        <label>
          运行参数 <span>每行一个，可留空</span>
          <textarea
            rows={2}
            value={args}
            onChange={(event) => setArgs(event.target.value)}
            disabled={running}
          />
        </label>
        {tool === 'appmap' && (
          <label>
            模块范围 <span>例如 pipeline, project.data</span>
            <input
              value={packages}
              onChange={(event) => setPackages(event.target.value)}
              placeholder="留空自动识别本地模块"
              disabled={running}
            />
          </label>
        )}
      </div>
      {tool === 'appmap' && (
        <p className="dev-muted">
          AppMap
          记录指定范围内导入的模块调用。入口脚本中直接定义并调用的函数可用
          VizTracer 查看。
        </p>
      )}
      {issue && (
        <div role="alert" className="dev-message dev-negative">
          {issue}
        </div>
      )}
      <button className="dev-accent" type="submit" disabled={running}>
        {running ? '正在录制…' : '执行并录制'}
      </button>
    </form>
  );
}

export default function DevelopmentWorkspace({ active }: { active: boolean }) {
  const openEditor = useWorkspaceStore((state) => state.setActiveWorkspace);
  const [section, setSection] = useState<Section>('code');
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const [architectureOpened, setArchitectureOpened] = useState(false);
  const [architectureRoot, setArchitectureRoot] = useState('');
  const [swarmOpened, setSwarmOpened] = useState(false);
  const [nettraceOpened, setNettraceOpened] = useState(false);
  const [pendingNettraceHost, setPendingNettraceHost] = useState<{
    host: string;
    nonce: number;
  } | null>(null);
  const [nettraceSummary, setNettraceSummary] =
    useState<NetTraceContextSummary>();
  const [swarmSummary, setSwarmSummary] = useState<DevelopmentSwarmContext>();
  const [locations, setLocations] = useState<DevelopmentLocations>();
  const [roots, setRoots] = useState(readProjects);
  const [view, setView] = useState<SourceView>(() =>
    roots[0] ? { kind: 'project', root: roots[0] } : { kind: 'editor' },
  );
  const [directory, setDirectory] = useState('');
  const [editorNotebooks, setEditorNotebooks] = useState<EditorNotebook[]>([]);
  const [editorNotebookId, setEditorNotebookId] = useState('');
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<SelectedFile>();
  const [preview, setPreview] = useState<{
    source: DevelopmentSource;
    text: string | null;
    error: string;
  }>();
  const [category, setCategory] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [revision, setRevision] = useState(0);
  const [runs, setRuns] = useState<DevelopmentRun[]>([]);
  const [runId, setRunId] = useState('');
  const [baseline, setBaseline] = useState('');
  const [target, setTarget] = useState('');
  const [recordOpen, setRecordOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [notebookProgress, setNotebookProgress] = useState('');
  const [unsavedReport, setUnsavedReport] =
    useState<NotebookPerformanceReport>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const referenceRoot = locations?.referenceRoot ?? '';
  const categoryResult = useDirectory(referenceRoot, '', revision);
  const categories =
    categoryResult?.listing?.entries.filter((entry) => entry.directory) ?? [];
  const targetCategory = categories.some((entry) => entry.name === category)
    ? category
    : (categories[0]?.name ?? '');
  const directoryRoot =
    view.kind === 'project'
      ? view.root
      : view.kind === 'reference'
        ? referenceRoot
        : '';
  const directoryPath =
    view.kind === 'reference'
      ? [view.category, directory].filter(Boolean).join('/')
      : directory;
  const directoryResult = useDirectory(directoryRoot, directoryPath, revision);
  const chosenRun = runs.find((run) => run.id === runId) ?? runs[0];
  const projectRoot = view.kind === 'project' ? view.root : (roots[0] ?? '');
  const query = filter.trim().toLowerCase();
  const filteredFiles =
    directoryResult?.listing?.entries.filter((entry) =>
      entry.name.toLowerCase().includes(query),
    ) ?? [];
  const filteredEditors = useMemo(
    () =>
      editorNotebooks.filter(
        (notebook) =>
          `${notebook.title} ${notebook.context}`
            .toLowerCase()
            .includes(query) ||
          notebook.cells.some((cell) =>
            `${cell.language} ${cell.groupTitle ?? ''} ${cell.sqlResultVar ?? ''}`
              .toLowerCase()
              .includes(query),
          ),
      ),
    [editorNotebooks, query],
  );
  const editorNotebook =
    view.kind === 'editor'
      ? editorNotebooks.find((notebook) => notebook.id === editorNotebookId)
      : undefined;

  useEffect(() => {
    if (!active) return;
    let current = true;
    void Promise.all([
      developmentApi.locations(),
      developmentApi.listRuns(),
    ]).then(
      ([paths, history]) => {
        if (current) {
          setLocations(paths);
          setRuns(history);
        }
      },
      (cause: unknown) => {
        if (current) setError(String(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [active]);

  useEffect(() => {
    if (!active || view.kind !== 'editor') return;
    const refresh = () => setEditorNotebooks(readEditorNotebooks());
    refresh();
    window.addEventListener(CODELAB_COLLECTION_EVENT, refresh);
    return () => window.removeEventListener(CODELAB_COLLECTION_EVENT, refresh);
  }, [active, view, revision]);

  useEffect(() => {
    const source = selected?.source;
    if (source?.kind !== 'file') return;
    let current = true;
    void developmentApi.readFile(source.root, source.path).then(
      (text) => {
        if (current) setPreview({ source, text, error: '' });
      },
      (cause: unknown) => {
        if (current) setPreview({ source, text: null, error: String(cause) });
      },
    );
    return () => {
      current = false;
    };
  }, [selected]);

  function selectView(next: SourceView) {
    setView(next);
    setSection('code');
    setDirectory('');
    setSelected(undefined);
    setEditorNotebookId('');
    setRecordOpen(false);
    setFilter('');
  }

  function showArchitecture(root = architectureRoot || projectRoot) {
    setArchitectureRoot(root);
    setArchitectureOpened(true);
    setSection('architecture');
  }

  async function action(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await work();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function chooseFolder(openArchitecture = false) {
    const selectedFolder = await open({
      title: '选择本地代码目录',
      directory: true,
      multiple: false,
      defaultPath: locations?.desktop ?? undefined,
    });
    if (typeof selectedFolder !== 'string') return;
    await developmentApi.listFiles(selectedFolder, '');
    const next = [
      selectedFolder,
      ...roots.filter((root) => root !== selectedFolder),
    ].slice(0, 12);
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(next));
    setRoots(next);
    selectView({ kind: 'project', root: selectedFolder });
    if (openArchitecture) showArchitecture(selectedFolder);
  }

  function selectEntry(entry: DevelopmentEntry) {
    setRecordOpen(false);
    if (entry.directory) {
      setDirectory(
        view.kind === 'reference'
          ? entry.path.slice(view.category.length + 1)
          : entry.path,
      );
      setSelected(undefined);
      setFilter('');
    } else {
      setSelected({
        source: { kind: 'file', root: directoryRoot, path: entry.path },
        title: entry.name,
        context: entry.path,
        fromReference: view.kind === 'reference',
      });
    }
  }

  async function importReport() {
    const file = await open({
      title: '导入 VizTracer、AppMap、Jaeger 或 OTLP 报告',
      multiple: false,
      filters: [{ name: 'JSON 追踪报告', extensions: ['json'] }],
    });
    if (typeof file !== 'string') return;
    const run = await developmentApi.importReport(file);
    setRuns((current) => [run, ...current]);
    setRunId(run.id);
    setSection('runs');
  }

  function useBaseline(id: string) {
    const first = runs.find((run) => run.id === id);
    const next = runs.find((run) => run.id === target);
    setBaseline(id);
    if (!first || !next || first.tool !== next.tool || id === target)
      setTarget('');
  }

  async function record(
    tool: TraceTool,
    python: string,
    args: string[],
    appmapPackages: string[],
  ) {
    if (!selected || recording) return;
    setRecording(true);
    try {
      const run = await developmentApi.record({
        tool,
        source: selected.source,
        python: python || null,
        args,
        appmapPackages,
      });
      setRuns((current) => [run, ...current]);
      setRunId(run.id);
      setRecordOpen(false);
      setSection('runs');
    } finally {
      setRecording(false);
    }
  }

  const codeText =
    preview?.source === selected?.source ? preview?.text : undefined;
  const parsedNotebook = useMemo(() => {
    if (
      codeText == null ||
      !selected?.source.path.toLowerCase().endsWith('.ipynb')
    )
      return null;
    try {
      const notebook = parseIpynbJson(codeText, { sourceOnly: true });
      return {
        notebook: { ...notebook, fileId: null, title: selected.title },
        error: '',
      };
    } catch (cause) {
      return { notebook: null, error: `无法解析实验本。${String(cause)}` };
    }
  }, [codeText, selected]);
  const selectedItem = editorNotebook ?? selected;
  const notebook = editorNotebook ?? parsedNotebook?.notebook;
  const notebookSource = useMemo(
    () =>
      notebook?.cells.map((cell, index) => ({
        index: index + 1,
        language: cell.kind === 'markdown' ? 'markdown' : cell.language,
        groupTitle: cell.groupTitle,
        resultVar: cell.sqlResultVar,
        source: cell.source,
      })),
    [notebook],
  );
  useEffect(() => {
    if (
      !active ||
      (section === 'architecture' &&
        (architectureRoot || projectRoot || runs.some((run) => run.hasReport)))
    )
      return;
    publishDevelopmentContext({
      section,
      root:
        section === 'architecture'
          ? architectureRoot || projectRoot
          : projectRoot,
      filePath:
        section === 'code' && view.kind === 'project'
          ? selected?.source.path
          : undefined,
      notebookTitle: section === 'code' ? notebook?.title : undefined,
      notebookCells: section === 'code' ? notebook?.cells.length : undefined,
      notebookSource: section === 'code' ? notebookSource : undefined,
      runId: section === 'runs' ? chosenRun?.id : undefined,
      baselineId: section === 'compare' ? baseline : undefined,
      targetId: section === 'compare' ? target : undefined,
      swarm: section === 'swarm' ? swarmSummary : undefined,
      nettrace: section === 'nettrace' ? nettraceSummary : undefined,
    });
  }, [
    active,
    section,
    architectureRoot,
    projectRoot,
    view.kind,
    selected?.source.path,
    notebook,
    notebookSource,
    chosenRun?.id,
    baseline,
    target,
    runs,
    swarmSummary,
    nettraceSummary,
  ]);
  const canRecord = Boolean(
    selected &&
    codeText != null &&
    selected.source.path.toLowerCase().endsWith('.py'),
  );

  async function copySelection() {
    const source: DevelopmentSource | undefined = editorNotebook
      ? {
          kind: 'editor',
          name: notebookFileName(editorNotebook.title),
          text: serializeIpynbJson(
            editorNotebook.cells,
            editorNotebook.language,
            editorNotebook.title,
            {
              sourceOnly: true,
              prologueSource: editorNotebook.prologueSource,
              executionContext:
                editorNotebook.executionContext ?? currentNotebookEnvironment(),
            },
          ),
        }
      : selected?.source;
    if (!source) return;
    const path = await developmentApi.copyReference(
      targetCategory,
      source,
      false,
    );
    setRevision((n) => n + 1);
    setMessage(`已保存副本到 ${path}`);
  }

  async function saveNotebookRecording(report: NotebookPerformanceReport) {
    const run = await developmentApi.saveNotebookRun(report);
    setRuns((current) => [
      run,
      ...current.filter((item) => item.id !== run.id),
    ]);
    setRunId(run.id);
    setUnsavedReport(undefined);
    setSection('runs');
  }

  async function recordNotebook(groupId?: string) {
    if (!notebook || recording) return;
    setError('');
    setMessage('');
    setRecording(true);
    setNotebookProgress('正在准备实验本…');
    let mountedEditor = false;
    try {
      const report = await profileCodeLabNotebook(
        {
          notebook,
          mode: editorNotebook ? 'editor' : 'reference',
          groupId,
          onProgress: (done, total, activeCell) =>
            setNotebookProgress(
              activeCell
                ? `正在运行第 ${activeCell.index} 格 · ${activeCell.language.toUpperCase()} · ${done} / ${total}`
                : `已录制 ${done} / ${total} 格`,
            ),
        },
        () => {
          mountedEditor = true;
          openEditor('lab');
        },
      );
      setUnsavedReport(report);
      await saveNotebookRecording(report);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (
        mountedEditor &&
        useWorkspaceStore.getState().activeWorkspace === 'lab'
      )
        openEditor('development');
      setNotebookProgress('');
      setRecording(false);
    }
  }

  const folderDisabled = busy || (section === 'architecture' && indexing);
  const openProject = () =>
    void action(() => chooseFolder(section === 'architecture'));
  const openReport = () => void action(importReport);

  return (
    <div className="dev-workbench">
      <header className="dev-topbar" aria-label="开发工作台">
        <nav className="dev-tabs" aria-label="开发视图">
          {(
            [
              { id: 'code', label: '代码参考' },
              { id: 'architecture', label: '项目架构' },
              { id: 'swarm', label: '进程星图' },
              { id: 'runs', label: '运行记录' },
              { id: 'compare', label: '行为对比' },
              { id: 'nettrace', label: '网络追踪' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              aria-current={section === tab.id ? 'page' : undefined}
              onClick={() => {
                if (tab.id === 'architecture') {
                  showArchitecture(
                    section === 'code' && view.kind === 'project'
                      ? view.root
                      : undefined,
                  );
                } else if (tab.id === 'swarm') {
                  setSwarmOpened(true);
                  setSection('swarm');
                } else if (tab.id === 'nettrace') {
                  setNettraceOpened(true);
                  setSection('nettrace');
                } else {
                  setSection(tab.id);
                }
              }}
            >
              {tab.label}
              {tab.id === 'runs' && runs.length ? (
                <span>{runs.length}</span>
              ) : null}
              {tab.id === 'nettrace' && nettraceSummary?.targetCount ? (
                <span>{nettraceSummary.targetCount}</span>
              ) : null}
            </button>
          ))}
        </nav>
        {recording && (
          <span
            className="dev-recording"
            role="status"
            title={notebookProgress || '正在录制'}
          >
            {notebookProgress || '正在录制'}
          </span>
        )}
        {recording &&
          (notebookProgress.startsWith('已录制') ||
            notebookProgress.startsWith('正在运行第')) && (
            <button
              type="button"
              className="dev-stop-recording"
              onClick={() => {
                if (getCodeLabLiveBridge()?.stopNotebookProfile?.())
                  setNotebookProgress('正在停止录制…');
              }}
              title="取消当前可取消的查询，或在当前单元格完成后停止"
            >
              停止录制
            </button>
          )}
        <div className="dev-quick-actions">
          <button
            type="button"
            className="dev-analysis-toggle"
            aria-label="本地 AI"
            title="本地 AI"
            aria-expanded={showAnalysis}
            onClick={() => setShowAnalysis((value) => !value)}
          >
            <AtlasIcon name="sparkles" />
            <span>本地 AI</span>
          </button>
          <ArchMenu
            label="添加项目或导入报告"
            trigger={<AtlasIcon name="plus" />}
          >
            <button
              type="button"
              onClick={openProject}
              disabled={folderDisabled}
            >
              <AtlasIcon name="folder" /> 选择代码目录
            </button>
            <button type="button" onClick={openReport} disabled={busy}>
              <AtlasIcon name="import" /> 导入报告
            </button>
          </ArchMenu>
        </div>
      </header>
      <div className="dev-workbench-content">
        {(message || error) && (
          <div
            role={error ? 'alert' : 'status'}
            className={`dev-message${error ? ' dev-negative' : ''}`}
          >
            {error || message}
            <button
              onClick={() => {
                setError('');
                setMessage('');
              }}
              aria-label="关闭消息"
            >
              ×
            </button>
          </div>
        )}
        {unsavedReport && !recording && (
          <div className="dev-message">
            <span>录制已完成，等待写入本地运行记录。</span>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void action(() => saveNotebookRecording(unsavedReport))
              }
            >
              重试保存
            </button>
          </div>
        )}

        {architectureOpened && (
          <section
            className="dev-body architecture-stage"
            hidden={section !== 'architecture'}
            aria-label="项目架构"
          >
            <ArchitectureWorkspace
              onIndexingChange={setIndexing}
              onOpenAnalysis={() => setShowAnalysis(true)}
              onImportReport={openReport}
              disabled={busy}
              active={active && section === 'architecture'}
              root={architectureRoot || projectRoot}
              roots={roots}
              onRootChange={setArchitectureRoot}
              runs={runs}
              onChooseFolder={openProject}
            />
          </section>
        )}

        {swarmOpened && (
          <section
            className="dev-body swarm-stage"
            hidden={section !== 'swarm'}
            aria-label="进程星图"
          >
            <ProcessSwarmWorkspace
              active={active && section === 'swarm'}
              projectRoot={architectureRoot || projectRoot}
              onContextChange={setSwarmSummary}
              onTraceRemoteHost={(host) => {
                setNettraceOpened(true);
                setPendingNettraceHost({ host, nonce: Date.now() });
                setSection('nettrace');
              }}
            />
          </section>
        )}

        {nettraceOpened && (
          <section
            className="dev-body nettrace-stage"
            hidden={section !== 'nettrace'}
            aria-label="网络路径追踪与诊断"
          >
            <NetTraceWorkspace
              active={active && section === 'nettrace'}
              pendingHostRequest={pendingNettraceHost}
              onPendingHostConsumed={() => setPendingNettraceHost(null)}
              onContextChange={setNettraceSummary}
            />
          </section>
        )}

        {section === 'code' && (
          <div className="dev-body dev-code-body">
            <aside className="dev-sidebar" aria-label="代码来源">
              <div className="dev-section-title">代码来源</div>
              <button
                className={`dev-side-row${view.kind === 'editor' ? ' is-current' : ''}`}
                onClick={() => selectView({ kind: 'editor' })}
              >
                <DevelopmentFileIcon name="notebook.ipynb" />
                <span className="dev-entry-label">编辑器实验本</span>
              </button>
              <div className="dev-subhead">本地项目</div>
              {roots.map((root) => (
                <button
                  key={root}
                  className={`dev-side-row${view.kind === 'project' && view.root === root ? ' is-current' : ''}`}
                  title={root}
                  onClick={() => selectView({ kind: 'project', root })}
                >
                  <DevelopmentFileIcon name={baseName(root)} kind="project" />
                  <span className="dev-entry-label">{baseName(root)}</span>
                </button>
              ))}
              {!roots.length && (
                <button
                  className="dev-side-row"
                  type="button"
                  disabled={folderDisabled}
                  onClick={openProject}
                >
                  <AtlasIcon name="folder" /> 选择代码目录
                </button>
              )}
              <div className="dev-category-heading">
                <span className="dev-subhead">参考分类</span>
                <button
                  title="参考文件夹路径"
                  aria-label="复制参考文件夹路径"
                  disabled={!referenceRoot}
                  onClick={() =>
                    void action(async () => {
                      await navigator.clipboard.writeText(referenceRoot);
                      setMessage('已复制参考文件夹路径。');
                    })
                  }
                >
                  复制路径
                </button>
              </div>
              {categories.map((item) => (
                <button
                  key={item.path}
                  className={`dev-side-row${view.kind === 'reference' && view.category === item.name ? ' is-current' : ''}`}
                  onClick={() =>
                    selectView({ kind: 'reference', category: item.name })
                  }
                >
                  <DevelopmentFileIcon name={item.name} kind="folder" />
                  <span className="dev-entry-label">{item.name}</span>
                </button>
              ))}
              {categoryResult?.error && (
                <p className="dev-negative">{categoryResult.error}</p>
              )}
              <form
                className="dev-category-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void action(async () => {
                    const name = newCategory.trim();
                    await developmentApi.createCategory(name);
                    setNewCategory('');
                    setCategory(name);
                    setRevision((n) => n + 1);
                  });
                }}
              >
                <input
                  placeholder="新分类名称"
                  aria-label="新分类名称"
                  value={newCategory}
                  onChange={(event) => setNewCategory(event.target.value)}
                />
                <button type="submit" disabled={!newCategory.trim() || busy}>
                  新建
                </button>
              </form>
            </aside>

            <div className="dev-file-panel">
              <div className="dev-panel-heading">
                <div>
                  <h2>
                    {view.kind === 'editor'
                      ? '编辑器实验本'
                      : view.kind === 'project'
                        ? baseName(view.root)
                        : view.category}
                  </h2>
                  <p title={directoryRoot}>
                    {view.kind === 'editor'
                      ? '当前和已保存的实验本'
                      : directoryPath || directoryRoot}
                  </p>
                </div>
                <div className="dev-field-row">
                  {view.kind === 'project' && (
                    <button
                      type="button"
                      onClick={() => showArchitecture(view.root)}
                    >
                      星图
                    </button>
                  )}
                  <button
                    aria-label="刷新代码列表"
                    onClick={() => setRevision((n) => n + 1)}
                  >
                    刷新
                  </button>
                </div>
              </div>
              {directory && (
                <button
                  className="dev-parent"
                  onClick={() => {
                    setDirectory(directory.split('/').slice(0, -1).join('/'));
                    setSelected(undefined);
                    setRecordOpen(false);
                    setFilter('');
                  }}
                >
                  ↑ 上一级
                </button>
              )}
              <input
                className="dev-search"
                aria-label="筛选代码"
                placeholder={
                  view.kind === 'editor'
                    ? '筛选实验本、区块或语言'
                    : '筛选当前目录'
                }
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
              <div className="dev-file-list">
                {view.kind === 'editor'
                  ? filteredEditors.map((item) => (
                      <button
                        key={item.id}
                        className={`dev-file-row${editorNotebookId === item.id ? ' is-current' : ''}`}
                        onClick={() => {
                          setRecordOpen(false);
                          setEditorNotebookId(item.id);
                        }}
                      >
                        <DevelopmentFileIcon name="notebook.ipynb" />
                        <span className="dev-entry-label">
                          <strong>{item.title}</strong>
                          <small>
                            {item.context} · {item.cells.length} 格
                          </small>
                        </span>
                      </button>
                    ))
                  : filteredFiles.map((item) => (
                      <button
                        key={item.path}
                        className={`dev-file-row${selected?.source.kind === 'file' && selected.source.path === item.path ? ' is-current' : ''}`}
                        onClick={() => selectEntry(item)}
                      >
                        <DevelopmentFileIcon
                          name={item.name}
                          kind={item.directory ? 'folder' : 'file'}
                        />
                        <span className="dev-entry-label">
                          <strong>{item.name}</strong>
                          <small>
                            {item.directory ? '目录' : sizeLabel(item.size)}
                          </small>
                        </span>
                      </button>
                    ))}
                {view.kind === 'editor' && !filteredEditors.length && (
                  <div className="dev-empty">
                    {query ? (
                      '没有匹配的实验本。'
                    ) : (
                      <>
                        <p>还没有可选实验本。</p>
                        <button onClick={() => openEditor('lab')}>
                          打开编辑器
                        </button>
                      </>
                    )}
                  </div>
                )}
                {view.kind !== 'editor' && directoryResult?.error && (
                  <p className="dev-message dev-negative">
                    {directoryResult.error}
                  </p>
                )}
                {view.kind !== 'editor' &&
                  directoryResult?.listing &&
                  !filteredFiles.length && (
                    <div className="dev-empty">当前视图没有可显示的文件。</div>
                  )}
                {directoryResult?.listing?.truncated && (
                  <div className="dev-message">此目录仅显示前 1,500 项。</div>
                )}
              </div>
            </div>

            <main className="dev-main dev-source-preview">
              {!selectedItem ? (
                <div className="dev-empty dev-centered">
                  选择代码文件或实验本进行预览。
                </div>
              ) : (
                <>
                  <div className="dev-panel-heading">
                    <div>
                      <h2>{selectedItem.title}</h2>
                      <p title={selectedItem.context}>{selectedItem.context}</p>
                    </div>
                    {editorNotebook ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (openCodeLabSourceNotebook(editorNotebook))
                            openEditor('lab');
                          else setError('实验本已关闭或移除，请刷新列表。');
                        }}
                      >
                        在编辑器打开
                      </button>
                    ) : (
                      !parsedNotebook && (
                        <button
                          className="dev-accent"
                          onClick={() => setRecordOpen(true)}
                          disabled={!canRecord || recording}
                        >
                          追踪运行
                        </button>
                      )
                    )}
                  </div>
                  <div className="dev-toolbar dev-reference-toolbar">
                    <label htmlFor="dev-category">目标分类</label>
                    <select
                      id="dev-category"
                      value={targetCategory}
                      onChange={(event) => setCategory(event.target.value)}
                    >
                      {!categories.length && (
                        <option value="">请先创建分类</option>
                      )}
                      {categories.map((item) => (
                        <option key={item.path} value={item.name}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                    <button
                      disabled={
                        !targetCategory ||
                        busy ||
                        (!editorNotebook && codeText == null)
                      }
                      onClick={() => void action(copySelection)}
                    >
                      复制到参考文件夹
                    </button>
                    {selected?.fromReference &&
                      view.kind === 'reference' &&
                      targetCategory &&
                      targetCategory !== view.category && (
                        <button
                          disabled={busy || codeText == null}
                          onClick={() =>
                            void action(async () => {
                              const path = await developmentApi.copyReference(
                                targetCategory,
                                selected.source,
                                true,
                              );
                              setSelected(undefined);
                              setRecordOpen(false);
                              setRevision((n) => n + 1);
                              setMessage(`已移动到 ${path}`);
                            })
                          }
                        >
                          移至分类
                        </button>
                      )}
                  </div>
                  {recordOpen && selected && (
                    <RecordForm
                      source={selected}
                      defaultPython={locations?.localPython ?? ''}
                      onClose={() => setRecordOpen(false)}
                      onSubmit={record}
                    />
                  )}
                  {notebook ? (
                    <NotebookReference
                      key={editorNotebook?.id ?? selected?.source.path}
                      notebook={notebook}
                      recording={recording || Boolean(unsavedReport)}
                      onRecord={(groupId) => void recordNotebook(groupId)}
                    />
                  ) : parsedNotebook?.error ? (
                    <div role="alert" className="dev-message dev-negative">
                      {parsedNotebook.error}
                    </div>
                  ) : codeText !== null && codeText !== undefined ? (
                    <CodePreview text={codeText} />
                  ) : (
                    <div
                      className={`dev-empty${preview?.error && preview.source === selected?.source ? ' dev-negative' : ''}`}
                    >
                      {preview?.source === selected?.source && preview?.error
                        ? preview.error
                        : '正在读取源码…'}
                    </div>
                  )}
                </>
              )}
            </main>
          </div>
        )}

        {section === 'runs' && (
          <div className="dev-body dev-runs-body">
            <aside className="dev-sidebar" aria-label="运行记录">
              <div className="dev-section-title">运行记录</div>
              {runs.map((run) => (
                <button
                  className={`dev-history-row${chosenRun?.id === run.id ? ' is-current' : ''}`}
                  key={run.id}
                  onClick={() => setRunId(run.id)}
                  title={run.title}
                >
                  <strong>{run.title}</strong>
                  <small>
                    {TRACE_TOOL_LABEL[run.tool]} · {RUN_STATUS[run.status]} ·{' '}
                    {formatRunDate(run.startedAt)}
                  </small>
                </button>
              ))}
            </aside>
            {chosenRun ? (
              <TraceRunPanel
                key={chosenRun.id}
                run={chosenRun}
                projectRoot={projectRoot}
                onUseAsBaseline={() => {
                  useBaseline(chosenRun.id);
                  setSection('compare');
                }}
              />
            ) : (
              <div className="dev-empty dev-centered">
                <div>
                  <p>运行 Python 录制或导入现有报告。</p>
                  <button
                    type="button"
                    className="dev-accent"
                    disabled={busy}
                    onClick={openReport}
                  >
                    导入报告
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {section === 'compare' && (
          <div className="dev-body dev-compare-body">
            <TraceComparePanel
              runs={runs}
              baselineId={baseline}
              targetId={target}
              onBaseline={useBaseline}
              onTarget={setTarget}
            />
          </div>
        )}
        {showAnalysis && (
          <aside className="dev-local-drawer" aria-label="本地 AI">
            <DevelopmentAnalysis active={active} />
          </aside>
        )}
      </div>
    </div>
  );
}
