import {
  lazy,
  memo,
  Suspense,
  useState,
  useRef,
  useEffect,
  type PointerEvent as PE,
} from 'react';
import { createPortal } from 'react-dom';
import {
  blankPlan,
  isCodeLanguage,
  moveNode,
  newNode,
  NODE_CARD_HEIGHT,
  NODE_CARD_WIDTH,
  parsePlan,
  planMarkdown,
  projectKey,
  type CodeLanguage,
  type EngineeringNode,
  type EngineeringPlan,
} from './model';
import { exampleStarters, type ExampleStarter } from './knowledge';
import { useDrafts, download } from './drafts';
import type { ChangeProposal } from './proposals';
import type { LayoutDirection } from './studio-layout';
import { registerStudioRuntime } from './studio-runtime';
import {
  liveEditor,
  openBinding,
  type StudioHost,
  type CanvasMode,
  acceptChange,
} from './bridge';
import { useStudioDrag, type Item } from './drag';
import {
  buildClassCode,
  insertRawCode,
  names,
  missingImports,
  insertSnippet,
  renderTemplate,
  type ClassBuilderOptions,
  type CodeTemplate,
} from './templates';
import { PlanPanel, NodeEditor } from './PlanPanel';
import { LibraryPanel } from './LibraryPanel';
import {
  IconArrowUpRight,
  IconBlocks,
  IconCanvas,
  IconChart,
  IconClose,
  IconCopy,
  IconDownload,
  IconMore,
  IconPlan,
  IconPlus,
  IconRedo,
  IconSend,
  IconSpark,
  IconStore,
  IconStudioLogo,
  IconTrash,
  IconUndo,
  IconUpload,
} from './icons';
import './studio.css';

const Canvas = lazy(() => import('./Canvas'));
const Agent = lazy(() => import('./AgentPanel'));
const tabs = ['方案', '组件库', 'Agent'] as const;

type Props = {
  host: StudioHost;
  visible: boolean;
  onClose: () => void;
  canvas: CanvasMode;
  show: (mode: CanvasMode) => void;
  target: HTMLDivElement | null;
};

type Config = {
  t: CodeTemplate;
  fields: Record<string, string>;
  classOpts?: ClassBuilderOptions;
  imports: boolean;
  path: string;
  snapshot?: string;
  from: number;
  to: number;
};

function defaultClassOpts(language: CodeLanguage): ClassBuilderOptions {
  return {
    className: 'ModelTrainer',
    parentClass: '',
    attributes:
      language === 'rust' || language === 'c'
        ? 'weight, bias'
        : 'model, dataset',
    methods: 'train, evaluate, predict',
    typed: language !== 'javascript' && language !== 'r',
    includeInit: true,
    includeTest: false,
  };
}

function message(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

function itemTitle(item: Item) {
  return 'topic' in item
    ? item.topic.title
    : 'template' in item
      ? item.template.title
      : '';
}

function EngineeringStudio({
  host,
  visible,
  onClose,
  canvas,
  show,
  target,
}: Props) {
  const {
    state,
    plan,
    getLatestState,
    change,
    select: choose,
    favorite,
    undo,
    error,
    canUndo,
    canRedo,
  } = useDrafts(host.root);
  const [tab, setTab] = useState<(typeof tabs)[number]>('方案');
  const [selected, setSelected] = useState('');
  const [menu, setMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [note, notify] = useState('');
  const [config, configure] = useState<Config>();
  const [context, setContext] = useState<string[]>([]);
  const [agentUsed, setAgentUsed] = useState(false);
  const [quickAsk, setQuickAsk] = useState('');
  const [draftPrompt, setDraftPrompt] = useState('');
  const [fitNonce, setFitNonce] = useState(0);
  const [layoutRequest, setLayoutRequest] = useState<{
    nonce: number;
    direction: LayoutDirection;
    algorithm: 'layered' | 'elk';
  } | null>(null);
  const [incomingProposals, setIncomingProposals] = useState<{
    id: number;
    summary: string;
    files: ChangeProposal[];
  } | null>(null);
  const [width, setWidth] = useState(
    () => Number(localStorage.getItem('seamind.studio.width')) || 360,
  );
  const [creating, setCreating] = useState(false);
  const [newPath, setNewPath] = useState('');
  const sidebar = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const resizer = useRef<{ x: number; width: number } | null>(null);
  const active = host.activePath ? host.files[host.activePath] : undefined;
  const node = plan?.nodes.find((n) => n.id === selected);
  const expanded = canvas === 'full' || canvas === 'split';

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [tab, selected, config?.t.id, menu, plan?.id]);

  useEffect(() => {
    if (note) {
      const id = setTimeout(() => notify(''), 5500);
      return () => clearTimeout(id);
    }
  }, [note]);

  // Expose live controller on studio-runtime bus so API Agent, CLI & MCP tools can drive the canvas directly.
  const runtimeRefs = useRef({
    host,
    selected,
    canUndo,
    getLatestState,
    change,
    choose,
    undo,
    show,
  });
  runtimeRefs.current = {
    host,
    selected,
    canUndo,
    getLatestState,
    change,
    choose,
    undo,
    show,
  };

  useEffect(() => {
    const key = projectKey(host.root);
    return registerStudioRuntime({
      projectKey: key,
      root: host.root,
      getState: () => runtimeRefs.current.getLatestState(),
      getPlan: () => {
        const d = runtimeRefs.current.getLatestState();
        return d?.plans.find((p) => p.id === d.current);
      },
      getSelectedNodeId: () => runtimeRefs.current.selected,
      changePlan: (fn, field) => {
        let result: EngineeringPlan | null = null;
        runtimeRefs.current.change((p) => {
          const next = fn(p);
          result = next;
          return next;
        }, field);
        return result;
      },
      selectPlan: (id, addPlan, remove) => {
        runtimeRefs.current.choose(id, addPlan, remove);
      },
      undo: (redo) => runtimeRefs.current.undo(redo),
      canUndo: () => runtimeRefs.current.canUndo,
      openCanvas: (mode) => runtimeRefs.current.show(mode),
      requestLayout: (direction, algorithm) => {
        setLayoutRequest((prev) => ({
          nonce: (prev?.nonce ?? 0) + 1,
          direction,
          algorithm,
        }));
      },
      requestFit: () => setFitNonce((n) => n + 1),
      focusNode: (nodeId) => {
        setMenu(false);
        configure(undefined);
        setSelected(nodeId);
      },
      getHost: () => runtimeRefs.current.host,
      submitCodeProposals: (proposals, summary) => {
        setAgentUsed(true);
        setMenu(false);
        configure(undefined);
        setSelected('');
        setTab('Agent');
        setIncomingProposals({
          id: Date.now(),
          summary,
          files: proposals,
        });
      },
    });
  }, [host.root]);

  function chooseTab(t: typeof tab) {
    setTab(t);
    setSelected('');
    configure(undefined);
    setMenu(false);
    if (t === 'Agent') setAgentUsed(true);
  }

  function inspect(id: string) {
    if (!id) {
      setSelected('');
      return;
    }
    chooseTab('方案');
    setSelected(id);
  }

  function selectFromCanvas(id: string) {
    setMenu(false);
    configure(undefined);
    setSelected(id);
  }

  function ask(item?: Item) {
    let text = '';
    if (item && 'template' in item)
      text =
        names[item.template.language] +
        ' · ' +
        item.template.title +
        '\n' +
        renderTemplate(item.template, item.template.fields);
    else if (item && 'topic' in item)
      text =
        item.topic.title + ' · ' + item.topic.use + ' · ' + item.topic.cost;
    else if (item && 'id' in item) {
      const m = plan?.nodes.find((n) => n.id === item.id);
      if (m) text = m.title + ' · ' + m.group + '\n' + m.note;
    } else if (plan) text = plan.goal + '\n' + plan.constraints;
    if (text.trim()) setContext((prev) => [...new Set([...prev, text])]);
    chooseTab('Agent');
  }

  function submitQuickAsk() {
    const text = quickAsk.trim();
    setQuickAsk('');
    if (text) setDraftPrompt(text);
    chooseTab('Agent');
  }

  function add(item: Item, point?: { x: number; y: number }, parent?: string) {
    if (!plan || 'id' in item) return;
    const n = {
      ...newNode(
        itemTitle(item),
        plan.nodes.length,
        'topic' in item ? item.topic.group : names[item.template.language],
        'topic' in item ? item.topic.use : item.template.hint,
      ),
      ...point,
      parent,
      templates: 'template' in item ? [item.template.id] : undefined,
    };
    change((p) => ({ ...p, nodes: [...p.nodes, n] }));
    notify('已加入方案 · ' + n.title);
  }

  function setup(t: CodeTemplate, el?: Element, x?: number, y?: number) {
    const path = el
      ? [...host.views]
          .find(([v]) => v.dom.contains(el))?.[1]
          .fileKey.slice(host.root.length + 2)
      : host.activePath;
    const file = path ? host.files[path] : undefined;
    const view = path ? liveEditor(host, path, el) : undefined;
    const usable =
      view &&
      file &&
      !file.isBinary &&
      !file.truncated &&
      !view.state.readOnly &&
      file.language === t.language;
    if (el && !usable) {
      notify('请拖到可编辑的 ' + names[t.language] + ' 源码中。');
      return;
    }
    const pos =
      view && x != null && y != null ? view.posAtCoords({ x, y }) : undefined;
    if (el && pos == null) {
      notify('请拖到具体代码行。');
      return;
    }
    if (usable && pos != null) view.dispatch({ selection: { anchor: pos } });
    const range = view?.state.selection.main;
    setMenu(false);
    setNewPath(
      'example.' +
        ((
          {
            python: 'py',
            javascript: 'js',
            typescript: t.title.includes('React') ? 'tsx' : 'ts',
            rust: 'rs',
            r: 'R',
            c: 'c',
            cpp: 'cpp',
            java: 'java',
            sql: 'sql',
          } as Record<string, string>
        )[t.language] ?? t.language),
    );
    configure({
      t,
      fields: t.fields,
      classOpts: t.classBuilder ? defaultClassOpts(t.language) : undefined,
      imports: true,
      path: usable ? file.relativePath : '',
      snapshot: usable ? view.state.doc.toString() : undefined,
      from: pos ?? range?.from ?? 0,
      to: pos ?? range?.to ?? 0,
    });
  }

  const start = useStudioDrag((item, el, x, y) => {
    const drop = el.closest<HTMLElement>('[data-es-drop]');
    const dest = drop?.dataset.esDrop,
      id = drop?.dataset.id;
    if (!sidebar.current?.closest('.ide-body')?.contains(el)) return;
    if (dest === 'agent') {
      ask(item);
      return;
    }
    if (dest === 'canvas' && drop) {
      const r = drop.getBoundingClientRect(),
        s = Number(drop.dataset.scale);
      const point = {
        x: (x - r.left - Number(drop.dataset.x)) / s - NODE_CARD_WIDTH / 2,
        y: (y - r.top - Number(drop.dataset.y)) / s - NODE_CARD_HEIGHT / 2,
      };
      if ('id' in item)
        change((p) => ({
          ...p,
          nodes: p.nodes.map((n) =>
            n.id === item.id ? { ...n, ...point } : n,
          ),
        }));
      else add(item, point);
      return;
    }
    if (dest === 'node' && id && !('id' in item)) {
      change((p) => ({
        ...p,
        nodes: p.nodes.map((n) => {
          if (n.id !== id) return n;
          if ('template' in item)
            return {
              ...n,
              templates: [
                ...new Set([...(n.templates ?? []), item.template.id]),
              ],
            };
          const detail = item.topic.title + ' · ' + item.topic.use;
          return { ...n, note: [n.note, detail].filter(Boolean).join('\n') };
        }),
      }));
      inspect(id);
      return;
    }
    if (['before', 'inside', 'list', 'plan'].includes(dest ?? '')) {
      if ('id' in item)
        change((p) => ({
          ...p,
          nodes: moveNode(p.nodes, item.id, id, dest === 'inside'),
        }));
      else add(item, undefined, dest === 'inside' ? id : undefined);
      return;
    }
    if ('template' in item && el.closest('.cm-editor'))
      setup(item.template, el, x, y);
    else notify('可拖至「方案」、工程画布、源码编辑器或「Agent」。');
  });

  const imports = config ? missingImports(config.t, config.snapshot ?? '') : [];
  const codeBody = config
    ? config.classOpts
      ? buildClassCode(config.t.language, config.classOpts)
      : renderTemplate(config.t, config.fields)
    : '';
  const preview = config
    ? [...(config.imports ? imports : []), codeBody].filter(Boolean).join('\n')
    : '';

  const invalidConfig = config
    ? config.classOpts
      ? !config.classOpts.className.trim() ||
        /[{}\n\r]/.test(
          config.classOpts.className +
            config.classOpts.parentClass +
            config.classOpts.attributes +
            config.classOpts.methods,
        )
      : Object.values(config.fields).some(
          (s) => !s.trim() || /[{}\n\r]/.test(s),
        )
    : false;

  async function insert(c: Config) {
    try {
      if (!c.path) {
        setCreating(true);
        await acceptChange(host, {
          path: newPath,
          create: true,
          status: 'pending',
          depends: [],
          edits: [{ from: 0, to: 0, before: '', insert: preview + '\n' }],
        });
        notify('已新建文件 · ' + newPath);
      } else {
        const view = liveEditor(host, c.path);
        if (
          !view ||
          view.state.readOnly ||
          view.state.selection.main.from !== c.from ||
          view.state.selection.main.to !== c.to ||
          view.state.doc.toString() !== c.snapshot ||
          host.files[c.path]?.truncated
        )
          throw Error('目标编辑器已变化，请重新定位插入位置。');
        if (c.classOpts) {
          const generated = buildClassCode(c.t.language, c.classOpts);
          insertRawCode(
            view,
            c.from,
            c.to,
            generated,
            c.imports ? imports : [],
            c.t.title,
          );
          host.views.get(view)?.flush();
          if (canvas === 'full') show('background');
          notify('已生成类源码 · Ctrl+Z 一键撤销');
        } else {
          insertSnippet(view, c.from, c.to, c.t, c.fields, c.imports);
          host.views.get(view)?.flush();
          if (canvas === 'full') show('background');
          notify('已插入模板 · Tab 切换占位符，Ctrl+Z 撤销');
        }
      }
      configure(undefined);
    } catch (e) {
      notify(message(e));
    } finally {
      setCreating(false);
    }
  }

  function switchPlan(id: string, addPlan?: typeof plan, remove?: string) {
    choose(id, addPlan, remove);
    chooseTab('方案');
    setContext([]);
    setAgentUsed(false);
    setConfirmDelete(false);
  }

  function loadExample(id: ExampleStarter['id']) {
    const starter = exampleStarters.find((item) => item.id === id);
    if (!starter) return;
    const example = starter.create();
    switchPlan(example.id, example);
    notify('已载入参考案例：' + starter.title);
  }

  function resize(w: number) {
    setWidth(Math.min(640, Math.max(296, w)));
  }

  function move(e: PE) {
    if (resizer.current)
      resize(resizer.current.width + resizer.current.x - e.clientX);
  }

  function go(n: EngineeringNode) {
    if (n.path) openBinding(host, n);
    else inspect(n.id);
  }

  return (
    <>
      {visible && (
        <div
          className="ide-logic-resizer"
          role="separator"
          aria-label="调整工程思维工坊宽度"
          aria-orientation="vertical"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            resizer.current = { x: e.clientX, width };
          }}
          onPointerMove={move}
          onPointerUp={() => {
            resizer.current = null;
            localStorage.setItem('seamind.studio.width', String(width));
          }}
          onPointerCancel={() => (resizer.current = null)}
        />
      )}
      <aside
        ref={sidebar}
        className="es es-panel"
        aria-label="工程思维工坊"
        style={{ width, display: visible ? undefined : 'none' }}
      >
        <header className="es-line es-panel-header">
          <IconStudioLogo size={14} className="es-brand-icon" />
          {plan && state ? (
            <div className="es-header-plan-wrap es-grow">
              <select
                className="es-header-plan-select"
                value={plan.id}
                aria-label="选择工程方案"
                title={plan.name || '未命名方案'}
                onChange={(e) => switchPlan(e.target.value)}
              >
                {state.plans.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name || '未命名方案'}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <strong className="es-grow">工程思维工坊</strong>
          )}
          {plan && state && (
            <button
              type="button"
              className="es-icon-btn"
              title="新建工程方案"
              onClick={() => {
                const p = blankPlan('方案 ' + (state.plans.length + 1));
                switchPlan(p.id, p);
                setMenu(true);
              }}
            >
              <IconPlus size={13} />
            </button>
          )}
          <button
            type="button"
            className="es-icon-btn"
            title="撤销方案操作 (Ctrl+Z)"
            disabled={!canUndo}
            onClick={() => undo()}
          >
            <IconUndo size={13} />
          </button>
          <button
            type="button"
            className="es-icon-btn"
            title="重做方案操作"
            disabled={!canRedo}
            onClick={() => undo(true)}
          >
            <IconRedo size={13} />
          </button>
          <button
            type="button"
            className={'es-icon-btn' + (menu ? ' is-on' : '')}
            title="方案管理与导入导出"
            aria-expanded={menu}
            onClick={() => {
              setMenu(!menu);
              setConfirmDelete(false);
            }}
          >
            <IconMore size={13} />
          </button>
          <button
            type="button"
            className="es-icon-btn"
            aria-label="收起工程思维工坊"
            onClick={onClose}
          >
            <IconClose size={13} />
          </button>
        </header>

        {error && <p className="es-error">{error}</p>}

        {plan && state ? (
          <div className="es-content" key={plan.id}>
            <nav className="es-line es-tabs" aria-label="工坊功能栏目">
              {tabs.map((t) => (
                <button
                  key={t}
                  type="button"
                  data-es-drop={
                    t === 'Agent' ? 'agent' : t === '方案' ? 'plan' : undefined
                  }
                  aria-pressed={tab === t}
                  className={tab === t ? 'is-on' : ''}
                  onClick={() => chooseTab(t)}
                >
                  {t === '方案' ? (
                    <IconPlan size={13} />
                  ) : t === '组件库' ? (
                    <IconBlocks size={13} />
                  ) : (
                    <IconSpark size={13} />
                  )}
                  <span>{t}</span>
                </button>
              ))}
            </nav>

            {note && (
              <button
                type="button"
                className="es-message"
                role="status"
                onClick={() => notify('')}
              >
                {note}
              </button>
            )}

            <div
              ref={scroll}
              className="es-scroll"
              hidden={!menu && tab === 'Agent'}
            >
              {menu ? (
                <section className="es-stack es-manage">
                  <div className="es-line es-inspector-head">
                    <strong className="es-grow">方案管理</strong>
                    <button
                      type="button"
                      className="es-chip-btn"
                      onClick={() => setMenu(false)}
                    >
                      返回
                    </button>
                  </div>
                  <div className="es-field">
                    <label className="es-field-label" htmlFor="es-plan-name">
                      方案名称
                    </label>
                    <input
                      id="es-plan-name"
                      aria-label="方案名称"
                      value={plan.name}
                      onChange={(e) =>
                        change((p) => ({ ...p, name: e.target.value }), 'name')
                      }
                    />
                  </div>
                  <div className="es-pairs">
                    <button
                      type="button"
                      onClick={() =>
                        download(plan.name + '.md', planMarkdown(plan))
                      }
                    >
                      <IconDownload size={13} />
                      导出 Markdown
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        download(
                          plan.name + '.json',
                          JSON.stringify(plan, null, 2),
                        )
                      }
                    >
                      <IconDownload size={13} />
                      导出 JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => upload.current?.click()}
                    >
                      <IconUpload size={13} />
                      导入 JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => loadExample('ecommerce-full')}
                    >
                      <IconStore size={13} />
                      电商全链路案例
                    </button>
                  </div>
                  <button type="button" onClick={() => loadExample('stock-ml')}>
                    <IconChart size={13} />
                    股票 CSV 预测案例
                  </button>
                  <button
                    type="button"
                    className="es-danger-btn"
                    onClick={() => {
                      if (confirmDelete) switchPlan('', undefined, plan.id);
                      else setConfirmDelete(true);
                    }}
                  >
                    <IconTrash size={13} />
                    {confirmDelete
                      ? '再次点击确认删除当前方案'
                      : '删除当前方案'}
                  </button>
                  <input
                    ref={upload}
                    hidden
                    type="file"
                    accept=".json"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f)
                        try {
                          if (f.size > 4000000) throw Error('文件超过 4 MB');
                          const p = parsePlan(await f.text());
                          switchPlan(p.id, p);
                        } catch (err) {
                          notify(message(err));
                        }
                    }}
                  />
                  <small className="es-footnote">
                    草稿按项目根目录隔离并自动保存于本地 IndexedDB。当前工作区：
                    {host.root || '临时工作区'}
                  </small>
                </section>
              ) : config ? (
                <section
                  className="es-stack es-config-drawer"
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      e.ctrlKey &&
                      !creating &&
                      !invalidConfig &&
                      (config.path || host.root)
                    ) {
                      void insert(config);
                    }
                  }}
                >
                  <div className="es-line es-inspector-head">
                    <strong className="es-grow">{config.t.title}</strong>
                    <span className="es-tag is-accent">
                      {names[config.t.language]}
                    </span>
                    <button
                      type="button"
                      className="es-icon-btn"
                      aria-label="关闭模板配置"
                      onClick={() => configure(undefined)}
                    >
                      <IconClose size={14} />
                    </button>
                  </div>
                  <small>{config.t.hint}</small>

                  {config.classOpts ? (
                    <div className="es-stack es-builder-form">
                      <label className="es-field">
                        <span className="es-field-label">类名</span>
                        <input
                          value={config.classOpts.className}
                          onChange={(e) =>
                            configure({
                              ...config,
                              classOpts: {
                                ...config.classOpts!,
                                className: e.target.value,
                              },
                            })
                          }
                        />
                      </label>
                      {config.t.language !== 'rust' &&
                        config.t.language !== 'c' && (
                          <label className="es-field">
                            <span className="es-field-label">
                              父类（留空为无）
                            </span>
                            <input
                              placeholder="无"
                              value={config.classOpts.parentClass}
                              onChange={(e) =>
                                configure({
                                  ...config,
                                  classOpts: {
                                    ...config.classOpts!,
                                    parentClass: e.target.value,
                                  },
                                })
                              }
                            />
                          </label>
                        )}
                      <label className="es-field">
                        <span className="es-field-label">属性（逗号分隔）</span>
                        <input
                          placeholder="model, dataset"
                          value={config.classOpts.attributes}
                          onChange={(e) =>
                            configure({
                              ...config,
                              classOpts: {
                                ...config.classOpts!,
                                attributes: e.target.value,
                              },
                            })
                          }
                        />
                      </label>
                      <label className="es-field">
                        <span className="es-field-label">方法（逗号分隔）</span>
                        <input
                          placeholder="train, evaluate, predict"
                          value={config.classOpts.methods}
                          onChange={(e) =>
                            configure({
                              ...config,
                              classOpts: {
                                ...config.classOpts!,
                                methods: e.target.value,
                              },
                            })
                          }
                        />
                      </label>
                      <div className="es-builder-checks">
                        {(config.t.language === 'python' ||
                          config.t.language === 'typescript') && (
                          <label className="es-line">
                            <input
                              type="checkbox"
                              checked={config.classOpts.typed}
                              onChange={(e) =>
                                configure({
                                  ...config,
                                  classOpts: {
                                    ...config.classOpts!,
                                    typed: e.target.checked,
                                  },
                                })
                              }
                            />
                            类型注解
                          </label>
                        )}
                        <label className="es-line">
                          <input
                            type="checkbox"
                            checked={config.classOpts.includeInit}
                            onChange={(e) =>
                              configure({
                                ...config,
                                classOpts: {
                                  ...config.classOpts!,
                                  includeInit: e.target.checked,
                                },
                              })
                            }
                          />
                          构造函数
                        </label>
                        {(config.t.language === 'python' ||
                          config.t.language === 'typescript' ||
                          config.t.language === 'javascript' ||
                          config.t.language === 'r') && (
                          <label className="es-line">
                            <input
                              type="checkbox"
                              checked={config.classOpts.includeTest}
                              onChange={(e) =>
                                configure({
                                  ...config,
                                  classOpts: {
                                    ...config.classOpts!,
                                    includeTest: e.target.checked,
                                  },
                                })
                              }
                            />
                            自动生成测试
                          </label>
                        )}
                      </div>
                    </div>
                  ) : (
                    Object.entries(config.fields).map(([field, val]) => (
                      <label key={field} className="es-line es-param-row">
                        <span className="es-param-key">{field}</span>
                        <input
                          value={val}
                          onChange={(e) =>
                            configure({
                              ...config,
                              fields: {
                                ...config.fields,
                                [field]: e.target.value,
                              },
                            })
                          }
                        />
                      </label>
                    ))
                  )}

                  {!!imports.length && (
                    <label className="es-line">
                      <input
                        type="checkbox"
                        checked={config.imports}
                        onChange={(e) =>
                          configure({ ...config, imports: e.target.checked })
                        }
                      />
                      自动补充缺少的导入（{imports.length} 行）
                    </label>
                  )}

                  <pre>{preview}</pre>

                  {config.path ? (
                    <small>
                      {config.from === config.to ? '插入位置' : '替换选区'} ·{' '}
                      <code>{config.path}</code> · 第{' '}
                      {
                        config.snapshot?.slice(0, config.from).split('\n')
                          .length
                      }{' '}
                      行
                    </small>
                  ) : (
                    <div className="es-field">
                      <small>
                        当前未聚焦 {names[config.t.language]}{' '}
                        文件，可直接新建源文件或聚焦编辑器后重新定位：
                      </small>
                      <input
                        aria-label="新文件路径"
                        value={newPath}
                        onChange={(e) => setNewPath(e.target.value)}
                      />
                    </div>
                  )}

                  <div className="es-line">
                    <button
                      type="button"
                      className="es-primary es-grow"
                      disabled={
                        creating ||
                        invalidConfig ||
                        (!config.path && !host.root)
                      }
                      onClick={() => void insert(config)}
                    >
                      {config.path ? '插入源码' : '创建文件'}
                    </button>
                    <button
                      type="button"
                      className="es-chip-btn"
                      onClick={() =>
                        void navigator.clipboard
                          .writeText(preview)
                          .then(() => notify('已复制源码'))
                          .catch(() => notify('复制失败'))
                      }
                    >
                      <IconCopy size={13} />
                      复制
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const savedFields = config.fields;
                      const savedClassOpts = config.classOpts;
                      setup(config.t);
                      configure(
                        (prev) =>
                          prev && {
                            ...prev,
                            fields: savedFields,
                            classOpts: savedClassOpts,
                          },
                      );
                    }}
                  >
                    重新定位到当前光标
                  </button>
                </section>
              ) : node ? (
                <NodeEditor
                  node={node}
                  start={start}
                  configure={setup}
                  plan={plan}
                  change={change}
                  host={host}
                  ask={() => ask({ id: node.id })}
                  close={() => setSelected('')}
                />
              ) : null}

              <div hidden={!!node || !!config || menu || tab !== '方案'}>
                <PlanPanel
                  plan={plan}
                  change={change}
                  start={start}
                  select={inspect}
                  selected={selected}
                  ask={() => ask()}
                  openCanvas={() => show('full')}
                  onLoadExample={loadExample}
                />
              </div>

              <div hidden={!!node || !!config || menu || tab !== '组件库'}>
                <LibraryPanel
                  current={active?.language ?? ''}
                  start={start}
                  add={add}
                  ask={ask}
                  configure={setup}
                  favorites={state.favorites}
                  favorite={favorite}
                />
              </div>
            </div>

            {agentUsed && (
              <div className="es-scroll" hidden={menu || tab !== 'Agent'}>
                <Suspense
                  fallback={<p className="es-loading">正在载入工程助手…</p>}
                >
                  <Agent
                    host={host}
                    addStep={(title, noteText) => {
                      const step = newNode(
                        title.slice(0, 62),
                        plan.nodes.length,
                        'Agent',
                        noteText,
                      );
                      change((p) => ({ ...p, nodes: [...p.nodes, step] }));
                      inspect(step.id);
                    }}
                    plan={plan}
                    context={context}
                    clear={() => setContext([])}
                    selected={selected}
                    draftPrompt={draftPrompt}
                    onConsumeDraftPrompt={() => setDraftPrompt('')}
                    onSelectNode={inspect}
                    onOpenCanvas={() => show('full')}
                    canUndo={canUndo}
                    onUndo={() => undo(false)}
                    incomingProposals={incomingProposals}
                    onConsumeIncomingProposals={() =>
                      setIncomingProposals(null)
                    }
                  />
                </Suspense>
              </div>
            )}

            <footer className="es-line es-panel-footer es-panel-dock-foot">
              {!menu && !config && tab !== 'Agent' ? (
                <form
                  className="es-line es-foot-ask es-grow"
                  data-es-drop="agent"
                  onSubmit={(e) => {
                    e.preventDefault();
                    submitQuickAsk();
                  }}
                >
                  <IconSpark size={12} className="es-quick-ask-icon" />
                  <input
                    value={quickAsk}
                    onChange={(e) => setQuickAsk(e.target.value)}
                    placeholder="向 Agent 提问或拖入模块…"
                    aria-label="向 Agent 提问"
                  />
                  {quickAsk.trim() && (
                    <button
                      type="submit"
                      className="es-icon-btn"
                      aria-label="发送至 Agent"
                      title="发送至 Agent"
                    >
                      <IconSend size={12} />
                    </button>
                  )}
                </form>
              ) : (
                <button
                  type="button"
                  className="es-grow es-stat-btn"
                  data-es-drop="plan"
                  onClick={() => chooseTab('方案')}
                >
                  {plan.nodes.length} 模块 · {plan.edges.length} 关系
                </button>
              )}
              <button
                type="button"
                className={'es-canvas-btn' + (expanded ? ' is-on' : '')}
                title={expanded ? '返回源码视图' : '展开工程画布'}
                onClick={() => show(expanded ? 'background' : 'full')}
              >
                <IconCanvas size={12} />
                {expanded ? '返回源码' : '画布'}
                <IconArrowUpRight size={11} />
              </button>
            </footer>

            {target &&
              expanded &&
              visible &&
              createPortal(
                <Suspense
                  fallback={<p className="es-loading">正在展开工程画布…</p>}
                >
                  <Canvas
                    key={plan.id}
                    plan={plan}
                    change={change}
                    selected={node?.id ?? ''}
                    select={selectFromCanvas}
                    open={go}
                    split={canvas === 'split'}
                    toggle={() => show(canvas === 'full' ? 'split' : 'full')}
                    close={() => show('closed')}
                    notify={notify}
                    defaultLanguage={
                      active?.language && isCodeLanguage(active.language)
                        ? active.language
                        : undefined
                    }
                    fitNonce={fitNonce}
                    layoutRequest={layoutRequest}
                    canUndo={canUndo}
                    canRedo={canRedo}
                    onUndo={undo}
                  />
                </Suspense>,
                target,
              )}
          </div>
        ) : (
          <p className="es-loading">正在读取工程方案…</p>
        )}
      </aside>
    </>
  );
}

export default memo(
  EngineeringStudio,
  (prev, next) =>
    !prev.visible && !next.visible && prev.host.root === next.host.root,
);
