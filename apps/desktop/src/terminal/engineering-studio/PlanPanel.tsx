import { useMemo, useState } from 'react';
import {
  analyzePlanArchitecture,
  flatten,
  isCodeLanguage,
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
import { names, templatesFor, type CodeTemplate } from './templates';
import {
  IconAlert,
  IconArrowUpRight,
  IconBookStack,
  IconChart,
  IconCheck,
  IconChevron,
  IconClose,
  IconFileCode,
  IconNest,
  IconPlus,
  IconSpark,
  IconStore,
  IconTrash,
} from './icons';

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
  return (
    <section className="es-stack es-inspector">
      <div className="es-line es-inspector-head">
        <strong className="es-grow">模块详情</strong>
        <button className="es-chip-btn" onClick={ask}>
          <IconSpark size={13} />问 Agent
        </button>
        <button className="es-icon-btn" onClick={close} aria-label="收起详情">
          <IconClose size={14} />
        </button>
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
          所属层级 / 分组
        </label>
        <input
          id="es-node-group"
          aria-label="分组"
          placeholder="如：数据层、算法层、存储层、应用层"
          value={node.group}
          onChange={(e) => patch({ group: e.target.value }, 'group')}
        />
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
  const [title, setTitle] = useState('');
  const [showIssues, setShowIssues] = useState(false);
  const [showCases, setShowCases] = useState(false);
  const skip = plan.skipped ?? [];
  const options = useMemo(() => suggest(plan), [plan]);
  const issues = useMemo(() => analyzePlanArchitecture(plan), [plan]);
  const nextHint = useMemo(() => nextRecommendedNode(plan), [plan]);
  const done = plan.nodes.filter((n) => n.stage === '已完成').length;
  const decidedCount = Object.keys(plan.decisions).length;
  const hasGoal = plan.goal.trim().length > 0;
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
  }> = [
    { label: '需求', state: hasGoal ? 'done' : 'active' },
    {
      label: '选型',
      state: hasDecisions ? 'done' : hasGoal ? 'active' : 'pending',
    },
    {
      label: '架构',
      state: hasArch
        ? 'done'
        : hasDecisions || plan.nodes.length > 0
          ? 'active'
          : 'pending',
    },
    {
      label: '实现',
      state: allImplDone
        ? 'done'
        : plan.nodes.length > 0
          ? 'active'
          : 'pending',
    },
    {
      label: '交付',
      state: hasVerifiedDelivery ? 'done' : allImplDone ? 'active' : 'pending',
    },
  ];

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

  return (
    <div className="es-stack">
      <div className="es-workflow" aria-label="工程阶段进度">
        {workflowStages.map((step, i) => (
          <div
            key={step.label}
            className={`es-wf-step is-${step.state}`}
            title={`${i + 1}. ${step.label}`}
          >
            <span className="es-wf-dot">
              {step.state === 'done' ? <IconCheck size={10} /> : i + 1}
            </span>
            <span>{step.label}</span>
          </div>
        ))}
      </div>

      {(!hasGoal && !plan.nodes.length) || showCases ? (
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
          <small>
            点击即可一键创建完整方案与分层架构画布，直接体验需求→选型→架构→代码全链路。
          </small>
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
                    <IconStore size={15} />
                  ) : (
                    <IconChart size={15} />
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
      ) : null}

      <div className="es-line es-sec-head">
        <strong className="es-grow">需求与边界约束</strong>
        <button
          type="button"
          className={'es-chip-btn' + (showCases ? ' is-on' : '')}
          onClick={() => setShowCases((v) => !v)}
          title="载入内置系统设计案例"
        >
          <IconBookStack size={12} />
          案例库
        </button>
        <button type="button" className="es-chip-btn" onClick={ask}>
          <IconSpark size={12} />
          理清思路
        </button>
      </div>
      <textarea
        rows={3}
        placeholder="例如：导入股票 CSV 数据、训练模型、保存实验结果并展示预测曲线…"
        aria-label="需求"
        value={plan.goal}
        onChange={(e) =>
          change((p) => ({ ...p, goal: e.target.value }), 'goal')
        }
      />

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

      <textarea
        rows={2}
        value={plan.constraints}
        onChange={(e) =>
          change((p) => ({ ...p, constraints: e.target.value }), 'constraints')
        }
        aria-label="工程约束"
        placeholder="补充约束：字段格式、时延指标、离线环境或边界条件…"
      />

      <div className="es-line es-label">
        <strong className="es-grow">技术选型</strong>
        <span className="es-count-pill">
          {decidedCount} / {options.length} 已确定
        </span>
      </div>
      <div className="es-decision-list">
        {options.map(
          ({ key, pick, choices, why, alternatives, tradeoff }, index) => {
            const decision = plan.decisions[key];
            const isSkipped = skip.includes(key) && !decision;
            const value = decision?.choice ?? pick;
            const item = topics.find((t) => t.title === value);
            const set = (choice: string, reason: string, field?: string) =>
              change(
                (p) => ({
                  ...p,
                  skipped: (p.skipped ?? []).filter((k) => k !== key),
                  decisions: { ...p.decisions, [key]: { choice, reason } },
                }),
                field,
              );
            return (
              <details key={key} className="es-decision">
                <summary>
                  <span className="es-line">
                    <span
                      className={
                        'es-dec-idx' +
                        (decision ? ' is-done' : isSkipped ? ' is-skip' : '')
                      }
                    >
                      {decision ? (
                        <IconCheck size={10} />
                      ) : (
                        String(index + 1).padStart(2, '0')
                      )}
                    </span>
                    <span className="es-dec-key">{key}</span>
                    <span className="es-grow" />
                    <span
                      className={
                        'es-dec-val' +
                        (decision
                          ? ' is-confirmed'
                          : isSkipped
                            ? ' is-skip'
                            : '')
                      }
                    >
                      {isSkipped
                        ? '已跳过'
                        : decision
                          ? value
                          : '建议 ' + value}
                    </span>
                    <IconChevron size={13} className="es-caret" />
                  </span>
                </summary>
                <div className="es-stack es-dec-body">
                  <div className="es-pill-group" role="group" aria-label={key}>
                    {choices.map((v) => {
                      const active = value === v;
                      return (
                        <button
                          key={v}
                          type="button"
                          className={'es-pill' + (active ? ' is-on' : '')}
                          onClick={() =>
                            set(v, v === pick ? why : (decision?.reason ?? ''))
                          }
                        >
                          {v}
                          {v === pick && !decision ? ' · 荐' : ''}
                        </button>
                      );
                    })}
                  </div>
                  <div className="es-rationale">
                    {value === pick && (
                      <p>
                        <strong>推荐理由</strong> · {why}
                      </p>
                    )}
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
                  <input
                    value={decision?.reason ?? ''}
                    onChange={(e) => set(value, e.target.value, key)}
                    aria-label={key + '选择理由'}
                    placeholder="记录本次选型理由…"
                  />
                  <div className="es-line">
                    {!decision && (
                      <button
                        type="button"
                        className="es-primary"
                        onClick={() => set(value, why)}
                      >
                        采用建议
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        change((p) => {
                          const decisions = { ...p.decisions };
                          delete decisions[key];
                          const currentSkip = p.skipped ?? [];
                          const skipped =
                            decision || currentSkip.includes(key)
                              ? currentSkip.filter((k) => k !== key)
                              : [...currentSkip, key];
                          return { ...p, decisions, skipped };
                        });
                      }}
                    >
                      {decision
                        ? '重置选择'
                        : isSkipped
                          ? '恢复决策'
                          : '跳过此层'}
                    </button>
                  </div>
                </div>
              </details>
            );
          },
        )}
      </div>

      <div className="es-line es-label">
        <strong className="es-grow">模块与实现步骤</strong>
        <span className="es-count-pill">
          {done} / {plan.nodes.length} 已完成
        </span>
      </div>

      {plan.nodes.length > 0 && (
        <div className="es-health-box">
          {nextHint && (
            <div className="es-next-hint">
              <div className="es-line">
                <span className="es-tag is-accent">下一步</span>
                <button
                  type="button"
                  className="es-link-btn es-grow"
                  onClick={() => select(nextHint.node.id)}
                >
                  {nextHint.node.title}
                </button>
                <span className="es-tag">{nextHint.node.group}</span>
              </div>
              <small>{nextHint.reason}</small>
            </div>
          )}
          {issues.length > 0 && (
            <div className="es-issue-strip">
              <button
                type="button"
                className="es-line es-issue-toggle"
                onClick={() => setShowIssues((v) => !v)}
              >
                <IconAlert size={13} />
                <span className="es-grow">
                  发现 {issues.length} 项架构提示（{issues[0].title}）
                </span>
                <IconChevron
                  size={13}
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
        </div>
      )}

      <section data-es-drop="list" className="es-outline">
        {!plan.nodes.length && (
          <div className="es-empty-box">
            <p>从组件库拖入模块，或按上方技术选型自动生成初始工程步骤。</p>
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
                电商全链路案例
              </button>
              <button
                type="button"
                className="es-chip-btn"
                onClick={() => onLoadExample('stock-ml')}
              >
                <IconChart size={12} />
                股票预测案例
              </button>
            </div>
          </div>
        )}
        {flatten(plan.nodes).map(({ node, depth }) => (
          <div
            className={
              'es-line es-row es-step-row' +
              (selected === node.id ? ' is-on' : '') +
              (node.stage === '已完成' ? ' is-done' : '')
            }
            style={{ paddingLeft: Math.min(56, depth * 14) }}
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
                <IconCheck size={10} />
              ) : (
                <span className="es-stage-dot" data-stage={node.stage} />
              )}
            </button>
            <button
              type="button"
              className="es-grow es-step-title"
              title={[node.title, node.group, node.path]
                .filter(Boolean)
                .join(' · ')}
              onClick={() => select(node.id)}
            >
              <span>{node.title || '未命名'}</span>
              {node.path && (
                <span className="es-mono-badge es-inline-badge">
                  <IconFileCode size={10} />
                  源码
                </span>
              )}
            </button>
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
              <IconNest size={13} />
            </button>
          </div>
        ))}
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
            placeholder="添加模块或步骤…"
            aria-label="新模块"
          />
          <button type="submit" disabled={!title.trim()}>
            <IconPlus size={13} />
            添加
          </button>
        </form>
        {!!plan.nodes.length && (
          <small className="es-footnote">
            拖左侧手柄排序 · 拖至子步骤图标嵌套 · 点击圆点流转进度
          </small>
        )}
      </section>
    </div>
  );
}
