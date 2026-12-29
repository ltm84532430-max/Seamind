import { useMemo, useState } from 'react';
import {
  analyzePlanArchitecture,
  flatten,
  isCodeLanguage,
  languages,
  moveNode,
  newNode,
  nextRecommendedNode,
  stages,
  withoutNode,
  type EngineeringPlan,
  type EngineeringNode,
  type RequirementProfile,
} from './model';
import {
  exampleStarters,
  scaffold,
  suggest,
  topics,
  type ExampleStarter,
} from './knowledge';
import type { ChangePlan } from './drafts';
import { Handle, type StartDrag } from './drag';
import { openBinding, type StudioHost } from './bridge';
import {
  names,
  shortNames,
  templatesFor,
  type CodeTemplate,
} from './templates';
import {
  IconAlert,
  IconArrowUpRight,
  IconBookStack,
  IconChart,
  IconCheck,
  IconChevron,
  IconClose,
  IconFileCode,
  IconLayers,
  IconNest,
  IconPlus,
  IconSearch,
  IconSpark,
  IconStore,
  IconTrash,
} from './icons';
import {
  getStudioIconMeta,
  PICKER_ICON_GROUPS,
  resolveStudioNodeIcon,
  resolveStudioNodeLanguageIcon,
  StudioNodeIcon,
} from './node-icons';

type PlanSubTab = 'overview' | 'decisions' | 'modules';

const profileRows: ReadonlyArray<{
  key: keyof RequirementProfile;
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
}> = [
  {
    key: 'scale',
    label: '数据规模',
    options: [
      { value: 'small', label: '小型' },
      { value: 'medium', label: '百万级' },
      { value: 'large', label: '千万+' },
    ],
  },
  {
    key: 'users',
    label: '协作模式',
    options: [
      { value: 'single', label: '单机' },
      { value: 'team', label: '小团队' },
      { value: 'public', label: '公网并发' },
    ],
  },
  {
    key: 'realtime',
    label: '更新频率',
    options: [
      { value: 'batch', label: '离线批处理' },
      { value: 'near-realtime', label: '准实时' },
      { value: 'streaming', label: '实时流' },
    ],
  },
  {
    key: 'surface',
    label: '交付形态',
    options: [
      { value: 'cli', label: 'CLI' },
      { value: 'desktop', label: '桌面' },
      { value: 'web', label: 'Web' },
    ],
  },
];

function nextStage(stage: EngineeringNode['stage']): EngineeringNode['stage'] {
  if (stage === '待实现') return '进行中';
  if (stage === '进行中') return '已完成';
  return '待实现';
}

export function NodeEditor({
  node,
  start,
  configure,
  plan,
  host,
  change,
  ask,
  close,
}: {
  node: EngineeringNode;
  start: StartDrag;
  configure: (t: CodeTemplate) => void;
  plan: EngineeringPlan;
  host: StudioHost;
  change: ChangePlan;
  ask: () => void;
  close: () => void;
}) {
  const { id } = node;
  const patch = (values: Partial<EngineeringNode>, field?: string) =>
    change(
      (p) => ({
        ...p,
        nodes: p.nodes.map((n) => (n.id === id ? { ...n, ...values } : n)),
      }),
      field ? id + field : undefined,
    );
  const file = host.files[node.path ?? ''];
  const edges = plan.edges.filter((e) => e.from === id || e.to === id);
  const resolvedIcon = resolveStudioNodeIcon(node);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  return (
    <section className="es-stack es-inspector">
      <div className="es-line es-inspector-head">
        <StudioNodeIcon iconId={resolvedIcon.id} path={node.path} size={15} />
        <strong className="es-grow">模块详情</strong>
        <button className="es-chip-btn" onClick={ask}>
          <IconSpark size={12} />问 Agent
        </button>
        <button className="es-icon-btn" onClick={close} aria-label="收起详情">
          <IconClose size={14} />
        </button>
      </div>
      <div className="es-field">
        <span className="es-field-label">节点图标</span>
        <button
          type="button"
          className={
            'es-icon-picker-trigger' + (iconPickerOpen ? ' is-open' : '')
          }
          aria-expanded={iconPickerOpen}
          onClick={() => setIconPickerOpen((v) => !v)}
        >
          <StudioNodeIcon iconId={resolvedIcon.id} path={node.path} size={15} />
          <span className="es-grow">
            {node.icon
              ? resolvedIcon.label
              : `自动识别 · ${resolvedIcon.label}`}
          </span>
          <IconChevron
            size={12}
            className={'es-caret' + (iconPickerOpen ? ' is-open' : '')}
          />
        </button>
        {iconPickerOpen && (
          <div className="es-icon-picker-drawer">
            <div className="es-line">
              <small className="es-grow">
                支持脚本逻辑、数据库、语言与架构
              </small>
              {node.icon && (
                <button
                  type="button"
                  className="es-link-btn"
                  onClick={() => {
                    patch({ icon: undefined });
                    setIconPickerOpen(false);
                  }}
                >
                  恢复自动
                </button>
              )}
            </div>
            {PICKER_ICON_GROUPS.map((grp) => (
              <div key={grp.label} className="es-icon-picker-group">
                <span className="es-add-section-title">{grp.label}</span>
                <div className="es-icon-picker-grid">
                  {grp.ids.map((iconId) => {
                    const meta = getStudioIconMeta(iconId);
                    const isPicked = (node.icon ?? resolvedIcon.id) === iconId;
                    return (
                      <button
                        key={iconId}
                        type="button"
                        className={
                          'es-icon-swatch-btn' + (isPicked ? ' is-on' : '')
                        }
                        title={meta.label}
                        onClick={() => {
                          patch({ icon: iconId });
                          setIconPickerOpen(false);
                        }}
                      >
                        <StudioNodeIcon iconId={iconId} size={14} />
                        <span>{meta.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="es-field">
        <label className="es-field-label" htmlFor="es-node-title">
          模块名称
        </label>
        <input
          id="es-node-title"
          aria-label="模块名称"
          value={node.title}
          onChange={(e) => patch({ title: e.target.value }, 'title')}
        />
      </div>
      <div className="es-field">
        <label className="es-field-label" htmlFor="es-node-group">
          所属语言 / 分层
        </label>
        <input
          id="es-node-group"
          aria-label="分组"
          placeholder="如：Python、R、Rust、数据层、存储层"
          value={node.group}
          onChange={(e) => patch({ group: e.target.value }, 'group')}
        />
        <div className="es-pill-group" role="group" aria-label="快速标注语言">
          {languages.map((lang) => {
            const label = names[lang];
            const active =
              node.group.trim().toLowerCase() === label.toLowerCase();
            return (
              <button
                key={lang}
                type="button"
                className={'es-pill' + (active ? ' is-on' : '')}
                title={`标注为 ${label}`}
                onClick={() => patch({ group: label })}
              >
                <StudioNodeIcon iconId={lang} size={11} />
                {shortNames[lang]}
              </button>
            );
          })}
        </div>
      </div>
      <div className="es-field">
        <span className="es-field-label">实现状态</span>
        <div className="es-segmented" role="group" aria-label="实现状态">
          {stages.map((s) => (
            <button
              key={s}
              type="button"
              className={node.stage === s ? 'is-on' : ''}
              data-stage={s}
              onClick={() => patch({ stage: s })}
            >
              <span className="es-stage-dot" data-stage={s} />
              {s}
            </button>
          ))}
        </div>
      </div>
      <div className="es-field">
        <label className="es-field-label" htmlFor="es-node-note">
          职责与实现思路
        </label>
        <textarea
          id="es-node-note"
          aria-label="实现思路"
          rows={3}
          value={node.note}
          onChange={(e) => patch({ note: e.target.value }, 'note')}
          placeholder="职责边界、输入输出契约、核心算法或异常处理…"
        />
      </div>
      <div className="es-field">
        <label className="es-field-label" htmlFor="es-node-file">
          源码绑定
        </label>
        <select
          id="es-node-file"
          aria-label="绑定已打开的源码"
          value={node.path ?? ''}
          onChange={(e) =>
            patch({
              path: e.target.value || undefined,
              symbol: undefined,
              line: undefined,
            })
          }
        >
          <option value="">绑定已打开的源码…</option>
          {node.path && !file && <option value={node.path}>{node.path}</option>}
          {Object.values(host.files)
            .filter((f) => !f.isBinary)
            .map((f) => (
              <option key={f.relativePath}>{f.relativePath}</option>
            ))}
        </select>
        {node.path && (
          <div className="es-line">
            {file && (
              <select
                aria-label="绑定符号"
                value={node.line ?? 0}
                onChange={(e) => {
                  const s = file.symbols.find(
                    (s) => s.line === +e.target.value,
                  );
                  patch({ line: s?.line, symbol: s?.name });
                }}
              >
                <option value="0">整个文件</option>
                {file.symbols.map((s, i) => (
                  <option key={i} value={s.line}>
                    {s.name} · L{s.line}
                  </option>
                ))}
              </select>
            )}
            <button
              className="es-chip-btn"
              onClick={() => openBinding(host, node)}
            >
              打开源码
              <IconArrowUpRight size={13} />
            </button>
          </div>
        )}
      </div>
      {!!node.templates?.length && (
        <div className="es-field">
          <span className="es-field-label">关联代码模板</span>
          {node.templates.map((key) => {
            const language = key.split('/')[0];
            const template = isCodeLanguage(language)
              ? templatesFor(language).find((t) => t.id === key)
              : undefined;
            return (
              <div className="es-line es-row" key={key}>
                {template && (
                  <Handle
                    item={{ template }}
                    title={template.title}
                    start={start}
                  />
                )}
                <button
                  className="es-grow"
                  disabled={!template}
                  title="配置参数并插入源码"
                  onClick={() => template && configure(template)}
                >
                  {template
                    ? names[template.language] + ' · ' + template.title
                    : key + '（模板缺失）'}
                </button>
                <button
                  className="es-icon-btn"
                  title="移除模板"
                  onClick={() =>
                    patch({
                      templates: node.templates?.filter((t) => t !== key),
                    })
                  }
                >
                  <IconClose size={13} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {!!edges.length && (
        <div className="es-field">
          <span className="es-field-label">依赖与调用关系</span>
          {edges.map((e) => (
            <div className="es-line es-edge-item" key={e.from + e.to + e.kind}>
              <span className="es-edge-dir">{e.from === id ? '→' : '←'}</span>
              <span className="es-tag">{e.kind}</span>
              <small className="es-grow">
                {
                  plan.nodes.find(
                    (n) => n.id === (e.from === id ? e.to : e.from),
                  )?.title
                }
              </small>
              <button
                className="es-icon-btn"
                title="删除连线"
                onClick={() =>
                  change((p) => ({
                    ...p,
                    edges: p.edges.filter((item) => item !== e),
                  }))
                }
              >
                <IconClose size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="es-line es-inspector-foot">
        {node.parent && (
          <button
            onClick={() =>
              change((p) => ({
                ...p,
                nodes: moveNode(p.nodes, id, undefined, false),
              }))
            }
          >
            移到顶层
          </button>
        )}
        <span className="es-grow" />
        <button
          className="es-danger-btn"
          onClick={() => {
            change((p) => withoutNode(p, id));
            close();
          }}
        >
          <IconTrash size={13} />
          移除模块
        </button>
      </div>
    </section>
  );
}

export function PlanPanel({
  plan,
  change,
  select,
  selected,
  start,
  ask,
  openCanvas,
  onLoadExample,
}: {
  plan: EngineeringPlan;
  change: ChangePlan;
  select: (id: string) => void;
  selected: string;
  start: StartDrag;
  ask: () => void;
  openCanvas: () => void;
  onLoadExample: (id: ExampleStarter['id']) => void;
}) {
  const [subTab, setSubTab] = useState<PlanSubTab>('overview');
  const [editingOverview, setEditingOverview] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [showCases, setShowCases] = useState(false);
  const [showIssues, setShowIssues] = useState(false);

  // Decisions tab state (custom decision creation)
  const [addingDecision, setAddingDecision] = useState(false);
  const [newDecKey, setNewDecKey] = useState('');
  const [newDecChoice, setNewDecChoice] = useState('');
  const [newDecReason, setNewDecReason] = useState('');

  // Modules tab state
  const [title, setTitle] = useState('');
  const [moduleQuery, setModuleQuery] = useState('');
  const [moduleView, setModuleView] = useState<'grouped' | 'tree'>('grouped');

  const skip = plan.skipped ?? [];
  const options = useMemo(() => suggest(plan), [plan]);
  const optionsByKey = useMemo(
    () => new Map(options.map((o) => [o.key, o])),
    [options],
  );
  const issues = useMemo(() => analyzePlanArchitecture(plan), [plan]);
  const nextHint = useMemo(() => nextRecommendedNode(plan), [plan]);

  const confirmedEntries = useMemo(
    () => Object.entries(plan.decisions),
    [plan.decisions],
  );
  const unconfirmedOptions = useMemo(
    () => options.filter((o) => !plan.decisions[o.key]),
    [options, plan.decisions],
  );

  const done = plan.nodes.filter((n) => n.stage === '已完成').length;
  const decidedCount = confirmedEntries.length;
  const hasGoal = plan.goal.trim().length > 0;
  const hasConstraints = plan.constraints.trim().length > 0;
  const hasDecisions =
    decidedCount >= Math.max(1, options.length - skip.length) ||
    decidedCount >= 3;
  const hasArch = plan.nodes.length > 0 && plan.edges.length > 0;
  const allImplDone = plan.nodes.length > 0 && done === plan.nodes.length;
  const hasVerifiedDelivery = plan.nodes.some(
    (n) =>
      n.stage === '已完成' &&
      /测试|评估|交付|验证|test/i.test(n.title + n.group),
  );

  const workflowStages: ReadonlyArray<{
    label: string;
    state: 'done' | 'active' | 'pending';
    onClick: () => void;
  }> = [
    {
      label: '需求',
      state: hasGoal ? 'done' : 'active',
      onClick: () => setSubTab('overview'),
    },
    {
      label: '选型',
      state: hasDecisions ? 'done' : hasGoal ? 'active' : 'pending',
      onClick: () => setSubTab('decisions'),
    },
    {
      label: '架构',
      state: hasArch
        ? 'done'
        : hasDecisions || plan.nodes.length > 0
          ? 'active'
          : 'pending',
      onClick: openCanvas,
    },
    {
      label: '实现',
      state: allImplDone
        ? 'done'
        : plan.nodes.length > 0
          ? 'active'
          : 'pending',
      onClick: () => setSubTab('modules'),
    },
    {
      label: '交付',
      state: hasVerifiedDelivery ? 'done' : allImplDone ? 'active' : 'pending',
      onClick: () => setSubTab('modules'),
    },
  ];

  const activeProfileTags = useMemo(() => {
    const tags: Array<{ key: string; label: string }> = [];
    for (const row of profileRows) {
      const val = plan.profile?.[row.key];
      if (!val) continue;
      const matched = row.options.find((o) => o.value === val);
      if (matched) tags.push({ key: row.label, label: matched.label });
    }
    return tags;
  }, [plan.profile]);

  const filteredModules = useMemo(() => {
    const q = moduleQuery.trim().toLowerCase();
    if (!q) return plan.nodes;
    return plan.nodes.filter((n) =>
      `${n.title} ${n.group} ${n.note} ${n.path ?? ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [plan.nodes, moduleQuery]);

  const groupedModules = useMemo(() => {
    const map = new Map<string, EngineeringNode[]>();
    for (const n of filteredModules) {
      const grp = n.group.trim() || '未分层';
      const list = map.get(grp) ?? [];
      list.push(n);
      map.set(grp, list);
    }
    return [...map.entries()];
  }, [filteredModules]);

  function toggleProfile(key: keyof RequirementProfile, value: string) {
    change((p) => {
      const current = p.profile ?? {};
      const nextValue = current[key] === value ? undefined : value;
      const nextProfile: RequirementProfile = { ...current };
      if (nextValue === undefined) {
        delete nextProfile[key];
      } else {
        (nextProfile as Record<string, string>)[key] = nextValue;
      }
      return {
        ...p,
        profile: Object.keys(nextProfile).length ? nextProfile : undefined,
      };
    });
  }

  function renderModuleRow(node: EngineeringNode, depth = 0, showNest = false) {
    const iconMeta = resolveStudioNodeIcon(node);
    const langMeta = resolveStudioNodeLanguageIcon(node);
    const showLang =
      langMeta !== null &&
      langMeta.id !== iconMeta.id &&
      !(langMeta.id === 'sql' && iconMeta.category === 'database');

    return (
      <div
        className={
          'es-line es-row es-step-row' +
          (selected === node.id ? ' is-on' : '') +
          (node.stage === '已完成' ? ' is-done' : '')
        }
        style={depth ? { paddingLeft: Math.min(52, depth * 14) } : undefined}
        key={node.id}
        data-es-drop="before"
        data-id={node.id}
      >
        <Handle item={{ id: node.id }} title={node.title} start={start} />
        <button
          type="button"
          className="es-stage-btn"
          data-stage={node.stage}
          aria-label={`切换 ${node.title} 状态（当前：${node.stage}）`}
          title={`当前：${node.stage}，点击切换状态`}
          onClick={() =>
            change((p) => ({
              ...p,
              nodes: p.nodes.map((n) =>
                n.id === node.id ? { ...n, stage: nextStage(n.stage) } : n,
              ),
            }))
          }
        >
          {node.stage === '已完成' ? (
            <IconCheck size={9} />
          ) : (
            <span className="es-stage-dot" data-stage={node.stage} />
          )}
        </button>
        <button
          type="button"
          className="es-grow es-step-title"
          title={[node.title, node.group, node.note, node.path]
            .filter(Boolean)
            .join('\n')}
          onClick={() => select(node.id)}
        >
          <StudioNodeIcon iconId={iconMeta.id} path={node.path} size={13} />
          {showLang && (
            <span className="es-step-lang" title={langMeta.label}>
              <StudioNodeIcon iconId={langMeta.id} size={10.5} />
            </span>
          )}
          <span>{node.title || '未命名'}</span>
          {node.path && (
            <span className="es-mono-badge es-inline-badge">
              <IconFileCode size={9.5} />
              源码
            </span>
          )}
        </button>
        {showNest ? (
          <>
            <span className="es-row-meta">{node.group}</span>
            <button
              type="button"
              className="es-icon-btn es-row-action"
              title="拖到这里嵌套步骤，点击添加子步骤"
              data-es-drop="inside"
              data-id={node.id}
              onClick={() => {
                const child = {
                  ...newNode('新子步骤', plan.nodes.length, node.group),
                  parent: node.id,
                };
                change((p) => ({ ...p, nodes: [...p.nodes, child] }));
                select(child.id);
              }}
            >
              <IconNest size={12} />
            </button>
          </>
        ) : (
          node.note && <span className="es-row-meta">{node.note}</span>
        )}
      </div>
    );
  }

  const isBlankPlan = !hasGoal && !hasConstraints && !plan.nodes.length;
  const inEditMode = editingOverview || (!hasGoal && !hasConstraints);

  return (
    <div className="es-stack es-plan-root">
      {/* Scheme B: Crisp 3-Way Sub-Navigation (概览 | 选型 | 模块) */}
      <div className="es-subtabs" role="tablist" aria-label="方案视图分区">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'overview'}
          className={subTab === 'overview' ? 'is-on' : ''}
          onClick={() => setSubTab('overview')}
        >
          <span>概览</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'decisions'}
          className={subTab === 'decisions' ? 'is-on' : ''}
          onClick={() => setSubTab('decisions')}
        >
          <span>选型</span>
          <span className="es-subtab-num">{decidedCount}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'modules'}
          className={subTab === 'modules' ? 'is-on' : ''}
          onClick={() => setSubTab('modules')}
        >
          <span>模块</span>
          <span className="es-subtab-num">{plan.nodes.length}</span>
          {issues.length > 0 && (
            <span
              className="es-subtab-warn-dot"
              title={`${issues.length} 项架构健康提示`}
            />
          )}
        </button>
      </div>

      {/* ── SUB-TAB 1: 概览 (Editorial Reading First) ──────────────────────── */}
      {subTab === 'overview' && (
        <div className="es-stack es-subpane">
          {/* Whisper-thin 1-line workflow progress rail */}
          <div className="es-wf-rail" aria-label="工程阶段进度">
            {workflowStages.map((step, i) => (
              <button
                key={step.label}
                type="button"
                className={`es-wf-rail-item is-${step.state}`}
                onClick={step.onClick}
              >
                <span className="es-wf-rail-mark">
                  {step.state === 'done' ? (
                    <IconCheck size={9.5} />
                  ) : step.state === 'active' ? (
                    <span className="es-wf-rail-dot" />
                  ) : (
                    i + 1
                  )}
                </span>
                <span>{step.label}</span>
              </button>
            ))}
          </div>

          {(isBlankPlan || showCases) && (
            <div className="es-starter-card">
              <div className="es-line">
                <strong className="es-grow">参考工程案例库</strong>
                {showCases && (
                  <button
                    type="button"
                    className="es-icon-btn"
                    aria-label="收起案例库"
                    onClick={() => setShowCases(false)}
                  >
                    <IconClose size={13} />
                  </button>
                )}
              </div>
              <small>一键载入完整架构与分层画布，直接体验全链路设计。</small>
              <div className="es-case-list">
                {exampleStarters.map((ex) => (
                  <button
                    key={ex.id}
                    type="button"
                    className="es-case-card"
                    onClick={() => {
                      onLoadExample(ex.id);
                      setShowCases(false);
                    }}
                  >
                    <span className="es-case-icon">
                      {ex.id === 'ecommerce-full' ? (
                        <IconStore size={14} />
                      ) : (
                        <IconChart size={14} />
                      )}
                    </span>
                    <span className="es-case-body">
                      <span className="es-line">
                        <strong className="es-grow">{ex.title}</strong>
                        <span className="es-mono-badge">{ex.badge}</span>
                      </span>
                      <small>{ex.subtitle}</small>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Core Goal & Constraints — Reading surface by default, clean edit mode on click */}
          <section className="es-doc-section">
            <div className="es-line es-doc-head">
              <span className="es-doc-kicker es-grow">核心需求</span>
              {(hasGoal || hasConstraints) && (
                <button
                  type="button"
                  className="es-quiet-action"
                  onClick={() => setEditingOverview((v) => !v)}
                >
                  {editingOverview ? '完成' : '编辑'}
                </button>
              )}
              <button
                type="button"
                className={'es-quiet-action' + (showCases ? ' is-on' : '')}
                onClick={() => setShowCases((v) => !v)}
              >
                <IconBookStack size={11} />
                案例
              </button>
              <button type="button" className="es-quiet-action" onClick={ask}>
                <IconSpark size={11} />
                理清思路
              </button>
            </div>

            {inEditMode ? (
              <div className="es-stack es-doc-editor">
                <textarea
                  rows={5}
                  placeholder="描述核心目标，例如：设计高可用 L4+L7 负载均衡架构，支持无状态水平扩容与自动健康摘除…"
                  aria-label="需求"
                  value={plan.goal}
                  onChange={(e) =>
                    change((p) => ({ ...p, goal: e.target.value }), 'goal')
                  }
                />
                <div className="es-field">
                  <span className="es-doc-kicker">边界约束与验收指标</span>
                  <textarea
                    rows={4}
                    value={plan.constraints}
                    onChange={(e) =>
                      change(
                        (p) => ({ ...p, constraints: e.target.value }),
                        'constraints',
                      )
                    }
                    aria-label="工程约束"
                    placeholder="例如：1. 故障节点摘除 < 3s；2. 支持零停机热重载；3. 单机或公网部署约束…"
                  />
                </div>
              </div>
            ) : (
              <div
                className="es-doc-read"
                onDoubleClick={() => setEditingOverview(true)}
                title="双击进入编辑"
              >
                {hasGoal ? (
                  <p className="es-doc-prose">{plan.goal}</p>
                ) : (
                  <p className="es-doc-empty">
                    尚未填写核心需求，点击「编辑」补充。
                  </p>
                )}

                {hasConstraints && (
                  <div className="es-doc-subblock">
                    <span className="es-doc-kicker">边界约束</span>
                    <p className="es-doc-prose is-secondary">
                      {plan.constraints}
                    </p>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Compact Collapsible Scenario Profile Strip (replaces 12-button wall!) */}
          <section className="es-doc-section">
            <div className="es-line es-doc-head">
              <span className="es-doc-kicker">场景画像</span>
              <div className="es-grow es-profile-summary">
                {activeProfileTags.length > 0 ? (
                  activeProfileTags.map((t) => (
                    <span key={t.key} className="es-meta-chip" title={t.key}>
                      {t.label}
                    </span>
                  ))
                ) : (
                  <span className="es-doc-muted">未设定规模与交付形态</span>
                )}
              </div>
              <button
                type="button"
                className={'es-quiet-action' + (profileOpen ? ' is-on' : '')}
                aria-expanded={profileOpen}
                onClick={() => setProfileOpen((v) => !v)}
              >
                配置
                <IconChevron
                  size={11}
                  className={'es-caret' + (profileOpen ? ' is-open' : '')}
                />
              </button>
            </div>

            {profileOpen && (
              <div className="es-profile-grid" aria-label="关键约束条件">
                {profileRows.map((row) => (
                  <div key={row.key} className="es-profile-row">
                    <span className="es-profile-key">{row.label}</span>
                    <div className="es-pill-group">
                      {row.options.map((opt) => {
                        const active = plan.profile?.[row.key] === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={active}
                            className={'es-pill' + (active ? ' is-on' : '')}
                            onClick={() => toggleProfile(row.key, opt.value)}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Summary Quick-Links to Decisions & Modules */}
          {(decidedCount > 0 || plan.nodes.length > 0) && (
            <section className="es-doc-section">
              <div className="es-summary-links">
                <button
                  type="button"
                  className="es-summary-row"
                  onClick={() => setSubTab('decisions')}
                >
                  <span className="es-doc-kicker">技术选型</span>
                  <span className="es-grow es-summary-preview">
                    {confirmedEntries.length > 0
                      ? confirmedEntries
                          .slice(0, 3)
                          .map(([k, v]) => `${k}·${v.choice}`)
                          .join(' / ')
                      : '尚未锁定选型'}
                  </span>
                  <span className="es-count-pill">{decidedCount} 项</span>
                  <IconChevron size={12} className="es-caret" />
                </button>
                <button
                  type="button"
                  className="es-summary-row"
                  onClick={() => setSubTab('modules')}
                >
                  <span className="es-doc-kicker">架构模块</span>
                  <span className="es-grow es-summary-preview">
                    {nextHint
                      ? `下一步 · ${nextHint.node.title}`
                      : `共 ${plan.nodes.length} 个模块`}
                  </span>
                  <span className="es-count-pill">
                    {done}/{plan.nodes.length}
                  </span>
                  <IconChevron size={12} className="es-caret" />
                </button>
              </div>
            </section>
          )}
        </div>
      )}

      {/* ── SUB-TAB 2: 选型 (Fixes hidden Agent custom decisions!) ─────────── */}
      {subTab === 'decisions' && (
        <div className="es-stack es-subpane">
          <div className="es-line es-doc-head">
            <span className="es-doc-kicker es-grow">
              已确认决策（{confirmedEntries.length}）
            </span>
            <button
              type="button"
              className={'es-quiet-action' + (addingDecision ? ' is-on' : '')}
              onClick={() => setAddingDecision((v) => !v)}
            >
              <IconPlus size={11} />
              新增决策
            </button>
          </div>

          {addingDecision && (
            <form
              className="es-stack es-inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                const k = newDecKey.trim();
                const c = newDecChoice.trim();
                if (!k || !c) return;
                change((p) => ({
                  ...p,
                  skipped: (p.skipped ?? []).filter((s) => s !== k),
                  decisions: {
                    ...p.decisions,
                    [k]: { choice: c, reason: newDecReason.trim() },
                  },
                }));
                setNewDecKey('');
                setNewDecChoice('');
                setNewDecReason('');
                setAddingDecision(false);
              }}
            >
              <div className="es-pairs">
                <input
                  value={newDecKey}
                  onChange={(e) => setNewDecKey(e.target.value)}
                  placeholder="决策维度（如：负载均衡）"
                  aria-label="决策维度"
                />
                <input
                  value={newDecChoice}
                  onChange={(e) => setNewDecChoice(e.target.value)}
                  placeholder="选定方案（如：Nginx + LVS）"
                  aria-label="选定方案"
                />
              </div>
              <input
                value={newDecReason}
                onChange={(e) => setNewDecReason(e.target.value)}
                placeholder="选型理由与取舍（可选）"
                aria-label="选型理由"
              />
              <div className="es-line">
                <button
                  type="submit"
                  className="es-primary"
                  disabled={!newDecKey.trim() || !newDecChoice.trim()}
                >
                  保存决策
                </button>
                <button
                  type="button"
                  className="es-chip-btn"
                  onClick={() => setAddingDecision(false)}
                >
                  取消
                </button>
              </div>
            </form>
          )}

          {confirmedEntries.length > 0 ? (
            <div className="es-decision-list">
              {confirmedEntries.map(([key, dec]) => {
                const std = optionsByKey.get(key);
                const updateDec = (
                  choice: string,
                  reason: string,
                  field?: string,
                ) =>
                  change(
                    (p) => ({
                      ...p,
                      decisions: {
                        ...p.decisions,
                        [key]: { choice, reason },
                      },
                    }),
                    field,
                  );
                return (
                  <details key={key} className="es-decision">
                    <summary>
                      <span className="es-line">
                        <span className="es-dec-idx is-done">
                          <IconCheck size={10} />
                        </span>
                        <span className="es-dec-key">{key}</span>
                        <span className="es-grow" />
                        <span
                          className="es-dec-val is-confirmed"
                          title={dec.choice}
                        >
                          {dec.choice}
                        </span>
                        <IconChevron size={12} className="es-caret" />
                      </span>
                    </summary>
                    <div className="es-stack es-dec-body">
                      {std && (
                        <div
                          className="es-pill-group"
                          role="group"
                          aria-label={key}
                        >
                          {std.choices.map((v) => (
                            <button
                              key={v}
                              type="button"
                              className={
                                'es-pill' + (dec.choice === v ? ' is-on' : '')
                              }
                              onClick={() => updateDec(v, dec.reason)}
                            >
                              {v}
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="es-field">
                        <span className="es-field-label">选定方案</span>
                        <input
                          value={dec.choice}
                          onChange={(e) =>
                            updateDec(e.target.value, dec.reason, key + ':c')
                          }
                          aria-label={key + '选定方案'}
                        />
                      </div>
                      <div className="es-field">
                        <span className="es-field-label">决策理由与取舍</span>
                        <textarea
                          rows={2}
                          value={dec.reason}
                          onChange={(e) =>
                            updateDec(dec.choice, e.target.value, key + ':r')
                          }
                          aria-label={key + '选择理由'}
                          placeholder="记录为什么选这个方案及权衡成本…"
                        />
                      </div>
                      <div className="es-line">
                        <button
                          type="button"
                          className="es-danger-btn"
                          onClick={() =>
                            change((p) => {
                              const decisions = { ...p.decisions };
                              delete decisions[key];
                              return { ...p, decisions };
                            })
                          }
                        >
                          移除此决策
                        </button>
                      </div>
                    </div>
                  </details>
                );
              })}
            </div>
          ) : (
            <p className="es-doc-empty">
              尚未锁定技术选型，可在下方参考建议中一键采用，或让 Agent
              协助推导。
            </p>
          )}

          {unconfirmedOptions.length > 0 && (
            <section className="es-doc-section">
              <div className="es-line es-doc-head">
                <span className="es-doc-kicker es-grow">
                  通用选型参考（{unconfirmedOptions.length}）
                </span>
              </div>
              <div className="es-decision-list">
                {unconfirmedOptions.map(
                  (
                    { key, pick, choices, why, alternatives, tradeoff },
                    index,
                  ) => {
                    const isSkipped = skip.includes(key);
                    const item = topics.find((t) => t.title === pick);
                    const adopt = (choice: string, reason: string) =>
                      change((p) => ({
                        ...p,
                        skipped: (p.skipped ?? []).filter((k) => k !== key),
                        decisions: {
                          ...p.decisions,
                          [key]: { choice, reason },
                        },
                      }));
                    return (
                      <details key={key} className="es-decision">
                        <summary>
                          <span className="es-line">
                            <span
                              className={
                                'es-dec-idx' + (isSkipped ? ' is-skip' : '')
                              }
                            >
                              {String(index + 1).padStart(2, '0')}
                            </span>
                            <span className="es-dec-key">{key}</span>
                            <span className="es-grow" />
                            <span
                              className={
                                'es-dec-val' + (isSkipped ? ' is-skip' : '')
                              }
                            >
                              {isSkipped ? '已跳过' : `建议 ${pick}`}
                            </span>
                            <IconChevron size={12} className="es-caret" />
                          </span>
                        </summary>
                        <div className="es-stack es-dec-body">
                          <div
                            className="es-pill-group"
                            role="group"
                            aria-label={key}
                          >
                            {choices.map((v) => (
                              <button
                                key={v}
                                type="button"
                                className="es-pill"
                                onClick={() => adopt(v, v === pick ? why : '')}
                              >
                                {v}
                                {v === pick ? ' · 荐' : ''}
                              </button>
                            ))}
                          </div>
                          <div className="es-rationale">
                            <p>
                              <strong>推荐理由</strong> · {why}
                            </p>
                            <p>
                              <strong>替代参考</strong> · {alternatives}
                            </p>
                            <p>
                              <strong>取舍成本</strong> · {tradeoff}
                            </p>
                            {item && (
                              <p>
                                <strong>适用说明</strong> · {item.use}
                              </p>
                            )}
                          </div>
                          <div className="es-line">
                            <button
                              type="button"
                              className="es-primary"
                              onClick={() => adopt(pick, why)}
                            >
                              采用建议
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                change((p) => {
                                  const cur = p.skipped ?? [];
                                  const skipped = cur.includes(key)
                                    ? cur.filter((k) => k !== key)
                                    : [...cur, key];
                                  return { ...p, skipped };
                                })
                              }
                            >
                              {isSkipped ? '恢复决策' : '跳过此层'}
                            </button>
                          </div>
                        </div>
                      </details>
                    );
                  },
                )}
              </div>
            </section>
          )}
        </div>
      )}

      {/* ── SUB-TAB 3: 模块 (Full-height Scannable Grouped / Tree List) ────── */}
      {subTab === 'modules' && (
        <div className="es-stack es-subpane">
          <div className="es-line es-mod-toolbar">
            <div className="es-search-wrap es-grow">
              <IconSearch size={12} className="es-search-icon" />
              <input
                type="search"
                aria-label="筛选模块"
                value={moduleQuery}
                onChange={(e) => setModuleQuery(e.target.value)}
                placeholder="筛选模块、分层或路径…"
              />
            </div>
            <button
              type="button"
              className="es-chip-btn"
              title="切换按分层聚合 / 树形拖拽排序视图"
              onClick={() =>
                setModuleView((v) => (v === 'grouped' ? 'tree' : 'grouped'))
              }
            >
              <IconLayers size={11} />
              {moduleView === 'grouped' ? '分层' : '树形'}
            </button>
            <span className="es-count-pill">
              {done}/{plan.nodes.length}
            </span>
          </div>

          {issues.length > 0 && (
            <div className="es-issue-strip">
              <button
                type="button"
                className="es-line es-issue-toggle"
                onClick={() => setShowIssues((v) => !v)}
              >
                <IconAlert size={12} />
                <span className="es-grow">
                  {issues.length} 项架构提示（{issues[0].title}）
                </span>
                <IconChevron
                  size={12}
                  className={'es-caret' + (showIssues ? ' is-open' : '')}
                />
              </button>
              {showIssues && (
                <div className="es-stack es-issue-list">
                  {issues.map((issue) => (
                    <div
                      key={issue.id}
                      className={`es-issue-item is-${issue.severity}`}
                    >
                      <strong>{issue.title}</strong>
                      <small>{issue.detail}</small>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="es-chip-btn"
                    onClick={openCanvas}
                  >
                    在工程画布查看关系
                    <IconArrowUpRight size={12} />
                  </button>
                </div>
              )}
            </div>
          )}

          {nextHint && !moduleQuery.trim() && (
            <div className="es-next-bar">
              <span className="es-tag is-accent">下一步</span>
              <button
                type="button"
                className="es-link-btn es-grow"
                title={nextHint.reason}
                onClick={() => select(nextHint.node.id)}
              >
                {nextHint.node.title}
              </button>
              <span className="es-row-meta">{nextHint.node.group}</span>
            </div>
          )}

          <section data-es-drop="list" className="es-outline">
            {!plan.nodes.length ? (
              <div className="es-empty-box">
                <p>从组件库拖入模块，或按当前技术选型一键生成工程步骤。</p>
                <div className="es-pill-group">
                  <button
                    type="button"
                    className="es-primary"
                    onClick={() => change(scaffold)}
                  >
                    按方案拆分步骤
                  </button>
                  <button
                    type="button"
                    className="es-chip-btn"
                    onClick={() => onLoadExample('ecommerce-full')}
                  >
                    <IconStore size={12} />
                    电商全链路
                  </button>
                  <button
                    type="button"
                    className="es-chip-btn"
                    onClick={() => onLoadExample('stock-ml')}
                  >
                    <IconChart size={12} />
                    股票预测
                  </button>
                </div>
              </div>
            ) : filteredModules.length === 0 ? (
              <p className="es-doc-empty">没有匹配的模块，可清空筛选词。</p>
            ) : moduleView === 'grouped' ? (
              <div className="es-mod-groups">
                {groupedModules.map(([grpName, items]) => (
                  <details key={grpName} open className="es-mod-group">
                    <summary>
                      <span className="es-line">
                        <IconChevron size={11} className="es-caret" />
                        <span className="es-mod-group-name es-grow">
                          {grpName}
                        </span>
                        <span className="es-mod-group-cnt">{items.length}</span>
                      </span>
                    </summary>
                    <div className="es-mod-group-body">
                      {items.map((n) => renderModuleRow(n, 0, false))}
                    </div>
                  </details>
                ))}
              </div>
            ) : (
              flatten(filteredModules).map(({ node, depth }) =>
                renderModuleRow(node, depth, true),
              )
            )}

            <form
              className="es-line es-add-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!title.trim()) return;
                const n = newNode(title.trim(), plan.nodes.length);
                change((p) => ({ ...p, nodes: [...p.nodes, n] }));
                setTitle('');
              }}
            >
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                aria-label="添加新模块"
                placeholder="输入模块名并回车添加…"
              />
              <button
                type="submit"
                className="es-icon-btn"
                title="添加模块"
                aria-label="添加模块"
              >
                <IconPlus size={14} />
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
