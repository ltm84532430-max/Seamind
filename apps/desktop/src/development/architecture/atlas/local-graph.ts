import type {
  AtlasSnapshot,
  Concept,
  GraphInput,
  Layer,
  Relation,
} from './graph';

type Role = [layer: string, name: string, summary: string];
const entry = '应用入口',
  shared = '共享能力',
  service = '业务服务',
  data = '数据与存储',
  infra = '运行与集成',
  checks = '工程与验证',
  presentation = '界面与交互';
const rules: [RegExp, Role][] = [
  [
    /^(main|bootstrap|entry|start|app|server|cli|cmd|bin|shell|routes?|router|navigation|startup|program|commands?)$/i,
    [entry, '启动与路由', '装配应用，分发入口请求并连接各项功能'],
  ],
  [
    /^(api|endpoints?|controllers?|handlers?|rpc|http|graphql|gateway)$/i,
    [entry, '接口与请求', '接收外部请求，校验参数并转交业务处理'],
  ],
  [
    /^(web|frontend|front|client|views?|pages?|screens?|components?|ui|widgets?|styles?|layouts?)$/i,
    [presentation, '界面组件', '渲染用户界面，处理输入和页面状态'],
  ],
  [
    /^(db|database|storage|repositories|repository|persistence|dao|models?|schemas?|migrations?|entities|sql|cache)$/i,
    [data, '持久化与模型', '定义数据结构、存取接口和持久化规则'],
  ],
  [
    /^(common|shared|utils?|helpers?|types?|core|base|lib|sdk|support|constants?|packages|crates)$/i,
    [shared, '基础库', '封装多个板块复用的类型、工具和基础逻辑'],
  ],
  [
    /^(infra|infrastructure|adapter[s]?|plugins?|integration[s]?|clients?|providers?|drivers?|middleware|network)$/i,
    [infra, '外部集成', '适配运行环境与外部服务，处理跨边界通信'],
  ],
  [
    /^(workers?|jobs?|queues?|scheduler|events?|consumers?)$/i,
    [infra, '异步任务', '调度后台作业，处理事件与队列消息'],
  ],
  [
    /^(auth|accounts?|identity|permissions?|users?)$/i,
    [service, '用户与权限', '管理身份、账户或授权状态'],
  ],
  [
    /^(orders?|checkout|payments?|billing|cart)$/i,
    [service, '交易处理', '处理订单、支付或结算相关业务'],
  ],
  [
    /^(tests?|__tests__|specs?|fixtures?|e2e|benchmarks?|examples?|demo|mocks?)$/i,
    [checks, '测试与示例', '通过用例、样本和演示验证预期行为'],
  ],
  [
    /^(config|scripts?|tools?|build|deploy|docker|ci|docs?|assets?|public|resources?|vendor|gen|generated)$/i,
    [checks, '构建与资源', '提供配置、工具、资源及项目文档'],
  ],
];

// Product terminology is scoped to this repository's structure. A layer only
// exists when the selected index contains matching source files.
const reading = '阅读与媒体',
  writing = '知识与创作',
  intelligence = '智能与开发';
const seamind: Record<string, Role> = {
  performance: [shared, '性能调度', '安排后台任务、交互降载和工作区的内存回收'],
  components: [presentation, '公共界面', '组织导航侧栏及跨工作区复用的控件'],
  app: [entry, '应用外壳', '管理工作区切换、分屏、偏好及桌面生命周期'],
  browser: [reading, '浏览器', '浏览网页并与桌面窗口协作'],
  ebook: [reading, '电子书', '组织书架、阅读进度、批注和学习路径'],
  literature: [reading, '论文', '管理论文资料、PDF 阅读和选区操作'],
  feed: [reading, '订阅', '组织订阅源、文章和订阅关系图'],
  player: [reading, '播放器', '管理播放列表、媒体播放与字幕'],
  media: [reading, '媒体控制', '协调跨工作区的小型播放器和播放控件'],
  knowledge: [writing, '知识库', '管理笔记、文档关联和知识图谱'],
  mindmap: [
    writing,
    '思维导图',
    '把 Markdown 转为可交互的思维导图并处理节点编辑',
  ],
  graph: [writing, '关系图谱', '组织和展示知识之间的连接'],
  whiteboard: [writing, '白板', '处理画布对象、连线和白板交互'],
  workbench: [
    writing,
    '文档工作台',
    '协调 Markdown 编辑、预览、代码块和分页阅读',
  ],
  library: [data, '本地文件库', '管理文档目录、文件读写及版本历史'],
  agent: [intelligence, 'Agent', '组织模型会话、工具调用和任务上下文'],
  development: [
    intelligence,
    '开发工作台',
    '索引项目依赖，对照源码和运行记录解释代码行为',
  ],
  terminal: [
    intelligence,
    '终端与 CodeLab',
    '连接命令行、代码执行、调试和交互式笔记本',
  ],
  math: [intelligence, '数学工坊', '组织数学计算、公式与图形交互'],
  exams: [writing, '试卷', '组织试题、练习与答题记录'],
  tasks: [writing, '任务', '管理任务列表和执行状态'],
  system: [infra, '系统集成', '桥接系统工具和桌面能力'],
  pet: [presentation, '桌面伙伴', '管理桌面伙伴的外观与交互'],
  stores: [shared, '共享状态', '在工作区间共享设置和应用状态'],
  ui: [shared, '设计系统', '提供全局主题、颜色与基础控件'],
};
const hints: Record<string, string> = {
  [entry]: '从应用启动、页面路由或接口入口找到主要调用方。',
  [reading]: '覆盖电子书、论文、订阅和音视频内容的获取与阅读。',
  [writing]: '将资料组织为可编辑的文档、导图、白板和练习。',
  [intelligence]: '连接模型、终端、代码执行与项目分析。',
  [data]: '管理数据模型、持久化与文件访问。',
  [shared]: '为上层模块提供公共类型、状态、组件和核心库。',
  [presentation]: '组织页面、组件、交互和显示状态。',
  [service]: '实现项目的功能逻辑与业务规则。',
  [infra]: '衔接操作系统、运行时与外部服务。',
  [checks]: '通过构建配置、测试和示例支持开发交付。',
};
const stem = (name: string) => name.replace(/\.[^.]+$/, '');
const isTest =
  /(^|\/)(__tests__|tests?|spec|e2e|fixtures|mocks|benchmarks)(\/|$)|\.(test|spec)\./i;
function classify(path: string, own: boolean): Role {
  const pieces = path.split('/'),
    file = pieces.pop()!;
  if (isTest.test(path))
    return [checks, '自动化测试', '验证模块的输入输出和跨模块契约'];
  if (
    /^(docs|scripts|examples|demo|tools|assets|public|\.github)\//i.test(
      path,
    ) ||
    pieces.includes('gen')
  )
    return [checks, pieces[0], '提供开发工具、打包资源、文档或示例'];
  if (
    /(^|\/)(public|resources|assets|capabilities|scripts|adr|art)\//.test(path)
  )
    return [checks, '资源与配置', '维护静态资源、工具脚本与应用权限'];
  if (own) {
    const area = path.match(/^apps\/desktop\/(src-tauri\/)?src\/([^/]+)\//);
    if (area && Object.hasOwn(seamind, area[2])) return seamind[area[2]];
    if (/^apps\/desktop\/(src-tauri\/)?src\/[^/]+$/.test(path))
      return [
        entry,
        '桌面端入口',
        '启动 React 与 Tauri，装配工作区并注册桌面命令',
      ];
    if (path.startsWith('apps/desktop/') || !pieces.length)
      return [checks, '构建与配置', '管理桌面应用的开发、实验和打包配置'];
    if (path.startsWith('apps/mobile/'))
      return [presentation, '移动端', '组织移动端界面、原生容器及跨端访问'];
  }
  const dirs = pieces.filter(
    (x) =>
      ![
        'src',
        'source',
        'app',
        'lib',
        'apps',
        'packages',
        'crates',
        'src-tauri',
        'features',
        'modules',
        'internal',
        'main',
        'java',
        'org',
        'com',
      ].includes(x),
  );
  const group = dirs[0] || pieces.at(-1) || '';
  const monorepo =
    ['apps', 'crates', 'packages', 'services'].includes(pieces[0]) &&
    pieces.length > 1;
  const unit = monorepo ? pieces[1] : group;
  const subject = dirs.at(-1) || stem(file);
  if (
    /^(package\.json|Cargo\.toml|tsconfig.*\.json|pyproject\.toml|README\.md)$/i.test(
      file,
    ) &&
    !monorepo
  )
    return [checks, '项目配置', '声明构建方式、依赖和文档'];
  if (
    !pieces.length &&
    !/^(main|index|app|server|lib|program|cli|manage|__main__)$/i.test(
      stem(file),
    ) &&
    !/\.(tsx?|jsx?|py|rs|cs|go|java|cpp|c)$/i.test(file)
  )
    return [checks, '项目配置', '声明依赖、开发约定和构建参数'];
  if (monorepo && ['packages', 'crates'].includes(pieces[0]))
    return [shared, unit, '独立封装的 ' + unit + ' 共享包'];
  const role =
    rules.find(([pattern]) => pattern.test(subject))?.[1] ??
    rules.find(([pattern]) => pattern.test(group))?.[1];
  if (role)
    return [
      role[0],
      unit && unit !== role[1] ? unit + ' · ' + role[1] : role[1],
      role[2],
    ];
  if (
    !dirs.length &&
    /^(main|index|app|server|lib|program|cli|manage|__main__)$/i.test(
      stem(file),
    )
  )
    return [entry, unit || '应用启动', '初始化运行环境并装配主要功能'];
  const feature = monorepo && dirs[1] ? unit + '/' + dirs[1] : unit;
  return [service, feature || '项目逻辑', ''];
}
function entryScore(path: string) {
  const name = stem(path.split('/').at(-1) ?? '');
  return /^(main|app|__main__|program|server|cli|bootstrap)$/i.test(name)
    ? 90
    : /(Workspace|Workbench)$|Controller$|Service$|Router$/i.test(name)
      ? 65
      : /^(index|lib|mod|__init__)$/i.test(name)
        ? 35
        : /\.(md|css|toml|json|yaml|yml|lock)$/i.test(path)
          ? -40
          : 0;
}

export function localGraph(snapshot: AtlasSnapshot, name: string): GraphInput {
  const { files, edges, indexedAt } = snapshot;
  const own =
    files.some(
      (f) =>
        f.path ===
        'apps/desktop/src/development/architecture/ArchitectureWorkspace.tsx',
    ) && files.some((f) => f.path === 'apps/desktop/src/App.tsx');
  const roles = files.map((f) => classify(f.path, own));
  const groups = new Map<string, Map<string, number[]>>();
  const rank = files.map(
    (f) => entryScore(f.path) + Math.min(f.symbols.length, 6),
  );
  const relations: Relation[] = edges.map((e) => {
    rank[e.from] += 1;
    rank[e.to] += 0.4;
    return {
      source: 'file:' + files[e.from].path,
      target: 'file:' + files[e.to].path,
      type:
        e.kind === 'ipc' ? 'triggers' : e.kind === 'call' ? 'calls' : 'imports',
      direction: 'forward',
      weight: e.inferred ? 0.45 : 1,
      count: e.count,
      line: e.line,
      description: e.label,
      inferred: e.inferred,
    };
  });
  files.forEach((f, i) => {
    rank[i] =
      entryScore(f.path) +
      Math.log2(1 + Math.max(0, rank[i] - entryScore(f.path))) * 5;
  });
  const nodes: Concept[] = files.map((f, i) => {
    const [layer, area, role] = roles[i];
    if (!groups.has(layer)) groups.set(layer, new Map());
    const units = groups.get(layer)!;
    if (!units.has(area)) units.set(area, []);
    units.get(area)!.push(i);
    const label = f.path.split('/').at(-1)!;
    const symbols = f.symbols
      .slice(0, 4)
      .map(([n]) => n)
      .join('、');
    return {
      id: 'file:' + f.path,
      type: 'file',
      name: label,
      filePath: f.path,
      lineRange: [1, Math.max(1, f.lines)],
      symbols: f.symbols,
      summary:
        f.description ||
        [role, symbols ? '定义 ' + symbols : ''].filter(Boolean).join('。') ||
        area + ' 中的 ' + label,
      complexity:
        f.lines > 600 ? 'complex' : f.lines > 140 ? 'moderate' : 'simple',
      tags: [area, layer],
    };
  });
  const layers: Layer[] = [];
  for (const [layer, description] of Object.entries(hints)) {
    const areas = groups.get(layer);
    if (!areas) continue;
    const containerLabels = Array.from(areas, ([area, indices]) => {
      indices.sort((a, b) => rank[b] - rank[a] || a - b);
      const role = roles[indices[0]][2];
      const description = indices
        .map((i) => files[i].description)
        .find(Boolean);
      const examples = indices
        .slice(0, 3)
        .map((i) => stem(nodes[i].name))
        .join('、');
      const summary =
        description ||
        role ||
        '围绕 ' +
          examples +
          ' 组织业务逻辑，入口见 ' +
          nodes[indices[0]].name +
          '。';
      return { name: area, summary, nodeIds: indices.map((i) => nodes[i].id) };
    }).sort((a, b) => b.nodeIds.length - a.nodeIds.length);
    const nodeIds = containerLabels.flatMap((c) => c.nodeIds);
    const outline = containerLabels
      .slice(0, 3)
      .map((m) => m.name)
      .join('、');
    layers.push({
      id: 'layer:' + layer,
      name: layer,
      description:
        containerLabels.length === 1
          ? containerLabels[0].summary
          : layer === service
            ? '组织 ' + outline + ' 等业务功能。'
            : description,
      nodeIds,
      containerLabels,
    });
  }
  const intro =
    files.find((f) => /^readme\.md$/i.test(f.path))?.description ||
    files.find((f) => f.path === 'package.json')?.description;
  return {
    source: 'index',
    origin: '本地索引',
    warnings: [],
    graph: {
      version: '1.0',
      project: {
        name,
        description: intro || layers.map((l) => l.name).join(' · '),
        gitCommitHash: '',
        frameworks: [],
        languages: [],
        analyzedAt: new Date(indexedAt || 0).toISOString(),
      },
      nodes,
      edges: relations,
      layers,
      tour: layers.map((l, i) => ({
        order: i + 1,
        title: l.name,
        description: l.description + ' 先读 ' + l.nodeIds[0].slice(5) + '。',
        nodeIds: l.nodeIds.slice(0, 3),
      })),
    },
  };
}
