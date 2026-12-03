import { open } from '@tauri-apps/plugin-dialog';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useWorkspaceStore } from '../stores/use-workspace-store';
import { getCodeLabLiveBridge } from '../terminal/codelab-live-bridge';
import { terminalApi, type PythonEnvInfo } from '../terminal/terminal-api';
import { loadCodeLabCollection } from '../terminal/terminal-codelab-model';
import { CodePreview } from './CodePreview';
import { DevelopmentFileIcon } from './DevelopmentFileIcon';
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

type Section = 'code' | 'runs' | 'compare';
type SourceView =
  | { kind: 'project'; root: string }
  | { kind: 'editor' }
  | { kind: 'reference'; category: string };

interface SelectedSource {
  source: DevelopmentSource;
  title: string;
  context: string;
  fromReference: boolean;
}

interface EditorSource {
  id: string;
  title: string;
  context: string;
  source: Extract<DevelopmentSource, { kind: 'editor' }>;
}

const PROJECTS_KEY = 'seamind:development-projects:v1';
const FILE_EXT = {
  python: 'py',
  sql: 'sql',
  r: 'r',
  c: 'c',
  cpp: 'cpp',
} as const;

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

async function readEditorSources(cwd: string): Promise<EditorSource[]> {
  const live = await getCodeLabLiveBridge()
    ?.readNotebook()
    .catch(() => null);
  const saved = loadCodeLabCollection();
  const notebooks = saved
    .filter((notebook) => notebook.id !== live?.fileId)
    .map((notebook) => ({
      id: notebook.id,
      title: notebook.title,
      context: notebook.folder ? `已保存 · ${notebook.folder}` : '已保存',
      cells: notebook.cells.map((cell, index) => ({
        ...cell,
        cellId: cell.id,
        index: index + 1,
      })),
    }));
  if (live && live.cells.length) {
    notebooks.unshift({
      id: live.tabId || live.fileId || 'current',
      title: live.title,
      context: '当前编辑器',
      cells: live.cells.map((cell) => ({
        ...cell,
        id: cell.cellId,
        stdinInput: '',
        outputs: [],
      })),
    });
  }
  return notebooks.flatMap((notebook) =>
    notebook.cells
      .filter((cell) => cell.kind === 'code' && cell.source.trim())
      .map((cell) => {
        const safeTitle =
          notebook.title
            .replace(/[<>:"/\\|?*]/g, '_')
            .replace(/\s+/g, ' ')
            .replace(/^[. ]+/, '')
            .slice(0, 62) || '编辑器';
        const extension = FILE_EXT[cell.language];
        const name = `${safeTitle}-单元格${cell.index}.${extension}`;
        return {
          id: `${notebook.id}:${cell.cellId}`,
          title: `${notebook.title} · 单元格 ${cell.index}`,
          context: `${notebook.context} · ${extension}`,
          source: { kind: 'editor', name, text: cell.source, cwd },
        };
      }),
  );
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
  source: SelectedSource;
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
      {source.source.kind === 'editor' && (
        <p className="dev-muted">
          单元格在新的 Python 进程中执行。需要的导入与变量应包含在选择的代码里。
        </p>
      )}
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

export default function DevelopmentWorkspace({
  active,
  libraryRoot,
}: {
  active: boolean;
  libraryRoot: string;
}) {
  const openEditor = useWorkspaceStore((state) => state.setActiveWorkspace);
  const [section, setSection] = useState<Section>('code');
  const [locations, setLocations] = useState<DevelopmentLocations>();
  const [roots, setRoots] = useState(readProjects);
  const [view, setView] = useState<SourceView>(() =>
    roots[0] ? { kind: 'project', root: roots[0] } : { kind: 'editor' },
  );
  const [directory, setDirectory] = useState('');
  const [editorSources, setEditorSources] = useState<EditorSource[]>([]);
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<SelectedSource>();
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
      editorSources.filter((source) =>
        `${source.title} ${source.context}`.toLowerCase().includes(query),
      ),
    [editorSources, query],
  );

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
    let current = true;
    void readEditorSources(libraryRoot).then(
      (sources) => {
        if (current) setEditorSources(sources);
      },
      (cause: unknown) => {
        if (current) setError(String(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [active, view, libraryRoot, revision]);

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
    setRecordOpen(false);
    setFilter('');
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

  async function chooseFolder() {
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
      title: '导入 VizTracer 或 AppMap 报告',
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
    selected?.source.kind === 'editor'
      ? selected.source.text
      : preview?.source === selected?.source
        ? preview?.text
        : undefined;
  const canRecord = Boolean(
    selected &&
    codeText !== null &&
    codeText !== undefined &&
    (selected.source.kind === 'editor'
      ? selected.source.name
      : selected.source.path
    )
      .toLowerCase()
      .endsWith('.py'),
  );

  return (
    <div className="dev-workbench">
      <header className="dev-header">
        <div>
          <h1>开发工作台</h1>
          <p>代码参考、运行追踪与行为对比</p>
        </div>
        <div className="dev-header-actions">
          <button onClick={() => void action(importReport)} disabled={busy}>
            导入报告
          </button>
          <button
            className="dev-accent"
            onClick={() => void action(chooseFolder)}
            disabled={busy}
          >
            选择代码目录
          </button>
        </div>
      </header>
      <nav className="dev-tabs" aria-label="开发视图">
        {(
          [
            { id: 'code', label: '代码参考' },
            { id: 'runs', label: '运行记录' },
            { id: 'compare', label: '行为对比' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            aria-current={section === tab.id ? 'page' : undefined}
            onClick={() => setSection(tab.id)}
          >
            {tab.label}
            {tab.id === 'runs' && runs.length ? (
              <span>{runs.length}</span>
            ) : null}
          </button>
        ))}
        {recording && (
          <span className="dev-recording" role="status">
            正在录制
          </span>
        )}
      </nav>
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

      {section === 'code' && (
        <div className="dev-body dev-code-body">
          <aside className="dev-sidebar" aria-label="代码来源">
            <div className="dev-section-title">代码来源</div>
            <button
              className={`dev-side-row${view.kind === 'editor' ? ' is-current' : ''}`}
              onClick={() => selectView({ kind: 'editor' })}
            >
              <DevelopmentFileIcon name="notebook.ipynb" />
              <span className="dev-entry-label">编辑器单元格</span>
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
            {!roots.length && <p className="dev-muted">尚未添加本地目录</p>}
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
                    ? '编辑器代码'
                    : view.kind === 'project'
                      ? baseName(view.root)
                      : view.category}
                </h2>
                <p title={directoryRoot}>
                  {view.kind === 'editor'
                    ? '当前和已保存的代码单元格'
                    : directoryPath || directoryRoot}
                </p>
              </div>
              <button
                aria-label="刷新代码列表"
                onClick={() => setRevision((n) => n + 1)}
              >
                刷新
              </button>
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
                view.kind === 'editor' ? '筛选实验本或单元格' : '筛选当前目录'
              }
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
            <div className="dev-file-list">
              {view.kind === 'editor'
                ? filteredEditors.map((item) => (
                    <button
                      key={item.id}
                      className={`dev-file-row${selected?.source === item.source ? ' is-current' : ''}`}
                      onClick={() => {
                        setRecordOpen(false);
                        setSelected({ ...item, fromReference: false });
                      }}
                    >
                      <DevelopmentFileIcon name={item.source.name} />
                      <span className="dev-entry-label">
                        <strong>{item.title}</strong>
                        <small>{item.context}</small>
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
                    '没有匹配的单元格。'
                  ) : (
                    <>
                      <p>还没有可选代码单元格。</p>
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
            {!selected ? (
              <div className="dev-empty dev-centered">
                选择代码文件或编辑器单元格进行预览。
              </div>
            ) : (
              <>
                <div className="dev-panel-heading">
                  <div>
                    <h2>{selected.title}</h2>
                    <p title={selected.context}>{selected.context}</p>
                  </div>
                  <button
                    className="dev-accent"
                    onClick={() => setRecordOpen(true)}
                    disabled={!canRecord || recording}
                  >
                    追踪运行
                  </button>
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
                    disabled={!targetCategory || busy || codeText == null}
                    onClick={() =>
                      void action(async () => {
                        const path = await developmentApi.copyReference(
                          targetCategory,
                          selected.source,
                          false,
                        );
                        setRevision((n) => n + 1);
                        setMessage(`已保存副本到 ${path}`);
                      })
                    }
                  >
                    复制到参考文件夹
                  </button>
                  {selected.fromReference &&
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
                {recordOpen && (
                  <RecordForm
                    source={selected}
                    defaultPython={locations?.localPython ?? ''}
                    onClose={() => setRecordOpen(false)}
                    onSubmit={record}
                  />
                )}
                {codeText !== null && codeText !== undefined ? (
                  <CodePreview text={codeText} />
                ) : (
                  <div
                    className={`dev-empty${preview?.error && preview.source === selected.source ? ' dev-negative' : ''}`}
                  >
                    {preview?.source === selected.source && preview.error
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
              运行 Python 录制或导入现有报告。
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
    </div>
  );
}
