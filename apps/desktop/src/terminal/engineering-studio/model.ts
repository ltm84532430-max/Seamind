export const languages = [
  'python',
  'typescript',
  'javascript',
  'java',
  'c',
  'cpp',
  'rust',
  'sql',
] as const;
export type CodeLanguage = (typeof languages)[number];
export function isCodeLanguage(value: string): value is CodeLanguage {
  return languages.some((l) => l === value);
}
export const relations = ['调用', '依赖', '数据流'] as const;
export const stages = ['待实现', '进行中', '已完成'] as const;
export interface RequirementProfile {
  scale?: 'small' | 'medium' | 'large';
  users?: 'single' | 'team' | 'public';
  realtime?: 'batch' | 'near-realtime' | 'streaming';
  surface?: 'cli' | 'desktop' | 'web';
}
export interface ArchitectureIssue {
  id: string;
  severity: 'error' | 'warn' | 'info';
  title: string;
  detail: string;
  nodeIds: string[];
}
export interface EngineeringNode {
  id: string;
  title: string;
  group: string;
  note: string;
  stage: (typeof stages)[number];
  x: number;
  y: number;
  parent?: string;
  path?: string;
  symbol?: string;
  templates?: string[];
  line?: number;
}
export interface EngineeringEdge {
  from: string;
  to: string;
  kind: (typeof relations)[number];
}
export interface EngineeringPlan {
  version: 1;
  id: string;
  name: string;
  goal: string;
  constraints: string;
  profile?: RequirementProfile;
  skipped?: string[];
  decisions: Record<string, { choice: string; reason: string }>;
  nodes: EngineeringNode[];
  edges: EngineeringEdge[];
}
export type Drafts = {
  current: string;
  plans: EngineeringPlan[];
  favorites: string[];
};
export const uid = () => crypto.randomUUID() as string;
export function blankPlan(name = '我的工程方案'): EngineeringPlan {
  return {
    version: 1,
    id: uid(),
    name,
    goal: '',
    constraints: '',
    decisions: {},
    nodes: [],
    edges: [],
  };
}
export function newDrafts(): Drafts {
  const plan = blankPlan();
  return { current: plan.id, plans: [plan], favorites: [] };
}
export function projectKey(root: string) {
  return (
    root
      .replace(/\\/g, '/')
      .replace(/\/+$/, '')
      .replace(/^[A-Z]:/, (s) => s.toLowerCase()) || '@scratch'
  );
}
export function newNode(
  title: string,
  index: number,
  group = '实现',
  note = '',
): EngineeringNode {
  return {
    id: uid(),
    title,
    group,
    note,
    stage: '待实现',
    x: 48 + Math.floor(index / 5) * 268,
    y: 48 + (index % 5) * 118,
  };
}
export function canUsePath(path: string) {
  return (
    !!path &&
    !/[\\:*?"<>|]/.test(path) &&
    !Array.from(path).some((ch) => ch.charCodeAt(0) < 32) &&
    path
      .split('/')
      .every(
        (p) =>
          !!p &&
          !/[. ]$/.test(p) &&
          !/^(?:con|nul|aux|prn|com\d|lpt\d)(?:\.|$)/i.test(p),
      )
  );
}
export function flatten(nodes: EngineeringNode[]) {
  const children = new Map<string | undefined, EngineeringNode[]>();
  for (const node of nodes) {
    const list = children.get(node.parent) ?? [];
    list.push(node);
    children.set(node.parent, list);
  }
  const rows: { node: EngineeringNode; depth: number }[] = [];
  function walk(parent?: string, depth = 0) {
    for (const node of children.get(parent) ?? []) {
      rows.push({ node, depth });
      walk(node.id, depth + 1);
    }
  }
  walk();
  return rows;
}
export function moveNode(
  nodes: EngineeringNode[],
  id: string,
  target: string | undefined,
  inside: boolean,
) {
  if (id === target) return nodes;
  const source = nodes.find((n) => n.id === id),
    dest = nodes.find((n) => n.id === target);
  if (!source) return nodes;
  const parent = inside ? target : dest?.parent;
  for (let key = parent; key; key = nodes.find((n) => n.id === key)?.parent) {
    if (key === id) return nodes;
  }
  const next = nodes.filter((n) => n.id !== id);
  next.splice(dest && !inside ? next.indexOf(dest) : next.length, 0, {
    ...source,
    parent,
  });
  return next;
}
export function withoutNode(p: EngineeringPlan, id: string) {
  const parent = p.nodes.find((n) => n.id === id)?.parent;
  return {
    ...p,
    nodes: p.nodes
      .filter((n) => n.id !== id)
      .map((n) => (n.parent === id ? { ...n, parent } : n)),
    edges: p.edges.filter((e) => e.from !== id && e.to !== id),
  };
}
export function connect(
  p: EngineeringPlan,
  edge: EngineeringEdge,
): EngineeringPlan {
  if (
    edge.from === edge.to ||
    p.edges.some(
      (e) => e.from === edge.from && e.to === edge.to && e.kind === edge.kind,
    ) ||
    ![edge.from, edge.to].every((id) => p.nodes.some((n) => n.id === id))
  )
    return p;
  return { ...p, edges: [...p.edges, edge] };
}

/**
 * Static offline architecture review: detects circular dependencies,
 * isolated orphan modules, unbound in-progress work, and missing quality gates.
 */
export function analyzePlanArchitecture(
  plan: EngineeringPlan,
): ArchitectureIssue[] {
  const issues: ArchitectureIssue[] = [];
  const byId = new Map(plan.nodes.map((n) => [n.id, n]));
  const adj = new Map<string, string[]>();
  const degree = new Map<string, number>();

  for (const n of plan.nodes) {
    adj.set(n.id, []);
    degree.set(n.id, 0);
  }
  for (const e of plan.edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    adj.get(e.from)!.push(e.to);
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  }

  // 1. Cycle detection via 3-color DFS
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const reportedCycles = new Set<string>();
  function dfs(u: string) {
    color.set(u, 1);
    stack.push(u);
    for (const v of adj.get(u) ?? []) {
      const c = color.get(v) ?? 0;
      if (c === 1) {
        const start = stack.indexOf(v);
        const cycleIds = stack.slice(start);
        const sig = [...cycleIds].sort().join('|');
        if (!reportedCycles.has(sig)) {
          reportedCycles.add(sig);
          const labels = cycleIds.map((id) => byId.get(id)?.title || id);
          issues.push({
            id: 'cycle-' + sig,
            severity: 'error',
            title: '检测到循环依赖',
            detail: `${labels.join(' → ')} → ${labels[0]} 形成闭环，建议抽离公共接口或通过事件解耦。`,
            nodeIds: cycleIds,
          });
        }
      } else if (c === 0) {
        dfs(v);
      }
    }
    stack.pop();
    color.set(u, 2);
  }
  for (const n of plan.nodes) {
    if ((color.get(n.id) ?? 0) === 0) dfs(n.id);
  }

  // 2. Orphan modules when the architecture has >= 3 nodes
  if (plan.nodes.length >= 3) {
    const orphans = plan.nodes.filter(
      (n) => (degree.get(n.id) ?? 0) === 0 && !n.parent,
    );
    if (orphans.length > 0) {
      issues.push({
        id: 'orphans',
        severity: 'warn',
        title: `${orphans.length} 个模块尚未建立关系连线`,
        detail: `孤立模块：${orphans.map((n) => n.title).join('、')}。建议在工程画布明确调用或数据流方向。`,
        nodeIds: orphans.map((n) => n.id),
      });
    }
  }

  // 3. Missing test/verification stage on non-trivial plans
  if (plan.nodes.length >= 3) {
    const hasTest = plan.nodes.some((n) =>
      /测试|验证|评估|交付|test/i.test(n.title + ' ' + n.group),
    );
    if (!hasTest && !plan.skipped?.includes('工程交付')) {
      issues.push({
        id: 'no-tests',
        severity: 'info',
        title: '缺少测试或评估环节',
        detail:
          '当前架构尚未包含单元测试、集成测试或模型评估节点，建议补齐验证闭环。',
        nodeIds: [],
      });
    }
  }

  // 4. Excessive fan-out (God Module warning)
  for (const n of plan.nodes) {
    const outCount = (adj.get(n.id) ?? []).length;
    if (outCount >= 5) {
      issues.push({
        id: 'fanout-' + n.id,
        severity: 'warn',
        title: `模块「${n.title}」职责可能过重`,
        detail: `该节点直接连出 ${outCount} 条依赖/调用边，建议按领域职责拆分为独立子模块。`,
        nodeIds: [n.id],
      });
    }
  }

  return issues;
}

/**
 * Recommends the highest-priority next actionable module based on stage & upstream dependencies.
 */
export function nextRecommendedNode(
  plan: EngineeringPlan,
): { node: EngineeringNode; reason: string } | null {
  const inProgress = plan.nodes.find((n) => n.stage === '进行中');
  if (inProgress) {
    return {
      node: inProgress,
      reason:
        '该模块处于「进行中」，建议优先完成当前实现并补充测试后再展开下游。',
    };
  }
  const byId = new Map(plan.nodes.map((n) => [n.id, n]));
  const upstreamByTarget = new Map<string, string[]>();
  for (const e of plan.edges) {
    const list = upstreamByTarget.get(e.to) ?? [];
    list.push(e.from);
    upstreamByTarget.set(e.to, list);
  }
  const pending = plan.nodes.filter((n) => n.stage !== '已完成');
  if (!pending.length) return null;

  const ready = pending.find((n) => {
    const ups = upstreamByTarget.get(n.id) ?? [];
    return ups.every((u) => byId.get(u)?.stage === '已完成');
  });
  if (ready) {
    const ups = upstreamByTarget.get(ready.id) ?? [];
    return {
      node: ready,
      reason:
        ups.length > 0
          ? `前置依赖（${ups
              .map((u) => byId.get(u)?.title)
              .filter(Boolean)
              .join('、')}）已全部完成，可直接推进实现。`
          : '该模块无前置阻塞依赖，适合作为当前切入点先跑通主链路。',
    };
  }
  return {
    node: pending[0],
    reason: '存在循环依赖或未完成上游，建议从入口模块开始拆解接口契约。',
  };
}
export function planMarkdown(p: EngineeringPlan) {
  const titles = new Map(p.nodes.map((n) => [n.id, n.title]));
  return [
    '# ' + p.name,
    p.goal,
    p.constraints,
    '## 技术决策',
    ...Object.entries(p.decisions).map(
      ([k, d]) => '**' + k + '** · ' + d.choice + '  ' + d.reason,
    ),
    ...(p.skipped?.length ? ['已跳过 · ' + p.skipped.join('、')] : []),
    '## 实现步骤',
    flatten(p.nodes)
      .map(
        ({ node: n, depth }) =>
          '  '.repeat(depth) +
          '- [' +
          (n.stage === '已完成' ? 'x' : ' ') +
          '] ' +
          n.title +
          ' · ' +
          n.group +
          ' · ' +
          n.stage +
          (n.templates?.length ? ' · 模板 ' + n.templates.join('、') : '') +
          (n.path ? ' · ' + n.path + (n.symbol ? ' / ' + n.symbol : '') : '') +
          (n.note ? ' — ' + n.note : ''),
      )
      .join('\n'),
    '## 模块关系',
    p.edges
      .map(
        (e) =>
          '- ' +
          titles.get(e.from) +
          ' → ' +
          titles.get(e.to) +
          '（' +
          e.kind +
          '）',
      )
      .join('\n'),
  ].join('\n\n');
}
// Import only known fields. Generate fresh ids to avoid collisions with local drafts.
export function parsePlan(raw: string): EngineeringPlan {
  const data = JSON.parse(raw);
  function check(test: unknown): asserts test {
    if (!test)
      throw new Error('方案格式错误，或包含无效的层级、连线或文件路径。');
  }
  const str = (s: unknown) => {
    check(typeof s === 'string');
    return s;
  };
  check(
    data?.version === 1 &&
      Array.isArray(data.nodes) &&
      data.nodes.length <= 1000 &&
      Array.isArray(data.edges) &&
      data.edges.length <= 5000,
  );
  const p = blankPlan(str(data.name));
  p.goal = str(data.goal);
  p.constraints = str(data.constraints);
  if (data.profile && typeof data.profile === 'object') {
    const prof: RequirementProfile = {};
    if (['small', 'medium', 'large'].includes(data.profile.scale)) {
      prof.scale = data.profile.scale;
    }
    if (['single', 'team', 'public'].includes(data.profile.users)) {
      prof.users = data.profile.users;
    }
    if (
      ['batch', 'near-realtime', 'streaming'].includes(data.profile.realtime)
    ) {
      prof.realtime = data.profile.realtime;
    }
    if (['cli', 'desktop', 'web'].includes(data.profile.surface)) {
      prof.surface = data.profile.surface;
    }
    if (Object.keys(prof).length > 0) p.profile = prof;
  }
  if (data.skipped !== undefined) {
    check(Array.isArray(data.skipped) && data.skipped.length <= 100);
    p.skipped = data.skipped.map(str);
  }
  for (const [key, d] of Object.entries(data.decisions) as [
    string,
    { choice: string; reason: string },
  ][]) {
    check(!Object.hasOwn(Object.prototype, key));
    p.decisions[key] = { choice: str(d.choice), reason: str(d.reason) };
  }
  const ids = new Set<string>();
  for (const n of data.nodes) {
    check(
      n &&
        str(n.id) &&
        !ids.has(n.id) &&
        stages.includes(n.stage) &&
        Number.isFinite(n.x) &&
        Number.isFinite(n.y),
    );
    if (n.path !== undefined) check(canUsePath(str(n.path)));
    if (n.line !== undefined) check(Number.isSafeInteger(n.line) && n.line > 0);
    if (n.symbol !== undefined) str(n.symbol);
    if (n.templates !== undefined) {
      check(Array.isArray(n.templates) && n.templates.length <= 100);
      n.templates = [...new Set(n.templates.map(str))];
    }
    ids.add(n.id);
    p.nodes.push({
      id: n.id,
      title: str(n.title),
      group: str(n.group),
      note: str(n.note),
      stage: n.stage,
      x: n.x,
      y: n.y,
      parent: n.parent,
      path: n.path,
      symbol: n.symbol,
      templates: n.templates,
      line: n.line,
    });
  }
  check(flatten(p.nodes).length === p.nodes.length);
  for (const edge of data.edges) {
    check(
      edge &&
        ids.has(edge.from) &&
        ids.has(edge.to) &&
        edge.from !== edge.to &&
        relations.includes(edge.kind),
    );
    p.edges.push({ from: edge.from, to: edge.to, kind: edge.kind });
  }
  return p;
}
