import { SymbolFocus } from './DependencyLens';
import { createPortal } from 'react-dom';
import {
  ArchMenu,
  ArchPanel,
  PanelState,
  PanelToggle,
  usePanelState,
} from './ArchitectureChrome';
import { AtlasIcon } from './ArchitectureIcon';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DevelopmentFileIcon } from '../DevelopmentFileIcon';
import { developmentApi, type DevelopmentRun } from '../development-api';
import { formatRunDate, TRACE_TOOL_LABEL } from '../TraceRunPanel';
import {
  publishDevelopmentContext,
  type SelectedRuntimeLink,
} from '../development-context';
import {
  filterRuntime,
  fullRuntime,
  summarizeRuntime,
} from '../runtime-analysis';
import { readTrace } from '../trace-model';
import { DevelopmentAnalysis } from '../DevelopmentAnalysis';
import { ProjectAtlas } from './atlas/ProjectAtlas';
import { ArchitectureGalaxy } from './ArchitectureGalaxy';
import { ArchitectureLayeredView } from './ArchitectureLayeredView';
import { ArchitectureGitHistory } from './ArchitectureGitHistory';
import { ArchitectureInspector } from './ArchitectureInspector';
import {
  ArchitectureRuntimeGalaxy,
  RuntimeControls,
  RuntimeInspector,
} from './ArchitectureRuntime';
import {
  ARCHITECTURE_PAGE_SIZE,
  architectureApi,
  PROJECT_NODE_ID,
  type ArchitectureLink,
  type ArchitectureMeta,
  type ArchitectureNode,
  type ArchitectureSlice,
  type IndexProgress,
  type RelationKind,
  type RuntimeOverlay,
} from './architecture-api';
import { buildOverlayRequest } from './architecture-overlay';
import './architecture-workspace.css';
import './architecture-chrome.css';

const PHASE_LABEL: Record<IndexProgress['phase'], string> = {
  scan: '读取与解析',
  resolve: '解析依赖和调用',
  save: '保存本地索引',
};
const number = (value: number) => value.toLocaleString();

interface ArchitectureLocation {
  focus: string;
  offset: number;
  selected: string | null;
}

const overview: ArchitectureLocation = {
  focus: PROJECT_NODE_ID,
  offset: 0,
  selected: null,
};

function projectName(path: string) {
  return path.split(/[/\\]/).filter(Boolean).at(-1) ?? path;
}

function Summary({ meta }: { meta: ArchitectureMeta }) {
  return (
    <div className="architecture-summary">
      <span>
        <strong>{number(meta.moduleCount)}</strong> 模块
      </span>
      <span>
        <strong>{number(meta.fileCount)}</strong> 文件
      </span>
      <span>
        <strong>{number(meta.symbolCount)}</strong> 符号
      </span>
      <span>
        <strong>{number(meta.importCount)}</strong> 导入点
      </span>
      <span>
        <strong>{number(meta.callCount)}</strong> 已定位调用
      </span>
      <span title="含外部依赖及静态分析无法定位的调用">
        <strong>{number(meta.unresolvedCount)}</strong> 未定位
      </span>
      <span
        className="architecture-index-time"
        title={`${meta.engine} · ${Object.entries(meta.languages)
          .map(([name, count]) => `${name} ${count}`)
          .join(' · ')}`}
      >
        {meta.engine} · {formatRunDate(meta.indexedAt)}
      </span>
    </div>
  );
}

interface WorkspaceProps {
  root: string;
  roots: string[];
  onRootChange: (root: string) => void;
  runs: DevelopmentRun[];
  active?: boolean;
  actionHost?: HTMLDivElement | null;
  onChooseFolder: () => void;
  onImportReport?: () => void;
  disabled?: boolean;
}
function ArchitectureProject({
  root,
  roots,
  onRootChange,
  runs,
  active = true,
  actionHost,
  onChooseFolder,
  onImportReport,
  disabled,
}: WorkspaceProps) {
  const pane = usePanelState();
  const [focusMode, setFocusMode] = useState(true);
  const [toolsHost, setToolsHost] = useState<HTMLDivElement | null>(null);
  const [meta, setMeta] = useState<ArchitectureMeta | null | undefined>(() =>
    root ? undefined : null,
  );
  const [
    {
      current: { focus, offset, selected },
      history,
    },
    setNavigation,
  ] = useState<{
    current: ArchitectureLocation;
    history: ArchitectureLocation[];
  }>({ current: overview, history: [] });
  const [link, setLink] = useState<ArchitectureLink | null>(null);
  const [rightPanel, setRightPanel] = useState<
    'node' | 'git' | 'runtime' | 'ai' | null
  >(null);
  const [graphViewMode, setGraphViewMode] = useState<
    'atlas' | 'galaxy' | 'layered' | 'flow'
  >('atlas');
  const [sliceResult, setSliceResult] = useState<{
    key: string;
    data: ArchitectureSlice;
  }>();
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<{
    query: string;
    version: number;
    nodes: ArchitectureNode[];
  }>();
  const [filters, setFilters] = useState({
    import: true,
    call: true,
    inferred: true,
    containment: true,
    neighbours: false,
  });
  const [job, setJob] = useState<{ id: string; progress: IndexProgress }>();
  const jobId = useRef<string | null>(null);
  const [traceId, setTraceId] = useState(() =>
    root ? '' : (runs.find((run) => run.hasReport)?.id ?? ''),
  );
  const [runtimeFilter, setRuntimeFilter] = useState(fullRuntime);
  const [runtimeOnly, setRuntimeOnly] = useState(false);
  const [runtimeFocus, setRuntimeFocus] = useState<string | null>(null);
  const [observedLink, setObservedLink] = useState<{
    key: string;
    value: SelectedRuntimeLink;
  } | null>(null);
  const [recording, setRecording] = useState<{
    id: string;
    trace?: ReturnType<typeof readTrace>;
    error?: string;
  }>();
  const [overlayResult, setOverlayResult] = useState<{
    key: string;
    data?: RuntimeOverlay;
    error?: string;
    truncated?: boolean;
    withoutSource?: number;
  }>();
  const version = meta?.indexedAt ?? 0;
  const sliceKey = `${version}:${focus}:${offset}`;
  const overlayKey = `${version}:${traceId}:${JSON.stringify(runtimeFilter)}`;
  const slice = sliceResult?.key === sliceKey ? sliceResult.data : null;
  const parent = slice?.breadcrumbs.at(-2);
  const overlay =
    overlayResult?.key === overlayKey ? (overlayResult.data ?? null) : null;
  const selectedRun = runs.find((run) => run.id === traceId && run.hasReport);
  const currentRecording =
    recording?.id === selectedRun?.id ? recording : undefined;
  const trace = currentRecording?.trace;
  const calls = useMemo(
    () => (trace ? filterRuntime(trace.calls, runtimeFilter) : []),
    [trace, runtimeFilter],
  );
  const runtime = useMemo(
    () => (trace ? summarizeRuntime(calls) : null),
    [trace, calls],
  );
  const showRuntime = Boolean(
    selectedRun && (runtimeOnly || !version || selectedRun.tool === 'notebook'),
  );
  const showAtlas = Boolean(
    root && (graphViewMode === 'atlas' || graphViewMode === 'flow'),
  );
  const observedKey = showRuntime ? overlayKey : `${overlayKey}:${sliceKey}`;
  const selectedObservedLink =
    observedLink?.key === observedKey ? observedLink.value : undefined;
  const selectedRuntimeNode = runtime?.hotspots.find(
    (node) => node.id === runtimeFocus,
  );

  function selectRuntime(id: string | null) {
    setObservedLink(null);
    if (id) pane.setHidden(false);
    setRuntimeFocus(id);
    setRightPanel('runtime');
  }

  function selectObservedLink(value: SelectedRuntimeLink) {
    setRuntimeFocus(null);
    pane.setHidden(false);
    setObservedLink({ key: observedKey, value });
    setRightPanel('runtime');
  }

  useEffect(() => {
    if (!root) return;
    let current = true;
    void architectureApi.status(root).then(
      (value) => {
        if (current) setMeta(value);
      },
      (error: unknown) => {
        if (current) {
          setError(String(error));
          setMeta(null);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [root]);

  useEffect(() => {
    if (!version || showAtlas) return;
    let current = true;
    void architectureApi.slice(root, focus, offset).then(
      (data) => {
        if (current) setSliceResult({ key: sliceKey, data });
      },
      (error: unknown) => {
        if (!current) return;
        if (focus !== PROJECT_NODE_ID) {
          setNavigation({ current: overview, history: [] });
          setLink(null);
          setStatus('该节点已不在当前索引中，已回到项目总览。');
        } else {
          setError(String(error));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [root, version, focus, offset, sliceKey, showAtlas]);

  const normalizedQuery = showAtlas ? '' : query.trim();
  useEffect(() => {
    if (!version || !normalizedQuery) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void architectureApi.search(root, normalizedQuery).then(
        (nodes) => {
          if (current) setHits({ query: normalizedQuery, version, nodes });
        },
        (error: unknown) => {
          if (current) setError(String(error));
        },
      );
    }, 140);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [root, version, normalizedQuery]);

  useEffect(() => {
    if (!selectedRun || !active) return;
    let current = true;
    void developmentApi.readRun(selectedRun.id).then(
      ({ report }) => {
        if (current)
          setRecording({
            id: selectedRun.id,
            trace: readTrace(report, selectedRun.tool),
          });
      },
      (error: unknown) => {
        if (current) setRecording({ id: selectedRun.id, error: String(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [active, selectedRun]);

  useEffect(() => {
    if (!active || !version || !selectedRun || !trace || showRuntime) return;
    let current = true;
    const timer = window.setTimeout(() => {
      const { request, withoutSource, truncated } = buildOverlayRequest(
        selectedRun,
        null,
        calls,
        trace.truncated,
      );
      void architectureApi.overlay(root, request).then(
        (data) => {
          if (current)
            setOverlayResult({
              key: overlayKey,
              data,
              withoutSource,
              truncated,
            });
        },
        (error: unknown) => {
          if (current)
            setOverlayResult({ key: overlayKey, error: String(error) });
        },
      );
    }, 120);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [
    active,
    root,
    overlayKey,
    selectedRun,
    version,
    trace,
    calls,
    showRuntime,
  ]);

  async function index() {
    if (jobId.current) return;
    const id = crypto.randomUUID();
    jobId.current = id;
    setJob({ id, progress: { phase: 'scan', files: 0 } });
    setStatus('');
    setError('');
    try {
      const result = await architectureApi.index(root, id, (progress) => {
        if (jobId.current === id) setJob({ id, progress });
      });
      setMeta(result);
      setNavigation(({ current }) => ({
        current: { ...overview, focus: current.focus },
        history: [],
      }));
      setLink(null);
      setStatus(
        result.reusedFiles
          ? `索引已更新，复用了 ${number(result.reusedFiles)} 个源文件的解析结果。`
          : '架构索引已生成。',
      );
    } catch (error) {
      if (String(error).includes('已取消')) setStatus('索引任务已取消。');
      else setError(String(error));
    } finally {
      jobId.current = null;
      setJob(undefined);
    }
  }

  function navigate(next: ArchitectureLocation) {
    setNavigation((state) => {
      const { current, history } = state;
      if (
        current.focus === next.focus &&
        current.offset === next.offset &&
        current.selected === next.selected
      )
        return state;

      // A double-click selects the node before opening it. Keep that as one visit.
      const previous = history.at(-1);
      const opensPreview =
        current.focus !== next.focus &&
        current.selected === next.focus &&
        previous?.focus === current.focus &&
        previous.offset === current.offset;
      return {
        current: next,
        history: opensPreview ? history : [...history, current],
      };
    });
    setLink(null);
    setError('');
  }

  function enter(node: ArchitectureNode) {
    navigate({ ...overview, focus: node.id });
    revealNode();
    setQuery('');
  }

  function goBack() {
    setNavigation((state) => {
      const previous = state.history.at(-1);
      if (previous)
        return { current: previous, history: state.history.slice(0, -1) };
      return parent
        ? { current: { ...overview, focus: parent.id }, history: [] }
        : state;
    });
    setLink(null);
    setQuery('');
    setError('');
  }

  async function openCommittedFile(path: string) {
    if (!version) throw new Error('生成架构索引后可以在星图定位文件。');
    const target = await architectureApi
      .slice(root, `file:${path}`)
      .catch(() => {
        throw new Error('当前索引中没有收录这个文件。');
      });
    enter(target.focus);
    setRightPanel('node');
  }

  const visibleLinks = useMemo(
    () =>
      slice?.links.filter(
        (link) =>
          filters[link.kind] &&
          (filters.inferred || link.quality !== 'inferred'),
      ) ?? [],
    [slice, filters],
  );
  const searchId = useId();
  const resultList = useRef<HTMLDivElement>(null);
  const [resultIndex, setResultIndex] = useState(0);
  const currentHits =
    hits?.query === normalizedQuery && hits.version === version
      ? hits.nodes
      : null;
  const resultCursor = Math.min(
    resultIndex,
    Math.max(0, (currentHits?.length ?? 0) - 1),
  );
  useEffect(() => {
    if (currentHits?.length)
      resultList.current?.children[resultCursor]?.scrollIntoView({
        block: 'nearest',
      });
  }, [currentHits, resultCursor]);
  const inspected =
    slice && (slice.nodes.find((node) => node.id === selected) ?? slice.focus);
  const canFocus =
    slice &&
    (slice.focus.kind === 'file' || slice.focus.kind === 'symbol') &&
    !selectedRun;
  function revealNode() {
    setRightPanel('node');
    if (pane.hidden) pane.setHidden(false);
  }
  function selectNode(node: ArchitectureNode) {
    navigate({ focus, offset, selected: node.id === focus ? null : node.id });
    setRightPanel('node');
  }
  function inspectLink(next: ArchitectureLink | null) {
    setLink(next);
    if (next) revealNode();
  }
  const panel =
    rightPanel ??
    (showRuntime
      ? 'runtime'
      : !root
        ? 'ai'
        : link || (inspected && inspected.kind !== 'project')
          ? 'node'
          : 'node');
  const showGit = panel === 'git';
  useEffect(() => {
    if (!active || showAtlas) return;
    const node = inspected && {
      id: inspected.id,
      kind: inspected.kind,
      name: inspected.name,
      path: inspected.path,
      line: inspected.line,
    };
    publishDevelopmentContext({
      section: 'architecture',
      root,
      runId: selectedRun?.id,
      graph: {
        node,
        link,
        filter: runtimeFilter,
        runtimeOnly: showRuntime,
        runtimeNode: selectedRuntimeNode,
        runtimeLink: selectedObservedLink,
      },
    });
  }, [
    active,
    showAtlas,
    root,
    inspected,
    link,
    runtimeFilter,
    selectedRun?.id,
    showRuntime,
    selectedRuntimeNode,
    selectedObservedLink,
  ]);
  const showOverlay =
    selectedRun && overlayResult?.key === overlayKey ? overlayResult : null;

  const views = (
    <>
      {(root || meta) && (
        <div
          className="architecture-view-switch"
          role="group"
          aria-label="架构视图切换"
        >
          {root && (
            <button
              type="button"
              aria-label="架构总览"
              aria-pressed={graphViewMode === 'atlas'}
              onClick={() => setGraphViewMode('atlas')}
            >
              <AtlasIcon name="graph" />
              总览
            </button>
          )}
          <button
            type="button"
            aria-label="星系图"
            aria-pressed={graphViewMode === 'galaxy'}
            onClick={() => setGraphViewMode('galaxy')}
          >
            <AtlasIcon name="star" />
            星系
          </button>
          <button
            type="button"
            aria-label="分层架构"
            aria-pressed={
              graphViewMode === 'layered' || graphViewMode === 'flow'
            }
            onClick={() => setGraphViewMode(showAtlas ? 'flow' : 'layered')}
            title={
              showAtlas
                ? '分列查看当前板块的使用方与依赖'
                : '查看源码层级、循环依赖与文件内部结构'
            }
          >
            <AtlasIcon name="layers" />
            分层
          </button>
        </div>
      )}
      {graphViewMode === 'flow' && (
        <button
          className="arch-switch-layout"
          onClick={() => setGraphViewMode('layered')}
          title="查看当前源码层级的 ELK 布局与循环检测"
        >
          源码分层 ↗
        </button>
      )}
      {root && graphViewMode === 'layered' && (
        <button
          className="arch-switch-layout"
          onClick={() => setGraphViewMode('flow')}
        >
          板块分层
        </button>
      )}
    </>
  );
  const issues = (meta?.skippedCount ?? 0) + (meta?.syntaxErrors ?? 0);
  const controls = (
    <div className="architecture-controls">
      <ArchMenu
        label="项目与报告"
        trigger={
          <>
            <AtlasIcon name="folder" />
            <b title={root}>{root ? projectName(root) : '选择项目'}</b>
            <AtlasIcon name="down" />
          </>
        }
      >
        {root && <p className="arch-path">{root}</p>}
        {roots.length > 0 && (
          <select
            aria-label="星图的本地项目"
            value={root}
            disabled={Boolean(job)}
            onChange={(e) => onRootChange(e.target.value)}
          >
            {!root && <option value="">仅查看运行记录</option>}
            {roots.map((path) => (
              <option key={path} value={path}>
                {projectName(path)}
              </option>
            ))}
          </select>
        )}
        <button disabled={disabled || Boolean(job)} onClick={onChooseFolder}>
          选择代码目录
        </button>
        {onImportReport && (
          <button disabled={disabled} onClick={onImportReport}>
            导入报告
          </button>
        )}
      </ArchMenu>
      {root && (
        <div className="arch-index">
          {' '}
          {job ? (
            <button
              type="button"
              onClick={() =>
                void architectureApi
                  .cancel(job.id)
                  .catch((error: unknown) => setError(String(error)))
              }
            >
              取消索引
            </button>
          ) : (
            <button
              className="arch-update"
              type="button"
              onClick={() => void index()}
              disabled={!root}
            >
              <AtlasIcon name="refresh" />
              {meta ? '更新索引' : '分析项目'}
            </button>
          )}
          {meta && (
            <ArchMenu
              label="索引与诊断"
              active={issues > 0 || meta.truncated}
              trigger={
                <>
                  {(issues > 0 || meta.truncated) && (
                    <>
                      <AtlasIcon name="alert" />
                      {issues || '截断'}
                    </>
                  )}
                  <AtlasIcon name="down" />
                </>
              }
            >
              <strong>索引与诊断</strong>
              {meta && <Summary meta={meta} />}
              {meta &&
                (meta.truncated ||
                  meta.skippedCount > 0 ||
                  meta.syntaxErrors > 0) && (
                  <p className="architecture-coverage dev-muted">
                    {[
                      meta.truncated ? '索引达到扫描或事件上限' : null,
                      meta.skippedCount
                        ? `${number(meta.skippedCount)} 项无法读取或解析`
                        : null,
                      meta.syntaxErrors
                        ? `${number(meta.syntaxErrors)} 个文件包含语法错误`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
            </ArchMenu>
          )}
        </div>
      )}
      {showAtlas && <div ref={setToolsHost} className="arch-extra" />}
    </div>
  );
  return (
    <PanelState.Provider value={pane}>
      <div className="architecture-workbench" ref={pane.workspace}>
        {actionHost ? (
          createPortal(controls, actionHost)
        ) : (
          <div className="architecture-header">{controls}</div>
        )}
        {job && (
          <div className="architecture-job" role="status">
            <progress />
            <span>
              {PHASE_LABEL[job.progress.phase]} · {number(job.progress.files)}{' '}
              个文件
            </span>
          </div>
        )}
        {(status || error) && (
          <div
            className={`architecture-message${error ? ' dev-negative' : ''}`}
            role={error ? 'alert' : 'status'}
          >
            <span>{error || status}</span>
            <button
              type="button"
              aria-label="关闭索引消息"
              onClick={() => {
                setStatus('');
                setError('');
              }}
            >
              ×
            </button>
          </div>
        )}
        {root && (
          <div className="architecture-atlas-host" hidden={!showAtlas}>
            <ProjectAtlas
              views={views}
              layered={graphViewMode === 'flow'}
              toolsHost={toolsHost}
              key={root + ':' + version}
              root={root}
              active={active && showAtlas}
              meta={meta}
              busy={Boolean(job)}
              onIndex={() => void index()}
              onFile={(path) => {
                setGraphViewMode('galaxy');
                setRuntimeOnly(false);
                setTraceId('');
                setQuery('');
                navigate({ ...overview, focus: 'file:' + path });
                revealNode();
              }}
            />
          </div>
        )}
        {!showAtlas && (
          <>
            <div className="architecture-tools">
              {views}
              {graphViewMode === 'galaxy' && canFocus && (
                <button
                  className="arch-switch-layout"
                  onClick={() => setFocusMode((v) => !v)}
                >
                  {focusMode ? '自由星系' : '聚焦视图'}
                </button>
              )}
              {meta && (
                <nav className="architecture-breadcrumb" aria-label="架构层级">
                  <button
                    className="architecture-back"
                    aria-label="返回上一处"
                    type="button"
                    disabled={!history.length && !parent}
                    onClick={goBack}
                  >
                    ←
                  </button>
                  {slice?.breadcrumbs.map((node, index) => (
                    <span key={node.id}>
                      {index > 0 && <span aria-hidden="true">/</span>}
                      <button
                        type="button"
                        aria-current={
                          node.id === slice.focus.id ? 'location' : undefined
                        }
                        onClick={() => enter(node)}
                        title={node.path || node.name}
                      >
                        {node.name}
                      </button>
                    </span>
                  ))}
                  {slice && slice.focus.children > ARCHITECTURE_PAGE_SIZE && (
                    <div className="architecture-pagination">
                      <button
                        type="button"
                        aria-label="架构上一组"
                        disabled={offset === 0}
                        onClick={() =>
                          navigate({
                            focus,
                            offset: Math.max(
                              0,
                              offset - ARCHITECTURE_PAGE_SIZE,
                            ),
                            selected: null,
                          })
                        }
                      >
                        ‹
                      </button>
                      <span>
                        {offset + 1}–{offset + slice.nodes.length} /{' '}
                        {slice.focus.children}
                      </span>
                      <button
                        type="button"
                        aria-label="架构下一组"
                        disabled={
                          offset + ARCHITECTURE_PAGE_SIZE >=
                          slice.focus.children
                        }
                        onClick={() =>
                          navigate({
                            focus,
                            offset: offset + ARCHITECTURE_PAGE_SIZE,
                            selected: null,
                          })
                        }
                      >
                        ›
                      </button>
                    </div>
                  )}
                </nav>
              )}

              {meta && (
                <>
                  {' '}
                  <div
                    className="architecture-search"
                    onBlur={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget))
                        setQuery('');
                    }}
                  >
                    <AtlasIcon name="search" />
                    <input
                      aria-label="搜索项目符号"
                      role="combobox"
                      autoComplete="off"
                      aria-expanded={!!normalizedQuery}
                      aria-controls={normalizedQuery ? searchId : undefined}
                      aria-activedescendant={
                        currentHits?.length
                          ? searchId + '-' + resultCursor
                          : undefined
                      }
                      placeholder="搜索模块、文件或函数"
                      value={query}
                      onChange={(event) => {
                        setResultIndex(0);
                        setQuery(event.target.value);
                      }}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return;
                        if (event.key === 'Escape') setQuery('');
                        if (
                          currentHits?.length &&
                          (event.key === 'ArrowDown' || event.key === 'ArrowUp')
                        ) {
                          event.preventDefault();
                          setResultIndex(
                            (resultCursor +
                              currentHits.length +
                              (event.key === 'ArrowDown' ? 1 : -1)) %
                              currentHits.length,
                          );
                        }
                        if (event.key === 'Enter' && currentHits?.length)
                          enter(currentHits[resultCursor]);
                      }}
                    />
                    {normalizedQuery && (
                      <div
                        className="architecture-search-results"
                        id={searchId}
                        ref={resultList}
                        role="listbox"
                        aria-label="符号搜索结果"
                      >
                        {currentHits ? (
                          currentHits.length ? (
                            currentHits.map((node, i) => (
                              <button
                                type="button"
                                key={node.id}
                                role="option"
                                id={searchId + '-' + i}
                                aria-selected={resultCursor === i}
                                onClick={() => enter(node)}
                              >
                                <DevelopmentFileIcon
                                  name={
                                    node.path.split('/').at(-1) || node.name
                                  }
                                  kind={
                                    node.kind === 'module'
                                      ? 'folder'
                                      : node.kind === 'project'
                                        ? 'project'
                                        : 'file'
                                  }
                                />
                                <span>
                                  <strong>
                                    {node.qualifiedName ?? node.name}
                                  </strong>
                                  <small>
                                    {node.path}
                                    {node.line ? `:${node.line}` : ''}
                                  </small>
                                </span>
                              </button>
                            ))
                          ) : (
                            <p className="dev-muted">没有匹配项。</p>
                          )
                        ) : (
                          <p className="dev-muted">正在搜索…</p>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
              <div className="arch-tool-spacer" />
              {(meta || runs.some((r) => r.hasReport)) && (
                <ArchMenu
                  label="关系筛选与运行记录"
                  active={
                    !!traceId ||
                    filters.neighbours ||
                    !filters.import ||
                    !filters.inferred ||
                    !filters.call ||
                    !filters.containment
                  }
                  trigger={
                    <>
                      <AtlasIcon name="filter" />
                      <span>筛选</span>
                      <AtlasIcon name="down" />
                    </>
                  }
                >
                  {(
                    [
                      { id: 'containment', label: '包含' },
                      { id: 'import', label: '导入' },
                      { id: 'call', label: '调用' },
                      { id: 'inferred', label: '推断边' },
                      { id: 'neighbours', label: '仅邻接' },
                    ] as const
                  ).map((item) => (
                    <label key={item.id}>
                      <input
                        type="checkbox"
                        checked={filters[item.id]}
                        onChange={(event) => {
                          setFilters((current) => ({
                            ...current,
                            [item.id]: event.target.checked,
                          }));
                          if (
                            link &&
                            ((item.id as RelationKind) === link.kind ||
                              item.id === 'inferred')
                          )
                            setLink(null);
                        }}
                      />
                      {item.label}
                    </label>
                  ))}
                  <select
                    className="architecture-trace-select"
                    aria-label="叠加运行记录"
                    value={traceId}
                    onChange={(event) => {
                      setTraceId(event.target.value);
                      setRuntimeFilter(fullRuntime);
                      setRuntimeFocus(null);
                      setObservedLink(null);
                      setRuntimeOnly(false);
                      setRightPanel(event.target.value ? 'runtime' : null);
                      if (event.target.value) pane.setHidden(false);
                    }}
                  >
                    <option value="">叠加运行记录</option>
                    {runs
                      .filter((run) => run.hasReport)
                      .map((run) => (
                        <option value={run.id} key={run.id}>
                          {TRACE_TOOL_LABEL[run.tool]} · {run.title} ·{' '}
                          {formatRunDate(run.startedAt)}
                        </option>
                      ))}
                  </select>
                </ArchMenu>
              )}
              <PanelToggle />
            </div>
            {trace && (
              <RuntimeControls
                calls={trace.calls}
                filter={runtimeFilter}
                onChange={setRuntimeFilter}
                runtimeOnly={showRuntime}
                onMode={(mode) => {
                  setRuntimeOnly(mode);
                  selectRuntime(null);
                }}
              />
            )}
            {selectedRun && (
              <div className="architecture-observation-status" role="status">
                {currentRecording?.error ??
                  (!trace
                    ? '正在读取运行记录…'
                    : showRuntime
                      ? `运行图 · ${calls.length} / ${trace.calls.length} 个事件${trace.truncated ? ' · 报告存在截断' : ''}`
                      : showOverlay?.error
                        ? showOverlay.error
                        : !overlay
                          ? '正在关联运行记录…'
                          : [
                              `运行记录 · ${number(overlay.matchedSymbols)} 次匹配符号 · ${number(overlay.matchedFiles)} 次仅匹配文件 · ${number(overlay.unmatched + (showOverlay?.withoutSource ?? 0))} 次未匹配`,
                              selectedRun.tool === 'viztracer' &&
                                '调用连线按同线程时间区间推断',
                              overlay.staleSource &&
                                `索引与录制时的入口源码不同，已跳过 ${overlay.staleSource}`,
                              showOverlay?.truncated && '报告存在截断',
                            ]
                              .filter(Boolean)
                              .join(' · '))}
              </div>
            )}

            <div className="architecture-body">
              {showRuntime && runtime && selectedRun ? (
                <ArchitectureRuntimeGalaxy
                  runId={selectedRun.id}
                  summary={runtime}
                  selected={runtimeFocus}
                  onSelect={selectRuntime}
                  onEdge={(edge) => {
                    const names = new Map(
                      runtime.hotspots.map((node) => [
                        node.id,
                        node.service
                          ? `${node.service} · ${node.name}`
                          : node.name,
                      ]),
                    );
                    selectObservedLink({
                      source: names.get(edge.source) ?? edge.source,
                      target: names.get(edge.target) ?? edge.target,
                      count: edge.recorded + edge.stack + edge.interval,
                      inferred: edge.interval,
                      recorded: edge.recorded,
                      stack: edge.stack,
                      durationMs: edge.durationMs,
                    });
                  }}
                />
              ) : slice && inspected ? (
                graphViewMode === 'layered' ? (
                  <ArchitectureLayeredView
                    key={`layered:${root}:${slice.focus.id}:${offset}`}
                    root={root}
                    slice={slice}
                    links={visibleLinks}
                    selected={selected}
                    overlay={overlay}
                    onSelect={selectNode}
                    onEnter={enter}
                  />
                ) : canFocus && focusMode ? (
                  <SymbolFocus
                    slice={slice}
                    links={visibleLinks}
                    center={inspected}
                    enter={enter}
                    select={selectNode}
                    inspect={inspectLink}
                    containment={filters.containment && !filters.neighbours}
                  />
                ) : (
                  <ArchitectureGalaxy
                    key={`${root}:${slice.focus.id}:${offset}`}
                    root={root}
                    slice={slice}
                    links={visibleLinks}
                    containment={filters.containment}
                    neighbours={filters.neighbours}
                    selected={selected}
                    overlay={overlay}
                    onSelect={selectNode}
                    onEnter={enter}
                    onLink={inspectLink}
                    onObservedLink={(edge) => {
                      const nodes = [slice.focus, ...slice.nodes];
                      selectObservedLink({
                        source:
                          nodes.find((node) => node.id === edge.source)?.name ??
                          edge.source,
                        target:
                          nodes.find((node) => node.id === edge.target)?.name ??
                          edge.target,
                        count: edge.count,
                        inferred: edge.inferred ?? 0,
                      });
                    }}
                  />
                )
              ) : (
                <div className="dev-empty dev-centered">
                  {!root && !selectedRun ? (
                    <div className="arch-start">
                      <AtlasIcon name="folder" />
                      <h3>打开项目，查看架构</h3>
                      <p>
                        选择本地代码目录后，分析项目即可从入口、依赖和调用关系读到源码。
                      </p>
                      <div>
                        <button
                          className="dev-accent"
                          disabled={disabled}
                          onClick={onChooseFolder}
                        >
                          选择代码目录
                        </button>
                        {onImportReport && (
                          <button disabled={disabled} onClick={onImportReport}>
                            导入报告
                          </button>
                        )}
                      </div>
                    </div>
                  ) : meta === undefined || meta ? (
                    '正在读取架构索引…'
                  ) : job ? (
                    '索引保存后将显示模块和文件。'
                  ) : (
                    <div className="arch-start">
                      <AtlasIcon name="star" />
                      <h3>生成源码索引</h3>
                      <p>分析后可浏览模块、文件和符号，定位导入与调用关系。</p>
                      <button
                        className="dev-accent"
                        onClick={() => void index()}
                      >
                        分析项目
                      </button>
                    </div>
                  )}
                </div>
              )}
              <ArchPanel>
                <div className="architecture-side">
                  <div
                    className="architecture-side-tabs"
                    role="group"
                    aria-label="星图右侧面板"
                  >
                    <button
                      aria-pressed={panel === 'node'}
                      onClick={() => setRightPanel('node')}
                    >
                      节点详情
                    </button>
                    {selectedRun && (
                      <button
                        aria-pressed={panel === 'runtime'}
                        onClick={() => setRightPanel('runtime')}
                      >
                        运行分析
                      </button>
                    )}
                    <ArchMenu
                      label="侧栏工具"
                      active={showGit || panel === 'ai'}
                      trigger={
                        <>
                          {showGit ? 'Git' : panel === 'ai' ? 'AI' : ''}
                          <AtlasIcon name="more" />
                        </>
                      }
                    >
                      {root && (
                        <button
                          aria-pressed={showGit}
                          onClick={() => setRightPanel('git')}
                        >
                          Git 记录
                        </button>
                      )}
                      <button
                        aria-pressed={panel === 'ai'}
                        onClick={() => setRightPanel('ai')}
                      >
                        本地 AI
                      </button>
                    </ArchMenu>
                  </div>
                  {panel === 'node' &&
                    (inspected ? (
                      <ArchitectureInspector
                        key={`${version}:${link ? `${link.source}:${link.target}:${link.kind}:${link.quality}` : inspected.id}`}
                        root={root}
                        node={inspected}
                        version={version}
                        link={link}
                        onEnter={enter}
                        onCloseLink={() => setLink(null)}
                      />
                    ) : (
                      <div className="dev-empty">
                        索引生成后会显示节点详情。
                      </div>
                    ))}
                  {panel === 'runtime' &&
                    (runtime ? (
                      <RuntimeInspector
                        summary={runtime}
                        calls={calls}
                        selected={runtimeFocus}
                        selectedLink={selectedObservedLink}
                        onSelect={selectRuntime}
                        onLocate={async (path) => {
                          const raw = path.replaceAll('\\', '/');
                          const base = root
                            .replaceAll('\\', '/')
                            .replace(/\/$/, '');
                          const relative = raw
                            .toLowerCase()
                            .startsWith(`${base.toLowerCase()}/`)
                            ? raw.slice(base.length + 1)
                            : raw;
                          if (/^(?:[a-z]:|\/)/i.test(relative))
                            throw new Error('该源码位置在当前项目之外。');
                          await openCommittedFile(relative);
                          setRuntimeOnly(false);
                        }}
                      />
                    ) : (
                      <p className="dev-empty">
                        {currentRecording?.error ?? '正在读取运行证据…'}
                      </p>
                    ))}
                  <div
                    className="architecture-side-history"
                    hidden={panel !== 'ai'}
                  >
                    <DevelopmentAnalysis
                      active={panel === 'ai' && active && !pane.hidden}
                    />
                  </div>
                  <div className="architecture-side-history" hidden={!showGit}>
                    <ArchitectureGitHistory
                      root={root}
                      active={active && showGit && !pane.hidden}
                      path={inspected?.path || null}
                      onOpenPath={openCommittedFile}
                    />
                  </div>
                </div>
              </ArchPanel>
            </div>
          </>
        )}
      </div>
    </PanelState.Provider>
  );
}

export function ArchitectureWorkspace(props: WorkspaceProps) {
  return <ArchitectureProject key={props.root} {...props} />;
}
