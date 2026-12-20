import {
  ArchMenu,
  PanelState,
  ArchPanel,
  PanelToggle,
} from '../ArchitectureChrome';
import type { Direction } from './atlas-layout';
import {
  useId,
  useContext,
  type ReactNode,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  architectureApi,
  type ArchitectureNode,
  type ArchitectureMeta,
} from '../architecture-api';
import { publishDevelopmentContext } from '../../development-context';
import { fullRuntime } from '../../runtime-analysis';
import {
  searchTopics,
  type Atlas,
  type Topic,
  type buildProject,
} from './atlas-model';
import { AtlasCanvas } from './AtlasCanvas';
import { AtlasIcon } from '../ArchitectureIcon';
import { TopicIcon } from './TopicIcon';
import { AtlasDetail, type AtlasFocus } from './AtlasDetail';
import {
  applyExplanations,
  explainArchitecture,
  readExplanations,
} from './semantic';
import { readDevelopmentProvider } from '../../local-development-provider';
import { usePreferencesStore } from '../../../stores/use-preferences-store';
import './atlas.css';

interface AtlasProps {
  views: ReactNode;
  layered: boolean;
  controls: ReactNode;
  onOpenAnalysis: () => void;
  root: string;
  active: boolean;
  meta: ArchitectureMeta | null | undefined;
  busy: boolean;
  onIndex: () => void;
  onFile: (path: string) => void;
}
type Result = ReturnType<typeof buildProject>;
const title = {
  model: '本机 AI 解读',
  index: '本地架构',
  knowledge: '知识图谱',
  domain: '业务流程',
};
const pageSize = 12;

function useAtlasSearch(
  atlas: Atlas,
  root: string,
  query: string,
  active: boolean,
) {
  const search = useDeferredValue(query.trim());
  const [symbols, setSymbols] = useState<{
    query: string;
    nodes: ArchitectureNode[];
  }>();
  const local = useMemo(
    () => (search ? searchTopics(atlas, search) : []),
    [atlas, search],
  );
  const full =
    active &&
    search.length >= 2 &&
    (atlas.source === 'index' || atlas.source === 'model');
  useEffect(() => {
    if (!full) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void architectureApi
        .search(root, search)
        .then((nodes) => {
          if (current)
            setSymbols({
              query: search,
              nodes: nodes.filter(
                (n) =>
                  n.kind === 'symbol' && atlas.topics.has('n:file:' + n.path),
              ),
            });
        })
        .catch(() => {
          if (current) setSymbols({ query: search, nodes: [] });
        });
    }, 180);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [root, search, atlas, full]);
  const hits = useMemo(() => {
    const indexed = full && symbols?.query === search ? symbols.nodes : [];
    const topics = local.map((t) => ({
      key: t.key,
      title: t.name,
      subtitle: t.concept?.filePath || t.summary,
      target: { id: t.key },
    }));
    const matches = indexed.map((n) => ({
      key: 'symbol:' + n.id,
      title: n.name,
      subtitle: n.path + ' · L' + (n.line ?? 1),
      target: {
        id: 'n:file:' + n.path,
        source: { path: n.path, line: n.line ?? 1 },
      },
    }));
    const split = topics.findIndex(
      (row) => !row.title.toLowerCase().includes(search.toLowerCase()),
    );
    const at = split < 0 ? topics.length : split;
    return [...topics.slice(0, at), ...matches, ...topics.slice(at)];
  }, [full, local, search, symbols]);
  return {
    hits: search === query.trim() ? hits : [],
    searching: search !== query.trim() || (full && symbols?.query !== search),
  };
}

function Explorer({
  views,
  actions,
  onOpenAnalysis,
  layered,
  stats,
  root,
  active,
  atlas,
  base,
  onFile,
}: { atlas: Atlas; base?: Atlas; stats: ReactNode; actions: ReactNode } & Pick<
  AtlasProps,
  'root' | 'active' | 'onFile' | 'views' | 'layered' | 'onOpenAnalysis'
>) {
  const pane = useContext(PanelState);
  const [direction, setDirection] = useState<Direction>('both');
  const indexed = (path: string) => !!base?.topics.has('n:file:' + path);
  const [location, setLocation] = useState<AtlasFocus>({ id: atlas.roots[0] });
  const [stack, setStack] = useState<AtlasFocus[]>([]);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const listId = useId();
  const results = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<number | null>(null);
  const selected = atlas.topics.get(location.id)!;
  const parent = atlas.topics.get(selected.parent);
  const ids = parent?.children ?? atlas.roots;
  const page = Math.floor(ids.indexOf(location.id) / pageSize);
  const topics = useMemo(
    () =>
      ids
        .slice(page * pageSize, (page + 1) * pageSize)
        .map((id) => atlas.topics.get(id)!),
    [atlas, ids, page],
  );
  const { hits, searching } = useAtlasSearch(atlas, root, query, active);
  const cursor = Math.min(highlight, Math.max(0, hits.length - 1));
  useEffect(() => {
    results.current?.children[cursor]?.scrollIntoView({ block: 'nearest' });
  }, [cursor, hits]);
  const tour = useMemo(
    () =>
      atlas.graph.tour.length
        ? atlas.graph.tour
        : [...atlas.topics.values()]
            .filter(
              (t) =>
                t.kind === '流程' || (atlas.source !== 'domain' && !t.parent),
            )
            .map((t, i) => ({
              order: i + 1,
              title: t.name,
              description: t.summary,
              nodeIds: t.members,
              languageLesson: '',
            })),
    [atlas],
  );
  const lesson = step === null ? null : tour[step];
  const lessonKey =
    'seamind.architecture.tour:' +
    JSON.stringify([root, atlas.origin, atlas.graph.project.analyzedAt]);
  function resume() {
    let saved = 0;
    try {
      saved = Number(localStorage.getItem(lessonKey));
    } catch {
      /* optional */
    }
    goStep(Number.isInteger(saved) && tour[saved] ? saved : 0);
  }
  function finish() {
    setStep(null);
    try {
      localStorage.removeItem(lessonKey);
    } catch {
      /* optional */
    }
  }
  function visit(next: AtlasFocus) {
    if (pane.hidden && (next.edge || next.source || query))
      pane.setHidden(false);
    if (
      location.id !== next.id ||
      location.edge !== next.edge ||
      location.source !== next.source
    ) {
      setStack((old) => [...old.slice(-79), location]);
      setLocation(next);
    }
    setQuery('');
  }
  function select(id: string) {
    visit({ id });
  }
  function enter(t: Topic) {
    if (t.children.length) select(t.children[0]);
    else if (
      t.key === selected.key &&
      t.concept?.filePath &&
      indexed(t.concept.filePath)
    )
      onFile(t.concept.filePath);
    else select(t.key);
  }
  function goStep(index: number) {
    if (pane.hidden) pane.setHidden(false);
    const node = tour[index].nodeIds[0];
    const concept = atlas.topics.get('n:' + node)!;
    if (atlas.source === 'index') select(atlas.roots[index] ?? concept.key);
    else if (atlas.source === 'model' && concept.parent) select(concept.parent);
    else select(concept.key);
    setStep(index);
    try {
      localStorage.setItem(lessonKey, String(index));
    } catch {
      /* optional */
    }
  }
  const parents: Topic[] = [];
  for (let item = parent; item; item = atlas.topics.get(item.parent))
    parents.unshift(item);
  useEffect(() => {
    if (!active) return;
    const members = selected.members
      .slice(0, 10)
      .map((k) => atlas.topics.get('n:' + k)!.concept!);
    const first = members.find(
      (n) => n.filePath && base?.topics.has('n:file:' + n.filePath),
    );
    const inputs = atlas.inbound.get(selected.key) ?? [],
      outputs = atlas.outbound.get(selected.key) ?? [];
    const links = location.edge
      ? [location.edge]
      : [...outputs.slice(0, 5), ...inputs.slice(0, 5)];
    publishDevelopmentContext({
      root,
      section: 'architecture',
      filePath: first?.filePath,
      graph: {
        node: first?.filePath
          ? {
              id: 'file:' + first.filePath,
              name: selected.name,
              path: first.filePath,
              kind: 'file',
              line: first.lineRange?.[0] ?? 1,
            }
          : null,
        link: null,
        filter: fullRuntime,
        runtimeOnly: false,
        atlas: {
          title: selected.name,
          summary: selected.summary,
          origin: atlas.origin,
          members: members.map((n) => n.filePath || n.name),
          dependencies: outputs
            .slice(0, 15)
            .map((e) => atlas.topics.get(e.to)!.name),
          consumers: inputs
            .slice(0, 15)
            .map((e) => atlas.topics.get(e.from)!.name),
          evidence: links.flatMap((e) =>
            e.examples
              .slice(0, 2)
              .map((r) =>
                [
                  r.source,
                  r.type,
                  r.target,
                  r.line,
                  r.inferred ? '推断' : '',
                  r.description,
                ]
                  .join(' ')
                  .slice(0, 480),
              ),
          ),
        },
      },
    });
  }, [root, atlas, base, selected, active, location.edge]);
  return (
    <>
      <div className="atlas-nav">
        {views}
        <button
          disabled={!stack.length}
          onClick={() => {
            setLocation(stack.at(-1)!);
            setStack((old) => old.slice(0, -1));
            setStep(null);
          }}
          aria-label="返回上一处"
        >
          ←
        </button>
        <nav aria-label="板块层级">
          <button onClick={() => select(atlas.roots[0])}>
            {atlas.graph.project.name}
          </button>
          {!parents.length && <span>/ 项目全景</span>}
          {parents.map((t) => (
            <span key={t.key}>
              {' '}
              / <button onClick={() => select(t.key)}>{t.name}</button>
            </span>
          ))}
        </nav>
        {ids.length > pageSize && (
          <div className="atlas-page">
            <button
              disabled={!page}
              onClick={() => select(ids[(page - 1) * pageSize])}
            >
              ‹
            </button>
            {page + 1} / {Math.ceil(ids.length / pageSize)}
            <button
              disabled={(page + 1) * pageSize >= ids.length}
              onClick={() => select(ids[(page + 1) * pageSize])}
            >
              ›
            </button>
          </div>
        )}
        <div
          className="atlas-search"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setQuery('');
          }}
        >
          <AtlasIcon name="search" />
          <input
            type="search"
            placeholder="搜索板块、技术、文件或符号"
            aria-label="搜索架构"
            value={query}
            autoComplete="off"
            role="combobox"
            aria-expanded={!!query.trim()}
            aria-controls={query.trim() ? listId : undefined}
            aria-activedescendant={
              query.trim() && hits[cursor] ? listId + '-' + cursor : undefined
            }
            onChange={(e) => {
              setHighlight(0);
              setQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') setQuery('');
              if (
                hits.length &&
                (e.key === 'ArrowDown' || e.key === 'ArrowUp')
              ) {
                e.preventDefault();
                setHighlight(
                  (cursor + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) %
                    hits.length,
                );
              }
              if (e.key === 'Enter' && hits[cursor]) visit(hits[cursor].target);
            }}
          />
          {query.trim() && (
            <div
              className="atlas-hits"
              role="listbox"
              id={listId}
              ref={results}
            >
              {!hits.length && (
                <p>{searching ? '正在搜索…' : '没有匹配的板块、文件或符号'}</p>
              )}
              {hits.map((t, i) => (
                <button
                  role="option"
                  id={listId + '-' + i}
                  aria-selected={cursor === i}
                  key={t.key}
                  onClick={() => visit(t.target)}
                >
                  {'source' in t.target ? (
                    <AtlasIcon name="fn" />
                  ) : (
                    <TopicIcon topic={atlas.topics.get(t.target.id)!} />
                  )}
                  <b>{t.title}</b>
                  <small>{t.subtitle}</small>
                </button>
              ))}
            </div>
          )}
        </div>

        <ArchMenu
          label="关系筛选"
          active={direction !== 'both'}
          trigger={
            <>
              <AtlasIcon name="filter" />
              <span>筛选</span>
              <AtlasIcon name="down" />
            </>
          }
        >
          {(['both', 'in', 'out'] as const).map((k) => (
            <button
              key={k}
              aria-pressed={direction === k}
              onClick={() => setDirection(k)}
            >
              {{ both: '全部方向', in: '仅看被依赖', out: '仅看依赖' }[k]}
            </button>
          ))}
        </ArchMenu>
        {tour.length > 0 && (
          <button
            className="atlas-guide-button"
            aria-pressed={step !== null}
            onClick={() =>
              step === null
                ? resume()
                : pane.hidden
                  ? pane.setHidden(false)
                  : setStep(null)
            }
          >
            <AtlasIcon name="tour" />
            {step === null ? '架构导读' : pane.hidden ? '继续导读' : '退出导读'}
          </button>
        )}
        {actions}
        <PanelToggle />
      </div>
      <div className="atlas-body">
        <AtlasCanvas
          layered={layered}
          stats={stats}
          direction={direction}
          setDirection={setDirection}
          key={selected.parent + ':' + page}
          atlas={atlas}
          topics={topics}
          selected={selected.key}
          select={select}
          enter={enter}
          inspect={(edge) => visit({ id: selected.key, edge })}
        />

        <ArchPanel>
          <div
            className={
              lesson ? 'atlas-detail-host is-guided' : 'atlas-detail-host'
            }
          >
            {lesson && step !== null && (
              <section
                className="atlas-lesson"
                aria-label="导读步骤"
                aria-live="polite"
              >
                <progress
                  aria-label="导读进度"
                  max={tour.length}
                  value={step + 1}
                />
                <div>
                  <div className="atlas-lesson-header">
                    <strong>
                      {step + 1} / {tour.length} · {lesson.title}
                    </strong>
                    {step > 0 && (
                      <button onClick={() => goStep(0)}>从头读</button>
                    )}
                  </div>
                  <p>
                    {lesson.description} {lesson.languageLesson}
                  </p>
                  {lesson.nodeIds.slice(0, 6).map((id) => (
                    <button key={id} onClick={() => select('n:' + id)}>
                      {atlas.topics.get('n:' + id)?.name}
                    </button>
                  ))}
                </div>
              </section>
            )}
            <AtlasDetail
              onOpenAnalysis={onOpenAnalysis}
              key={
                selected.key +
                ':' +
                (location.edge
                  ? JSON.stringify([location.edge.from, location.edge.to])
                  : '') +
                ':' +
                (location.source?.line ?? '')
              }
              location={location}
              root={root}
              atlas={atlas}
              topic={selected}
              select={select}
              enter={enter}
              onFile={onFile}
              active={active && !pane.hidden}
              indexed={indexed}
            />

            {lesson && step !== null && (
              <div className="atlas-tour-controls">
                <button disabled={!step} onClick={() => goStep(step - 1)}>
                  上一步
                </button>
                <button onClick={() => setStep(null)}>退出</button>
                <button
                  className="dev-accent"
                  onClick={() =>
                    step + 1 === tour.length ? finish() : goStep(step + 1)
                  }
                >
                  {step + 1 === tour.length ? '完成导读' : '下一步'}
                </button>
              </div>
            )}
          </div>
        </ArchPanel>
      </div>
    </>
  );
}

function exportGraph(atlas: Atlas, meta: AtlasProps['meta']) {
  const graph = atlas.graph;
  const payload =
    atlas.source === 'index' || atlas.source === 'model'
      ? {
          ...graph,
          project: {
            ...graph.project,
            languages: Object.keys(meta?.languages ?? {}),
          },
        }
      : graph;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(payload)], { type: 'application/json' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download =
    atlas.source === 'domain' ? 'domain-graph.json' : 'knowledge-graph.json';
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 15000);
}

export function ProjectAtlas(props: AtlasProps) {
  const { active, root, meta, busy, onIndex } = props;
  const [result, setResult] = useState<Result>();
  const [imported, setImported] = useState<Atlas>();
  const [index, setIndex] = useState(0);
  const [mapVersion, bumpVersion] = useState(0);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [reload, setReload] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const job = useRef<Worker | null>(null);
  const name = root.split(/[/\\]/).filter(Boolean).at(-1) ?? root;
  const [generated, setGenerated] = useState<Atlas>();
  const [progress, setProgress] = useState('');
  const task = useRef<AbortController | null>(null);
  const base = result?.maps.find((m) => m.source === 'index');
  const maps = [
    ...(imported ? [imported] : []),
    ...(generated ? [generated] : []),
    ...(result?.maps ?? []),
  ];
  const cacheKey = 'seamind:project-atlas:v1:' + root;
  useEffect(() => () => task.current?.abort(), []);
  useEffect(() => {
    if (!base || !meta) return;
    try {
      const cache = JSON.parse(localStorage.getItem(cacheKey) ?? 'null');
      if (
        cache?.version === meta.indexedAt &&
        typeof cache.model === 'string'
      ) {
        const rows = readExplanations(
          JSON.stringify(cache.rows),
          0,
          base.topics.size,
        );
        setGenerated(applyExplanations(base, rows, cache.model));
      }
    } catch {
      /* Missing or outdated local descriptions do not prevent reading the index. */
    }
  }, [base, meta, cacheKey]);
  async function analyze() {
    if (!base || !meta || task.current) return;
    const ctrl = new AbortController();
    task.current = ctrl;
    setError('');
    try {
      const provider = readDevelopmentProvider(
        usePreferencesStore.getState().providerSettings,
      );
      const rows = await explainArchitecture(
        base,
        provider,
        ctrl.signal,
        setProgress,
      );
      ctrl.signal.throwIfAborted();
      setGenerated(applyExplanations(base, rows, provider.model));
      bumpVersion((v) => v + 1);
      setIndex(imported ? 1 : 0);
      try {
        localStorage.setItem(
          cacheKey,
          JSON.stringify({
            rows,
            version: meta.indexedAt,
            model: provider.model,
          }),
        );
      } catch {
        setError('本次解读已生成，但本地存储空间不足，无法缓存。');
      }
    } catch (e) {
      if (!ctrl.signal.aborted) setError(String(e));
    } finally {
      task.current = null;
      setProgress('');
    }
  }
  const atlas = maps[index] ?? maps[0];
  useEffect(() => {
    if (!active || meta === undefined || result) return;
    let disposed = false;
    setError('');
    void architectureApi
      .atlas(root)
      .then((snapshot) => {
        if (disposed) return;
        const worker = new Worker(
          new URL('./atlas.worker.ts', import.meta.url),
          { type: 'module' },
        );
        job.current = worker;
        worker.onmessage = ({
          data,
        }: {
          data: Result & { error?: string };
        }) => {
          worker.terminate();
          if (disposed) return;
          if (data.error) setError(data.error);
          else setResult(data);
        };
        worker.onerror = (e) => {
          worker.terminate();
          if (!disposed) setError(e.message || '无法生成架构总览');
        };
        worker.postMessage({ snapshot, name });
      })
      .catch((e) => {
        if (!disposed) setError(String(e));
      });
    return () => {
      disposed = true;
      job.current?.terminate();
    };
  }, [root, active, meta, result, name, reload]);
  const importing = useRef<Worker | null>(null);
  useEffect(() => () => importing.current?.terminate(), []);
  async function importFile(file: File) {
    setError('');
    if (file.size > 32 * 1024 * 1024) {
      setError('图谱文件不能超过 32 MiB');
      return;
    }
    setPending(true);
    try {
      const worker = new Worker(new URL('./atlas.worker.ts', import.meta.url), {
        type: 'module',
      });
      importing.current = worker;
      worker.onmessage = ({ data }: { data: Result & { error?: string } }) => {
        worker.terminate();
        setPending(false);
        if (data.error || !data.maps?.length) {
          setError(data.error || data.warnings.join(' · '));
          return;
        }
        setImported(data.maps[0]);
        bumpVersion((v) => v + 1);
        setIndex(0);
      };
      worker.onerror = (e) => {
        worker.terminate();
        setPending(false);
        setError(e.message || '导入图谱失败');
      };
      worker.postMessage({
        snapshot: {
          graphs: [[file.name, await file.text()]],
          files: [],
          edges: [],
          warnings: [],
          indexedAt: null,
        },
        name,
      });
    } catch (e) {
      importing.current?.terminate();
      setPending(false);
      setError(String(e));
    }
  }
  const warnings = [...(result?.warnings ?? []), ...(atlas?.warnings ?? [])];
  const local = atlas?.source === 'index' || atlas?.source === 'model';

  const actions = (
    <>
      {props.controls}
      <div className="arch-extra">
        {progress && (
          <button
            className="arch-progress"
            title={progress + ' · 取消'}
            onClick={() => task.current?.abort()}
          >
            {progress} · 取消
          </button>
        )}
        <ArchMenu label="图谱操作" trigger={<AtlasIcon name="more" />}>
          {maps.length > 1 ? (
            <select
              value={index}
              aria-label="切换图谱来源"
              onChange={(e) => setIndex(Number(e.target.value))}
            >
              {maps.map((m, i) => (
                <option key={i} value={i}>
                  {title[m.source]} · {m.origin}
                </option>
              ))}
            </select>
          ) : (
            <strong>{atlas ? title[atlas.source] : '项目架构'}</strong>
          )}

          {atlas && (
            <p className="arch-path">
              {atlas.source === 'index'
                ? '按目录、入口与索引关系归纳'
                : atlas.source === 'model'
                  ? '本机模型归纳，关系来自当前索引'
                  : '外部图谱，请对照当前源码'}
            </p>
          )}
          {base && local && !progress && (
            <button
              disabled={busy || pending}
              onClick={() => void analyze()}
              title="用本机模型归纳职责，依赖关系来自当前索引"
            >
              AI 梳理架构
            </button>
          )}
          <button
            disabled={pending || !!progress}
            onClick={() => input.current?.click()}
            title="打开 Understand-Anything 的 knowledge-graph.json 或 domain-graph.json"
          >
            {pending ? '正在导入…' : '导入图谱'}
          </button>
          {atlas && (
            <button
              onClick={() => exportGraph(atlas, meta)}
              title="下载当前图谱的 Understand-Anything 兼容 JSON"
            >
              导出 JSON
            </button>
          )}
          <button
            disabled={!!progress || pending}
            onClick={() => {
              setGenerated(undefined);
              setResult(undefined);
              setIndex(0);
              setReload((x) => x + 1);
            }}
            title="重新读取本地索引与 .ua 图谱"
            aria-label="刷新架构总览"
          >
            重新读取图谱
          </button>
        </ArchMenu>
      </div>
    </>
  );
  return (
    <section className="project-atlas" aria-label="项目架构总览">
      <input
        ref={input}
        hidden
        type="file"
        accept=".json,application/json"
        aria-label="选择图谱文件"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importFile(f);
          e.target.value = '';
        }}
      />

      {!atlas && (
        <div className="atlas-nav">
          {props.views}
          <div className="arch-tool-spacer" />
          {actions}
        </div>
      )}
      {error && (
        <div className="architecture-message dev-negative" role="alert">
          {error.replace(/^Error: /, '')}
          <button onClick={() => setError('')}>关闭</button>
        </div>
      )}
      {!!warnings.length && (
        <div className="atlas-warning">{warnings.join(' · ')}</div>
      )}
      {atlas ? (
        <Explorer
          actions={actions}
          key={
            mapVersion +
            ':' +
            index +
            ':' +
            atlas.origin +
            ':' +
            atlas.graph.project.analyzedAt
          }
          stats={
            <div
              className="atlas-counts"
              title={atlas.graph.project.description}
            >
              <span title={atlas.origin}>{title[atlas.source]}</span>
              <b>{atlas.roots.length}</b> 板块
              <b>{atlas.graph.nodes.length.toLocaleString()}</b>{' '}
              {local ? '文件' : '节点'}
              <b>{atlas.graph.edges.length.toLocaleString()}</b> 关系
            </div>
          }
          {...props}
          base={base}
          atlas={atlas}
        />
      ) : (
        <div className="atlas-empty">
          <AtlasIcon name="graph" />
          {!result ? (
            <h3>{error ? '暂时无法加载总览' : '正在汇总项目架构…'}</h3>
          ) : (
            <>
              <h3>
                {busy ? '索引完成后自动生成架构总览' : '从功能板块开始读代码'}
              </h3>
              <p>
                分析当前项目，或导入 Understand-Anything
                的知识图与业务流程。项目内的 .ua 和 .understand-anything
                目录会自动识别。
              </p>
              <div className="atlas-actions">
                <button
                  className="dev-accent"
                  disabled={busy}
                  onClick={onIndex}
                >
                  {busy ? '正在分析…' : '分析当前项目'}
                </button>
                <button
                  disabled={busy || pending || !!progress}
                  onClick={() => input.current?.click()}
                >
                  导入图谱
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
