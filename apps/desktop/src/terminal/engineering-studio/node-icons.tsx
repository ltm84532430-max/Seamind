import { DevelopmentFileIcon } from '../../development/DevelopmentFileIcon';

export type StudioIconCategory =
  'script' | 'database' | 'language' | 'infra' | 'arch' | 'cs408';

export interface StudioIconMeta {
  id: string;
  label: string;
  category: StudioIconCategory;
  accent: string;
  /** Filename resolved via Seamind's existing DevelopmentFileIcon asset map */
  devFile?: string;
}

export const STUDIO_ICON_LIST: ReadonlyArray<StudioIconMeta> = [
  // ── Fine-grained Script & Language Logic Blocks ──────────────────────────
  { id: 'datatype', label: '数据类型', category: 'script', accent: '#6366f1' },
  {
    id: 'operator',
    label: '运算符 / 管道',
    category: 'script',
    accent: '#0ea5e9',
  },
  { id: 'branch', label: '条件分支', category: 'script', accent: '#f59e0b' },
  { id: 'loop', label: '循环迭代', category: 'script', accent: '#10b981' },
  { id: 'func', label: '函数 / 闭包', category: 'script', accent: '#8b5cf6' },
  { id: 'struct', label: '结构体 / 类', category: 'script', accent: '#ec4899' },

  // ── Databases & Storage ──────────────────────────────────────────────────
  {
    id: 'postgresql',
    label: 'PostgreSQL',
    category: 'database',
    accent: '#3b82f6',
  },
  { id: 'mysql', label: 'MySQL', category: 'database', accent: '#0891b2' },
  { id: 'sqlite', label: 'SQLite', category: 'database', accent: '#0284c7' },
  { id: 'duckdb', label: 'DuckDB', category: 'database', accent: '#eab308' },
  { id: 'redis', label: 'Redis', category: 'database', accent: '#ef4444' },
  { id: 'mongodb', label: 'MongoDB', category: 'database', accent: '#10b981' },
  {
    id: 'clickhouse',
    label: 'ClickHouse',
    category: 'database',
    accent: '#f59e0b',
  },
  {
    id: 'elasticsearch',
    label: 'Elasticsearch',
    category: 'database',
    accent: '#06b6d4',
  },
  {
    id: 'vectordb',
    label: '向量数据库',
    category: 'database',
    accent: '#8b5cf6',
  },
  {
    id: 'sql',
    label: 'SQL 数据库',
    category: 'database',
    accent: '#3b82f6',
    devFile: 'schema.sql',
  },
  {
    id: 'storage',
    label: '文件 / 存储',
    category: 'database',
    accent: '#d97706',
  },

  // ── Languages & Frameworks (reuses Seamind DevelopmentFileIcon SVGs) ─────
  {
    id: 'python',
    label: 'Python',
    category: 'language',
    accent: '#3b82f6',
    devFile: 'main.py',
  },
  {
    id: 'typescript',
    label: 'TypeScript',
    category: 'language',
    accent: '#3178c6',
    devFile: 'index.ts',
  },
  {
    id: 'javascript',
    label: 'JavaScript',
    category: 'language',
    accent: '#eab308',
    devFile: 'index.js',
  },
  {
    id: 'java',
    label: 'Java',
    category: 'language',
    accent: '#f97316',
    devFile: 'Main.java',
  },
  {
    id: 'c',
    label: 'C',
    category: 'language',
    accent: '#6366f1',
    devFile: 'main.c',
  },
  {
    id: 'cpp',
    label: 'C++',
    category: 'language',
    accent: '#2563eb',
    devFile: 'main.cpp',
  },
  {
    id: 'rust',
    label: 'Rust',
    category: 'language',
    accent: '#ea580c',
    devFile: 'main.rs',
  },
  {
    id: 'go',
    label: 'Go',
    category: 'language',
    accent: '#06b6d4',
    devFile: 'main.go',
  },
  {
    id: 'csharp',
    label: 'C#',
    category: 'language',
    accent: '#7c3aed',
    devFile: 'Program.cs',
  },
  {
    id: 'kotlin',
    label: 'Kotlin',
    category: 'language',
    accent: '#8b5cf6',
    devFile: 'Main.kt',
  },
  {
    id: 'swift',
    label: 'Swift',
    category: 'language',
    accent: '#f97316',
    devFile: 'App.swift',
  },
  {
    id: 'r',
    label: 'R 语言',
    category: 'language',
    accent: '#2563eb',
    devFile: 'analysis.r',
  },
  {
    id: 'php',
    label: 'PHP',
    category: 'language',
    accent: '#6366f1',
    devFile: 'index.php',
  },
  {
    id: 'ruby',
    label: 'Ruby',
    category: 'language',
    accent: '#e11d48',
    devFile: 'app.rb',
  },
  {
    id: 'lua',
    label: 'Lua',
    category: 'language',
    accent: '#3b82f6',
    devFile: 'init.lua',
  },
  {
    id: 'zig',
    label: 'Zig',
    category: 'language',
    accent: '#f59e0b',
    devFile: 'main.zig',
  },

  // ── Frontend & DevOps (reuses DevelopmentFileIcon SVGs) ──────────────────
  {
    id: 'react',
    label: 'React / 前端',
    category: 'infra',
    accent: '#38bdf8',
    devFile: 'App.tsx',
  },
  {
    id: 'vue',
    label: 'Vue',
    category: 'infra',
    accent: '#10b981',
    devFile: 'App.vue',
  },
  {
    id: 'svelte',
    label: 'Svelte',
    category: 'infra',
    accent: '#f97316',
    devFile: 'App.svelte',
  },
  {
    id: 'html',
    label: 'HTML / Web',
    category: 'infra',
    accent: '#f97316',
    devFile: 'index.html',
  },
  {
    id: 'nodejs',
    label: 'Node.js',
    category: 'infra',
    accent: '#22c55e',
    devFile: 'package.json',
  },
  {
    id: 'docker',
    label: 'Docker 容器',
    category: 'infra',
    accent: '#0ea5e9',
    devFile: 'Dockerfile',
  },
  {
    id: 'git',
    label: 'Git / CI',
    category: 'infra',
    accent: '#f97316',
    devFile: '.gitignore',
  },
  {
    id: 'jupyter',
    label: 'Jupyter',
    category: 'infra',
    accent: '#f97316',
    devFile: 'notebook.ipynb',
  },

  // ── Architecture, Middleware & Domain Services ───────────────────────────
  { id: 'mq', label: '消息队列 MQ', category: 'arch', accent: '#f97316' },
  { id: 'gateway', label: 'API 网关', category: 'arch', accent: '#0ea5e9' },
  { id: 'cdn', label: 'CDN / 边缘', category: 'arch', accent: '#14b8a6' },
  { id: 'service', label: '后端服务', category: 'arch', accent: '#6366f1' },
  { id: 'ml', label: 'AI / 机器学习', category: 'arch', accent: '#8b5cf6' },
  { id: 'analytics', label: '可视化大盘', category: 'arch', accent: '#06b6d4' },
  { id: 'commerce', label: '交易 / 账务', category: 'arch', accent: '#10b981' },
  { id: 'testing', label: '测试 / 交付', category: 'arch', accent: '#22c55e' },
  { id: 'module', label: '工程模块', category: 'arch', accent: '#64748b' },

  // ── 408 Computer Organization, Networks & OS Kernel ──────────────────────
  { id: 'logic-gate', label: '逻辑门', category: 'cs408', accent: '#10b981' },
  { id: 'alu', label: 'ALU 运算器', category: 'cs408', accent: '#f59e0b' },
  { id: 'register', label: '寄存器堆', category: 'cs408', accent: '#8b5cf6' },
  { id: 'cpu', label: 'CPU / 流水线', category: 'cs408', accent: '#3b82f6' },
  { id: 'cache', label: 'Cache 缓存', category: 'cs408', accent: '#0ea5e9' },
  { id: 'memory', label: '主存 RAM', category: 'cs408', accent: '#06b6d4' },
  { id: 'bus', label: '系统总线', category: 'cs408', accent: '#64748b' },
  { id: 'router', label: '路由器', category: 'cs408', accent: '#2563eb' },
  { id: 'switch', label: '二层交换机', category: 'cs408', accent: '#0891b2' },
  { id: 'firewall', label: '防火墙', category: 'cs408', accent: '#ef4444' },
  { id: 'packet', label: 'TCP/IP 报文', category: 'cs408', accent: '#14b8a6' },
  { id: 'dns', label: 'DNS 解析', category: 'cs408', accent: '#6366f1' },
  {
    id: 'scheduler',
    label: '进程调度器',
    category: 'cs408',
    accent: '#ec4899',
  },
  { id: 'mmu', label: 'MMU / 页表', category: 'cs408', accent: '#7c3aed' },
  {
    id: 'semaphore',
    label: '信号量 / 锁',
    category: 'cs408',
    accent: '#f97316',
  },
  {
    id: 'inode',
    label: 'inode 文件系统',
    category: 'cs408',
    accent: '#d97706',
  },
];

const ICON_MAP = new Map<string, StudioIconMeta>(
  STUDIO_ICON_LIST.map((item) => [item.id, item]),
);

const DEFAULT_META = ICON_MAP.get('module')!;

export function getStudioIconMeta(id?: string): StudioIconMeta {
  if (!id) return DEFAULT_META;
  return ICON_MAP.get(id) ?? DEFAULT_META;
}

export interface CanvasQuickNodePreset {
  id: string;
  title: string;
  group: string;
  note: string;
  icon: string;
  section:
    | '脚本逻辑块'
    | '数据库与存储'
    | '服务与架构'
    | '语言与交付'
    | '408 硬件与网络';
}

export const CANVAS_QUICK_NODE_PRESETS: ReadonlyArray<CanvasQuickNodePreset> = [
  {
    id: 'q-type',
    title: '数据类型与集合',
    group: '数据类型',
    note: '变量、数组/向量、字典/DataFrame 定义',
    icon: 'datatype',
    section: '脚本逻辑块',
  },
  {
    id: 'q-op',
    title: '运算符与表达式',
    group: '运算逻辑',
    note: '比较、逻辑、推导式或管道变换',
    icon: 'operator',
    section: '脚本逻辑块',
  },
  {
    id: 'q-branch',
    title: '条件分支 if / match',
    group: '控制流',
    note: '多分支条件判断、边界守护与异常捕获',
    icon: 'branch',
    section: '脚本逻辑块',
  },
  {
    id: 'q-loop',
    title: '循环迭代 for / while',
    group: '控制流',
    note: '序列遍历、过滤归约或条件循环',
    icon: 'loop',
    section: '脚本逻辑块',
  },
  {
    id: 'q-func',
    title: '函数 / 闭包单元',
    group: '函数',
    note: '明确入参、出参契约与复用逻辑',
    icon: 'func',
    section: '脚本逻辑块',
  },
  {
    id: 'q-struct',
    title: '结构体 / 类模型',
    group: '结构与类',
    note: '封装核心状态字段与行为方法',
    icon: 'struct',
    section: '脚本逻辑块',
  },
  {
    id: 'q-pg',
    title: 'PostgreSQL 主库',
    group: '存储层',
    note: '强事务 ACID 关系型数据库',
    icon: 'postgresql',
    section: '数据库与存储',
  },
  {
    id: 'q-mysql',
    title: 'MySQL 数据库',
    group: '存储层',
    note: 'InnoDB 事务与主从读写分离',
    icon: 'mysql',
    section: '数据库与存储',
  },
  {
    id: 'q-redis',
    title: 'Redis 缓存',
    group: '存储层',
    note: '热点数据缓存、分布式锁与限流',
    icon: 'redis',
    section: '数据库与存储',
  },
  {
    id: 'q-sqlite',
    title: 'SQLite 本地库',
    group: '存储层',
    note: '零部署嵌入式单文件数据库',
    icon: 'sqlite',
    section: '数据库与存储',
  },
  {
    id: 'q-duckdb',
    title: 'DuckDB 分析库',
    group: '数据层',
    note: '本地列式 OLAP 与 Parquet/CSV 查询',
    icon: 'duckdb',
    section: '数据库与存储',
  },
  {
    id: 'q-mongo',
    title: 'MongoDB 文档库',
    group: '存储层',
    note: '灵活 Schema JSON/BSON 文档存储',
    icon: 'mongodb',
    section: '数据库与存储',
  },
  {
    id: 'q-ck',
    title: 'ClickHouse 分析库',
    group: '观测层',
    note: '亿级实时聚合与指标大盘',
    icon: 'clickhouse',
    section: '数据库与存储',
  },
  {
    id: 'q-es',
    title: 'Elasticsearch 检索',
    group: '存储层',
    note: '倒排分词、多维过滤与聚合搜索',
    icon: 'elasticsearch',
    section: '数据库与存储',
  },
  {
    id: 'q-vec',
    title: '向量数据库',
    group: '存储层',
    note: 'Embedding 语义检索与 RAG 召回',
    icon: 'vectordb',
    section: '数据库与存储',
  },
  {
    id: 'q-mq',
    title: 'MQ 消息队列',
    group: '中间件',
    note: '异步事件解耦、削峰填谷与重试',
    icon: 'mq',
    section: '服务与架构',
  },
  {
    id: 'q-gw',
    title: 'API 网关',
    group: '接入层',
    note: '统一路由、鉴权、限流与熔断',
    icon: 'gateway',
    section: '服务与架构',
  },
  {
    id: 'q-svc',
    title: '核心业务服务',
    group: '应用层',
    note: '领域服务编排与接口契约',
    icon: 'service',
    section: '服务与架构',
  },
  {
    id: 'q-web',
    title: 'Web 前端页面',
    group: '前端层',
    note: 'React / TypeScript 交互界面',
    icon: 'react',
    section: '服务与架构',
  },
  {
    id: 'q-ml',
    title: '模型训练流水线',
    group: '算法层',
    note: '特征工程、训练与评估推理',
    icon: 'ml',
    section: '服务与架构',
  },
  {
    id: 'q-py',
    title: 'Python 模块',
    group: 'Python',
    note: '数据处理或后端业务逻辑',
    icon: 'python',
    section: '语言与交付',
  },
  {
    id: 'q-ts',
    title: 'TypeScript 模块',
    group: 'TypeScript',
    note: '强类型前端或全栈模块',
    icon: 'typescript',
    section: '语言与交付',
  },
  {
    id: 'q-rust',
    title: 'Rust 高性能引擎',
    group: 'Rust',
    note: '零成本抽象核心计算或 CLI',
    icon: 'rust',
    section: '语言与交付',
  },
  {
    id: 'q-r',
    title: 'R 统计分析脚本',
    group: 'R',
    note: '向量、DataFrame、dplyr 管道与统计建模',
    icon: 'r',
    section: '语言与交付',
  },
  {
    id: 'q-docker',
    title: 'Docker 部署容器',
    group: '工程交付',
    note: '镜像构建、编排与环境隔离',
    icon: 'docker',
    section: '语言与交付',
  },
  {
    id: 'q-test',
    title: '测试与质量门禁',
    group: '工程交付',
    note: '单元测试、压测与回归验证',
    icon: 'testing',
    section: '语言与交付',
  },
  {
    id: 'q-gate',
    title: '数字逻辑门',
    group: '数字逻辑层',
    note: 'AND / OR / XOR / 全加器 / D 触发器组合与时序逻辑',
    icon: 'logic-gate',
    section: '408 硬件与网络',
  },
  {
    id: 'q-alu',
    title: 'ALU 运算器',
    group: 'CPU 数据通路',
    note: '补码加减、移位、Booth 乘与 OF/CF/SF/ZF 标志位',
    icon: 'alu',
    section: '408 硬件与网络',
  },
  {
    id: 'q-cpu',
    title: '5 级流水线 CPU',
    group: 'CPU 数据通路',
    note: 'IF / ID / EX / MEM / WB 流水段、旁路转发与分支预测',
    icon: 'cpu',
    section: '408 硬件与网络',
  },
  {
    id: 'q-cache',
    title: 'L1 / L2 Cache',
    group: '存储层次',
    note: '组相联映射、Tag/Index/Offset 切分、LRU 与写回脏位',
    icon: 'cache',
    section: '408 硬件与网络',
  },
  {
    id: 'q-ram',
    title: '主存 RAM & 总线',
    group: '存储层次',
    note: 'DRAM 主存、多体交叉访问与地址/数据/控制总线',
    icon: 'memory',
    section: '408 硬件与网络',
  },
  {
    id: 'q-router',
    title: '三层路由器',
    group: '网络层',
    note: 'CIDR 最长前缀匹配、ARP、RIP/OSPF 路由表与 IPv4 分片',
    icon: 'router',
    section: '408 硬件与网络',
  },
  {
    id: 'q-switch',
    title: '二层交换机',
    group: '数据链路层',
    note: 'MAC 地址自学习转发表、帧过滤与 VLAN 隔离',
    icon: 'switch',
    section: '408 硬件与网络',
  },
  {
    id: 'q-tcp',
    title: 'TCP / IP 协议栈',
    group: '传输层',
    note: '三次握手、滑动窗口可靠传输与 Reno 拥塞控制',
    icon: 'packet',
    section: '408 硬件与网络',
  },
  {
    id: 'q-sched',
    title: 'OS 进程调度器',
    group: '内核层',
    note: 'FCFS / SJF / RR / MLFQ 调度与 PV 信号量同步',
    icon: 'scheduler',
    section: '408 硬件与网络',
  },
  {
    id: 'q-mmu',
    title: 'MMU 与多级页表',
    group: '内核层',
    note: '虚拟地址变换、TLB 快表与 LRU/Clock 页面置换',
    icon: 'mmu',
    section: '408 硬件与网络',
  },
];

export const PICKER_ICON_GROUPS: ReadonlyArray<{
  label: string;
  ids: ReadonlyArray<string>;
}> = [
  {
    label: '脚本逻辑块',
    ids: ['datatype', 'operator', 'branch', 'loop', 'func', 'struct'],
  },
  {
    label: '数据库与存储',
    ids: [
      'postgresql',
      'mysql',
      'sqlite',
      'duckdb',
      'redis',
      'mongodb',
      'clickhouse',
      'elasticsearch',
      'vectordb',
      'sql',
      'storage',
    ],
  },
  {
    label: '编程语言',
    ids: [
      'python',
      'typescript',
      'javascript',
      'java',
      'c',
      'cpp',
      'rust',
      'go',
      'csharp',
      'kotlin',
      'swift',
      'r',
    ],
  },
  {
    label: '架构、中间件与交付',
    ids: [
      'gateway',
      'cdn',
      'service',
      'mq',
      'react',
      'vue',
      'docker',
      'git',
      'ml',
      'analytics',
      'commerce',
      'testing',
    ],
  },
  {
    label: '408 硬件、网络与内核',
    ids: [
      'logic-gate',
      'alu',
      'register',
      'cpu',
      'cache',
      'memory',
      'bus',
      'router',
      'switch',
      'firewall',
      'packet',
      'dns',
      'scheduler',
      'mmu',
      'semaphore',
      'inode',
    ],
  },
];

function iconIdFromFilePath(path: string): string | null {
  const lower = path.trim().toLowerCase();
  if (!lower) return null;
  if (lower.endsWith('dockerfile') || lower.includes('docker-compose')) {
    return 'docker';
  }
  const ext = lower.includes('.') ? (lower.split('.').pop() ?? '') : '';
  switch (ext) {
    case 'py':
    case 'pyw':
      return 'python';
    case 'ipynb':
      return 'jupyter';
    case 'tsx':
    case 'jsx':
      return 'react';
    case 'ts':
    case 'mts':
      return 'typescript';
    case 'js':
    case 'mjs':
    case 'cjs':
      return 'javascript';
    case 'vue':
      return 'vue';
    case 'svelte':
      return 'svelte';
    case 'html':
    case 'htm':
      return 'html';
    case 'java':
      return 'java';
    case 'c':
    case 'h':
      return 'c';
    case 'cpp':
    case 'cc':
    case 'cxx':
    case 'hpp':
      return 'cpp';
    case 'rs':
      return 'rust';
    case 'go':
      return 'go';
    case 'cs':
      return 'csharp';
    case 'kt':
    case 'kts':
      return 'kotlin';
    case 'swift':
      return 'swift';
    case 'r':
      return 'r';
    case 'php':
      return 'php';
    case 'rb':
      return 'ruby';
    case 'lua':
      return 'lua';
    case 'zig':
      return 'zig';
    case 'sql':
      return 'sql';
    case 'db':
    case 'sqlite':
    case 'sqlite3':
      return 'sqlite';
    case 'duckdb':
      return 'duckdb';
    case 'csv':
    case 'parquet':
    case 'tsv':
      return 'storage';
    default:
      return null;
  }
}

const KEYWORD_RULES: ReadonlyArray<[RegExp, string]> = [
  // Fine-grained script logic blocks (match explicit syntax titles before generic language)
  [
    /数据类型|基础类型|变量与常量|集合.*容器|向量\s*\(|因子与列表|数据框|tibble|列类型与约束|标量.*元组/i,
    'datatype',
  ],
  [
    /运算符|表达式|推导式|解构.*展开|可选链|管道\s*\(\|>|位运算|三元/i,
    'operator',
  ],
  [
    /条件分支|分支\s*if|if\s*\/\s*elif|if\s*\/\s*else|switch|模式匹配|case\s+when|异常处理|trycatch/i,
    'branch',
  ],
  [
    /循环|for\s*\/|for\s+循环|while|遍历数组|迭代器|apply\s*\/\s*lapply|递归\s*cte/i,
    'loop',
  ],
  [
    /函数定义|函数与|闭包|lambda|箭头函数|匿名函数|泛型函数|静态泛型方法|装饰器|异步函数|标量与聚合函数/i,
    'func',
  ],
  [
    /定义类|结构体|数据记录|r6\s*封装类|s3\s*泛型|dataclass|构造函数|抽象类|protocol|trait\s*接口|类型与接口|类与构造器|类与方法/i,
    'struct',
  ],

  // 408 Computer Organization, Networks & OS Kernel
  [
    /逻辑门|与门|或门|非门|异或门|半加器|全加器|触发器|\bflip.?flop\b|\bmux\b/i,
    'logic-gate',
  ],
  [/\balu\b|运算器|补码|booth|ieee\s*754|浮点运算/i, 'alu'],
  [/寄存器|register\s*file|指令寄存器|\bpc\b.*计数器/i, 'register'],
  [
    /\bcpu\b|处理器|流水线|数据通路|控制器|微程序|指令译码|riscv|rv32|汇编/i,
    'cpu',
  ],
  [/\bcache\b|高速缓存|组相联|直接映射|全相联/i, 'cache'],
  [/主存|\bram\b|\bdram\b|\bsram\b|内存条|多体交叉/i, 'memory'],
  [/系统总线|地址总线|数据总线|控制总线|\bdma\b|中断控制/i, 'bus'],
  [
    /路由器|\brouter\b|\bospf\b|\brip\b|\bbgp\b|\bcidr\b|子网划分|\bnat\b/i,
    'router',
  ],
  [/交换机|\bswitch\b|\bvlan\b|\bmac\b.*转发|链路层|csma/i, 'switch'],
  [/防火墙|\bfirewall\b|\bwaf\b|安全组|包过滤/i, 'firewall'],
  [
    /\btcp\b|\budp\b|滑动窗口|拥塞控制|三次握手|报文|封包|\barp\b|\bicmp\b/i,
    'packet',
  ],
  [/\bdns\b|域名解析|\bdhcp\b/i, 'dns'],
  [/进程调度|线程调度|\bmlfq\b|时间片轮转|pcb|进程控制/i, 'scheduler'],
  [/\bmmu\b|\btlb\b|页表|虚拟内存|页面置换|缺页中断/i, 'mmu'],
  [
    /信号量|互斥锁|pv\s*操作|死锁|银行家算法|管程|semaphore|mutex/i,
    'semaphore',
  ],
  [/\binode\b|文件系统|磁盘调度|移臂|索引节点/i, 'inode'],

  // Specific Databases & Search (highest infra specificity)
  [/postgresql|\bpostgres\b|\bpg\b/i, 'postgresql'],
  [/mysql|mariadb/i, 'mysql'],
  [/sqlite/i, 'sqlite'],
  [/duckdb/i, 'duckdb'],
  [/redis|热点缓存|布隆过滤器/i, 'redis'],
  [/mongodb|\bmongo\b/i, 'mongodb'],
  [/clickhouse/i, 'clickhouse'],
  [/elasticsearch|\bes\b|倒排|搜索.*推荐|搜索引擎/i, 'elasticsearch'],
  [/向量数据|vector\s*db|pgvector|milvus|qdrant|embedding/i, 'vectordb'],
  [/\bsql\b|关系型数据库|事务.*写入|建表|索引优化|窗口函数/i, 'sql'],

  // Middleware, Infra & Cloud
  [/kafka|rabbitmq|rocketmq|\bmq\b|消息队列|消息总线|事件驱动|延迟队列/i, 'mq'],
  [/docker|容器|kubernetes|\bk8s\b/i, 'docker'],
  [/\bcdn\b|边缘缓存/i, 'cdn'],
  [/网关|gateway|限流|熔断|鉴权|路由|jwt|中间件/i, 'gateway'],
  [/\bgit\b|ci\/cd|流水线/i, 'git'],

  // Frontend frameworks
  [/\breact\b|nextjs|next\.js/i, 'react'],
  [/\bvue\b|nuxt/i, 'vue'],
  [/\bsvelte\b/i, 'svelte'],
  [/html|css|前端|web\s*\/|小程序/i, 'react'],
  [/node\.?js|express|nestjs/i, 'nodejs'],

  // Languages (explicit mentions)
  [
    /\bpython\b|fastapi|pandas|polars|pytorch|scikit|dataclass|__init__/i,
    'python',
  ],
  [/\btypescript\b|\bts\b/i, 'typescript'],
  [/\bjavascript\b|\bjs\b/i, 'javascript'],
  [/\bjava\b|spring\s*boot|jvm/i, 'java'],
  [/\brust\b|tokio|cargo/i, 'rust'],
  [/\bc\+\+|\bcpp\b/i, 'cpp'],
  [/\bc#\b|csharp|\.net/i, 'csharp'],
  [/\bkotlin\b/i, 'kotlin'],
  [/\bswift\b/i, 'swift'],
  [/\bgolang\b|\bgo\b/i, 'go'],
  [
    /\br\s*语言\b|\btidyverse\b|\bggplot|\bdplyr\b|\br6class\b|\btestthat\b|(?:^|\s)r(?:\s|$)/i,
    'r',
  ],
  [/\bphp\b|laravel/i, 'php'],
  [/\bruby\b|rails/i, 'ruby'],
  [/\blua\b/i, 'lua'],
  [/\bzig\b/i, 'zig'],
  [/\bjupyter\b|ipynb/i, 'jupyter'],
  [/^c$|\bc\s*语言/i, 'c'],

  // Domain & Architecture roles
  [/可视化|大盘|图表|plotly|echarts|matplotlib|报表|经营/i, 'analytics'],
  [/模型训练|模型评估|特征工程|机器学习|深度学习|预测服务|算法层|推理/i, 'ml'],
  [
    /csv|数据清洗|数据源|模型文件|对象存储|仓储|文件操作|存储层|数据库/i,
    'storage',
  ],
  [/支付|订单|库存|商品|购物车|营销|计价|履约|清结算|对账/i, 'commerce'],
  [/测试|压测|监控|日志|性能分析|工程交付|验证/i, 'testing'],
  [/服务|后端|查询|通知|售后|微服务|api|控制器|repository/i, 'service'],
];

const LANGUAGE_ONLY_RULES: ReadonlyArray<[RegExp, string]> = [
  [
    /\bpython\b|fastapi|pandas|polars|pytorch|scikit|dataclass|__init__/i,
    'python',
  ],
  [/\btypescript\b|\btsx?\b/i, 'typescript'],
  [/\bjavascript\b|\bjsx?\b/i, 'javascript'],
  [/\bjava\b|spring\s*boot|jvm/i, 'java'],
  [/\brust\b|tokio|cargo/i, 'rust'],
  [/\bc\+\+|\bcpp\b/i, 'cpp'],
  [/\bc#\b|csharp|\.net/i, 'csharp'],
  [/\bkotlin\b/i, 'kotlin'],
  [/\bswift\b/i, 'swift'],
  [/\bgolang\b|(?:^|\s)go(?:\s|$)/i, 'go'],
  [
    /\br\s*语言\b|\btidyverse\b|\bggplot|\bdplyr\b|\br6class\b|\btestthat\b|(?:^|\s)r(?:\s|$)/i,
    'r',
  ],
  [/\bphp\b|laravel/i, 'php'],
  [/\bruby\b|rails/i, 'ruby'],
  [/\blua\b/i, 'lua'],
  [/\bzig\b/i, 'zig'],
  [/\bsql\b/i, 'sql'],
  [/(?:^|\s)c(?:\s|$)|\bc\s*语言/i, 'c'],
];

/**
 * Resolves the programming language badge icon for a canvas card (e.g. Python, Rust, R, TS, SQL),
 * independent of its primary construct icon (struct, branch, loop, datatype, etc.).
 */
export function resolveStudioNodeLanguageIcon(input: {
  path?: string;
  templates?: readonly string[];
  title?: string;
  group?: string;
  note?: string;
}): StudioIconMeta | null {
  const isLangOrSql = (id: string | null): StudioIconMeta | null => {
    if (!id) return null;
    const meta = ICON_MAP.get(id);
    if (!meta) return null;
    return meta.category === 'language' || meta.id === 'sql' ? meta : null;
  };

  if (input.path) {
    const extId = iconIdFromFilePath(input.path);
    const meta = isLangOrSql(extId);
    if (meta) return meta;
    // TSX/JSX/Vue/Svelte still carry TS/JS semantics
    if (extId === 'react') {
      return isLangOrSql(
        input.path.toLowerCase().endsWith('.tsx') ? 'typescript' : 'javascript',
      );
    }
  }

  if (input.templates?.length) {
    const langPrefix = input.templates[0].split('/')[0]?.toLowerCase() ?? null;
    const meta = isLangOrSql(langPrefix);
    if (meta) return meta;
  }

  const groupText = (input.group ?? '').trim();
  if (groupText) {
    for (const [pattern, iconId] of LANGUAGE_ONLY_RULES) {
      if (pattern.test(groupText)) return isLangOrSql(iconId);
    }
  }

  const titleText = (input.title ?? '').trim();
  if (titleText) {
    for (const [pattern, iconId] of LANGUAGE_ONLY_RULES) {
      if (pattern.test(titleText)) return isLangOrSql(iconId);
    }
  }

  return null;
}

export function resolveStudioNodeIcon(input: {
  icon?: string;
  path?: string;
  templates?: readonly string[];
  title?: string;
  group?: string;
  note?: string;
}): StudioIconMeta {
  // 1. Explicit user-chosen icon
  if (input.icon && ICON_MAP.has(input.icon)) {
    return ICON_MAP.get(input.icon)!;
  }

  // 2. Bound source file path
  if (input.path) {
    const fromPath = iconIdFromFilePath(input.path);
    if (fromPath && ICON_MAP.has(fromPath)) {
      return ICON_MAP.get(fromPath)!;
    }
  }

  // 3. Primary keywords in title + group first (keeps specific DB/infra badges accurate even when attached to SQL/Java templates)
  const primaryText = `${input.title ?? ''} ${input.group ?? ''}`.trim();
  if (primaryText) {
    for (const [pattern, iconId] of KEYWORD_RULES) {
      if (pattern.test(primaryText)) {
        return ICON_MAP.get(iconId) ?? DEFAULT_META;
      }
    }
  }

  // 4. Linked code template language prefix (e.g. "python/定义类" -> python)
  if (input.templates?.length) {
    const langPrefix = input.templates[0].split('/')[0]?.toLowerCase();
    if (langPrefix && ICON_MAP.has(langPrefix)) {
      return ICON_MAP.get(langPrefix)!;
    }
  }

  // 5. Fallback scan including note/description
  const noteText = (input.note ?? '').trim();
  if (noteText) {
    for (const [pattern, iconId] of KEYWORD_RULES) {
      if (pattern.test(noteText)) {
        return ICON_MAP.get(iconId) ?? DEFAULT_META;
      }
    }
  }

  return DEFAULT_META;
}

/** Crisp custom multi-tone brand SVGs for databases, caches, queues & architecture emblems */
function BrandVectorIcon({ id, size }: { id: string; size: number }) {
  switch (id) {
    case 'datatype':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M6.8 4.4c-1.4 0-2 .8-2 2v1.9c0 .9-.5 1.4-1.4 1.7.9.3 1.4.8 1.4 1.7v1.9c0 1.2.6 2 2 2"
            stroke="#6366f1"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M13.2 4.4c1.4 0 2 .8 2 2v1.9c0 .9.5 1.4 1.4 1.7-.9.3-1.4.8-1.4 1.7v1.9c0 1.2-.6 2-2 2"
            stroke="#6366f1"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="8.2" cy="10" r="1.15" fill="#818cf8" />
          <circle cx="11.8" cy="10" r="1.15" fill="#818cf8" />
        </svg>
      );
    case 'operator':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M4.2 6.8h4.2M6.3 4.7v4.2"
            stroke="#0ea5e9"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M11.6 6.8h4.2"
            stroke="#38bdf8"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M4.6 15.2l3.4-3.4"
            stroke="#38bdf8"
            strokeWidth="1.55"
            strokeLinecap="round"
          />
          <path
            d="M11.6 12.2h4.2M11.6 15h4.2"
            stroke="#0ea5e9"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'branch':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="5.4"
            cy="4.8"
            r="1.7"
            fill="#f59e0b"
            fillOpacity="0.22"
            stroke="#f59e0b"
            strokeWidth="1.45"
          />
          <circle
            cx="5.4"
            cy="15.2"
            r="1.7"
            fill="#f59e0b"
            fillOpacity="0.22"
            stroke="#f59e0b"
            strokeWidth="1.45"
          />
          <circle
            cx="14.6"
            cy="8.2"
            r="1.7"
            fill="#fbbf24"
            fillOpacity="0.22"
            stroke="#f59e0b"
            strokeWidth="1.45"
          />
          <path
            d="M5.4 6.5v7M14.6 9.9c0 2.6-2 3.8-7.5 3.8"
            stroke="#f59e0b"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'loop':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M13.8 4.2l2.2 2.2-2.2 2.2"
            stroke="#10b981"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M4.2 9.4V7.8a1.4 1.4 0 0 1 1.4-1.4H16"
            stroke="#10b981"
            strokeWidth="1.55"
            strokeLinecap="round"
          />
          <path
            d="M6.2 15.8L4 13.6l2.2-2.2"
            stroke="#34d399"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M15.8 10.6v1.6a1.4 1.4 0 0 1-1.4 1.4H4"
            stroke="#34d399"
            strokeWidth="1.55"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'func':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M11.6 3.8c-1.7 0-2.4 1-2.7 2.8l-1.1 6.8c-.2 1.5-.9 2.3-2.3 2.3"
            stroke="#8b5cf6"
            strokeWidth="1.65"
            strokeLinecap="round"
          />
          <path
            d="M5.4 9.2h5.2"
            stroke="#8b5cf6"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M12.4 11.4l3 3M15.4 11.4l-3 3"
            stroke="#a78bfa"
            strokeWidth="1.55"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'struct':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3.2"
            y="3.4"
            width="13.6"
            height="13.2"
            rx="2.2"
            fill="#ec4899"
            fillOpacity="0.14"
            stroke="#ec4899"
            strokeWidth="1.45"
          />
          <path d="M3.2 7.8h13.6" stroke="#ec4899" strokeWidth="1.35" />
          <path
            d="M6 10.8h8M6 13.6h5.2"
            stroke="#f472b6"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'postgresql':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <ellipse
            cx="10"
            cy="5.2"
            rx="6.2"
            ry="2.5"
            fill="#3b82f6"
            fillOpacity="0.22"
            stroke="#3b82f6"
            strokeWidth="1.5"
          />
          <path
            d="M3.8 5.2v8.8c0 1.4 2.8 2.5 6.2 2.5s6.2-1.1 6.2-2.5V5.2"
            stroke="#3b82f6"
            strokeWidth="1.5"
          />
          <path
            d="M3.8 9.6c0 1.4 2.8 2.5 6.2 2.5s6.2-1.1 6.2-2.5"
            stroke="#60a5fa"
            strokeWidth="1.35"
          />
          <circle cx="13.8" cy="14.2" r="2.2" fill="#2563eb" />
          <path
            d="M13.1 14.2h1.4M13.8 13.5v1.4"
            stroke="#fff"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'mysql':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <ellipse
            cx="10"
            cy="5.2"
            rx="6.2"
            ry="2.4"
            fill="#0891b2"
            fillOpacity="0.2"
            stroke="#0891b2"
            strokeWidth="1.5"
          />
          <path
            d="M3.8 5.2v9.2c0 1.3 2.8 2.4 6.2 2.4s6.2-1.1 6.2-2.4V5.2"
            stroke="#0891b2"
            strokeWidth="1.5"
          />
          <path
            d="M6.6 10.6c1.1-1.6 3.5-2.1 5.4-.9 1 .6 1.5 1.4 1.8 2.3"
            stroke="#f59e0b"
            strokeWidth="1.65"
            strokeLinecap="round"
          />
          <circle cx="11.2" cy="9.9" r="0.8" fill="#f59e0b" />
        </svg>
      );
    case 'sqlite':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3.2"
            y="3.2"
            width="13.6"
            height="13.6"
            rx="3.2"
            fill="#0ea5e9"
            fillOpacity="0.16"
            stroke="#0284c7"
            strokeWidth="1.45"
          />
          <path
            d="M13.6 5.8c-2.6.8-4.7 3-5.8 6l-.8 2.4 2.4-.9c2.5-1 4.2-3.4 4.2-7.5Z"
            fill="#38bdf8"
            fillOpacity="0.45"
            stroke="#0284c7"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M7 14.2 12.2 8.6"
            stroke="#0369a1"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'duckdb':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="10"
            cy="10"
            r="7.4"
            fill="#facc15"
            fillOpacity="0.22"
            stroke="#eab308"
            strokeWidth="1.5"
          />
          <circle cx="8.6" cy="10" r="3.4" fill="#eab308" />
          <rect
            x="12.6"
            y="8.7"
            width="3.2"
            height="2.6"
            rx="1.3"
            fill="#eab308"
          />
        </svg>
      );
    case 'redis':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M10 3.2 16.6 6.6 10 10 3.4 6.6 10 3.2Z"
            fill="#ef4444"
            fillOpacity="0.28"
            stroke="#ef4444"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d="M3.4 10.1 10 13.5l6.6-3.4"
            stroke="#ef4444"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M3.4 13.4 10 16.8l6.6-3.4"
            stroke="#dc2626"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="10" cy="6.6" r="1.2" fill="#ef4444" />
        </svg>
      );
    case 'mongodb':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M10 2.6c3.2 2.8 4.8 5.8 4.8 8.7 0 2.7-1.7 4.7-4.8 5.6-3.1-.9-4.8-2.9-4.8-5.6 0-2.9 1.6-5.9 4.8-8.7Z"
            fill="#10b981"
            fillOpacity="0.26"
            stroke="#10b981"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="M10 6.2v11.2"
            stroke="#059669"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'clickhouse':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3"
            y="4.2"
            width="2.5"
            height="9.4"
            rx="0.7"
            fill="#ef4444"
          />
          <rect
            x="3"
            y="13.6"
            width="2.5"
            height="2.4"
            rx="0.6"
            fill="#eab308"
          />
          <rect
            x="7"
            y="4.2"
            width="2.5"
            height="11.8"
            rx="0.7"
            fill="#eab308"
          />
          <rect
            x="11"
            y="4.2"
            width="2.5"
            height="11.8"
            rx="0.7"
            fill="#eab308"
          />
          <rect x="15" y="8" width="2.4" height="4.2" rx="0.7" fill="#eab308" />
        </svg>
      );
    case 'elasticsearch':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="9.4"
            cy="9.4"
            r="5.6"
            fill="#06b6d4"
            fillOpacity="0.16"
            stroke="#06b6d4"
            strokeWidth="1.5"
          />
          <path
            d="M5.4 8.2h6.8"
            stroke="#f59e0b"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path
            d="M5.6 11h5.8"
            stroke="#10b981"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path
            d="m13.6 13.6 3.1 3.1"
            stroke="#06b6d4"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'vectordb':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M10 3.2 16.2 6.8v6.4L10 16.8l-6.2-3.6V6.8L10 3.2Z"
            fill="#8b5cf6"
            fillOpacity="0.16"
            stroke="#8b5cf6"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d="M10 10 15.2 7.2M10 10 4.8 7.2M10 10v5.8"
            stroke="#a78bfa"
            strokeWidth="1.25"
          />
          <circle cx="10" cy="10" r="1.6" fill="#8b5cf6" />
          <circle cx="10" cy="3.5" r="1.2" fill="#c4b5fd" />
        </svg>
      );
    case 'storage':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3.2"
            y="4"
            width="13.6"
            height="12"
            rx="2"
            fill="#f59e0b"
            fillOpacity="0.16"
            stroke="#d97706"
            strokeWidth="1.45"
          />
          <path
            d="M3.2 8.2h13.6M8.2 8.2V16"
            stroke="#d97706"
            strokeWidth="1.35"
          />
          <path
            d="M5.6 6.1h3.2"
            stroke="#f59e0b"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'mq':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="5.2"
            cy="10"
            r="2.2"
            fill="#f97316"
            fillOpacity="0.25"
            stroke="#f97316"
            strokeWidth="1.45"
          />
          <circle
            cx="14.8"
            cy="5.4"
            r="2"
            fill="#fb923c"
            fillOpacity="0.25"
            stroke="#f97316"
            strokeWidth="1.4"
          />
          <circle
            cx="14.8"
            cy="14.6"
            r="2"
            fill="#fb923c"
            fillOpacity="0.25"
            stroke="#f97316"
            strokeWidth="1.4"
          />
          <path
            d="M7.3 9.1 12.9 6.3M7.3 10.9l5.6 2.8"
            stroke="#f97316"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'gateway':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M10 2.8 16.4 6.2v7.6L10 17.2l-6.4-3.4V6.2L10 2.8Z"
            fill="#0ea5e9"
            fillOpacity="0.16"
            stroke="#0ea5e9"
            strokeWidth="1.45"
            strokeLinejoin="round"
          />
          <path
            d="M6.4 10h7.2M11.2 7.6 13.6 10l-2.4 2.4"
            stroke="#38bdf8"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'cdn':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="10"
            cy="10"
            r="6.6"
            fill="#14b8a6"
            fillOpacity="0.16"
            stroke="#14b8a6"
            strokeWidth="1.45"
          />
          <path
            d="M3.6 10h12.8M10 3.4c2 2.2 2 11 0 13.2M10 3.4c-2 2.2-2 11 0 13.2"
            stroke="#2dd4bf"
            strokeWidth="1.2"
          />
        </svg>
      );
    case 'service':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3.2"
            y="3.8"
            width="13.6"
            height="5"
            rx="1.4"
            fill="#6366f1"
            fillOpacity="0.2"
            stroke="#6366f1"
            strokeWidth="1.45"
          />
          <rect
            x="3.2"
            y="11.2"
            width="13.6"
            height="5"
            rx="1.4"
            fill="#6366f1"
            fillOpacity="0.12"
            stroke="#6366f1"
            strokeWidth="1.45"
          />
          <circle cx="6.2" cy="6.3" r="0.9" fill="#818cf8" />
          <circle cx="6.2" cy="13.7" r="0.9" fill="#818cf8" />
          <path
            d="M9.5 6.3h4.2M9.5 13.7h4.2"
            stroke="#818cf8"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'ml':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="4.8" cy="6.2" r="1.7" fill="#a78bfa" />
          <circle cx="4.8" cy="13.8" r="1.7" fill="#a78bfa" />
          <circle cx="10" cy="10" r="2" fill="#8b5cf6" />
          <circle cx="15.4" cy="6.2" r="1.7" fill="#c084fc" />
          <circle cx="15.4" cy="13.8" r="1.7" fill="#c084fc" />
          <path
            d="M6.3 7.2 8.4 8.8M6.3 12.8l2.1-1.6M11.7 8.8l2.2-1.6M11.7 11.2l2.2 1.6"
            stroke="#8b5cf6"
            strokeWidth="1.3"
          />
        </svg>
      );
    case 'analytics':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3.4"
            y="11.2"
            width="2.8"
            height="5.2"
            rx="0.8"
            fill="#06b6d4"
            fillOpacity="0.45"
            stroke="#06b6d4"
            strokeWidth="1.2"
          />
          <rect
            x="8.6"
            y="8.2"
            width="2.8"
            height="8.2"
            rx="0.8"
            fill="#22d3ee"
            fillOpacity="0.45"
            stroke="#06b6d4"
            strokeWidth="1.2"
          />
          <rect
            x="13.8"
            y="4.6"
            width="2.8"
            height="11.8"
            rx="0.8"
            fill="#06b6d4"
            fillOpacity="0.7"
            stroke="#06b6d4"
            strokeWidth="1.2"
          />
        </svg>
      );
    case 'commerce':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3.2"
            y="4.6"
            width="13.6"
            height="10.8"
            rx="2.2"
            fill="#10b981"
            fillOpacity="0.16"
            stroke="#10b981"
            strokeWidth="1.45"
          />
          <path
            d="M3.2 8.4h13.6M6.4 12.2h3.4"
            stroke="#34d399"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
          <circle cx="13.6" cy="12.2" r="1.2" fill="#10b981" />
        </svg>
      );
    case 'testing':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M10 2.8 16 5.2v4.6c0 3.6-2.5 6-6 7.2-3.5-1.2-6-3.6-6-7.2V5.2L10 2.8Z"
            fill="#22c55e"
            fillOpacity="0.18"
            stroke="#22c55e"
            strokeWidth="1.45"
            strokeLinejoin="round"
          />
          <path
            d="m7.2 10.1 1.9 1.9 3.8-4"
            stroke="#4ade80"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'logic-gate':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M2.5 7.2h3.3M2.5 12.8h3.3M14.4 10h3.1"
            stroke="#10b981"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M5.8 5.2h4.2a4.8 4.8 0 0 1 0 9.6H5.8V5.2Z"
            fill="#10b981"
            fillOpacity="0.18"
            stroke="#10b981"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'alu':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M4.2 3.4 15.8 6.4v7.2L4.2 16.6v-4.4L7.2 10 4.2 7.8V3.4Z"
            fill="#f59e0b"
            fillOpacity="0.18"
            stroke="#f59e0b"
            strokeWidth="1.45"
            strokeLinejoin="round"
          />
          <path
            d="M9.6 10h3.2M11.2 8.4v3.2"
            stroke="#f59e0b"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'register':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3"
            y="4"
            width="14"
            height="12"
            rx="2"
            fill="#8b5cf6"
            fillOpacity="0.14"
            stroke="#8b5cf6"
            strokeWidth="1.45"
          />
          <path
            d="M3 8h14M3 12h14M7.8 4v12"
            stroke="#8b5cf6"
            strokeWidth="1.25"
          />
        </svg>
      );
    case 'cpu':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="5"
            y="5"
            width="10"
            height="10"
            rx="1.8"
            fill="#3b82f6"
            fillOpacity="0.18"
            stroke="#3b82f6"
            strokeWidth="1.45"
          />
          <rect
            x="7.8"
            y="7.8"
            width="4.4"
            height="4.4"
            rx="0.8"
            fill="#3b82f6"
          />
          <path
            d="M7.5 2.4V5M12.5 2.4V5M7.5 15v2.6M12.5 15v2.6M2.4 7.5H5M2.4 12.5H5M15 7.5h2.6M15 12.5h2.6"
            stroke="#60a5fa"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'cache':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3.2"
            y="3.6"
            width="13.6"
            height="12.8"
            rx="2"
            fill="#0ea5e9"
            fillOpacity="0.14"
            stroke="#0ea5e9"
            strokeWidth="1.45"
          />
          <path d="M11 6 7.8 10.4h2.8L9 14l3.6-4.6H9.8L11 6Z" fill="#0ea5e9" />
        </svg>
      );
    case 'memory':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2.8"
            y="5.6"
            width="14.4"
            height="7.6"
            rx="1.5"
            fill="#06b6d4"
            fillOpacity="0.16"
            stroke="#06b6d4"
            strokeWidth="1.45"
          />
          <rect
            x="5.4"
            y="7.8"
            width="2.4"
            height="3.2"
            rx="0.4"
            fill="#06b6d4"
          />
          <rect
            x="8.8"
            y="7.8"
            width="2.4"
            height="3.2"
            rx="0.4"
            fill="#06b6d4"
          />
          <rect
            x="12.2"
            y="7.8"
            width="2.4"
            height="3.2"
            rx="0.4"
            fill="#06b6d4"
          />
          <path
            d="M5.5 13.4v2.4M8.5 13.4v2.4M11.5 13.4v2.4M14.5 13.4v2.4"
            stroke="#06b6d4"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'bus':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M3 6.2h14M3 10h14M3 13.8h14"
            stroke="#64748b"
            strokeWidth="1.55"
            strokeLinecap="round"
          />
          <path
            d="M14.8 4.2 17 6.2l-2.2 2M5.2 11.8 3 13.8l2.2 2"
            stroke="#94a3b8"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'router':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="10"
            cy="10"
            r="6.8"
            fill="#2563eb"
            fillOpacity="0.16"
            stroke="#2563eb"
            strokeWidth="1.45"
          />
          <path
            d="M6.4 10h7.2M10 6.4v7.2M12.2 8.2 14 10l-1.8 1.8M7.8 11.8 6 10l1.8-1.8"
            stroke="#3b82f6"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'switch':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="2.8"
            y="5.2"
            width="14.4"
            height="9.6"
            rx="2"
            fill="#0891b2"
            fillOpacity="0.16"
            stroke="#0891b2"
            strokeWidth="1.45"
          />
          <path
            d="M5.6 8.4h8.8M12.6 6.8l1.8 1.6-1.8 1.6M14.4 11.6H5.6M7.4 10l-1.8 1.6 1.8 1.6"
            stroke="#06b6d4"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'firewall':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3"
            y="4.2"
            width="14"
            height="11.6"
            rx="1.8"
            fill="#ef4444"
            fillOpacity="0.14"
            stroke="#ef4444"
            strokeWidth="1.45"
          />
          <path
            d="M3 8.1h14M3 12h14M8 4.2v3.9M12.5 8.1V12M8 12v3.8"
            stroke="#ef4444"
            strokeWidth="1.25"
          />
        </svg>
      );
    case 'packet':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3"
            y="5"
            width="14"
            height="10"
            rx="2"
            fill="#14b8a6"
            fillOpacity="0.16"
            stroke="#14b8a6"
            strokeWidth="1.45"
          />
          <path
            d="M3.5 6.4 10 10.8l6.5-4.4"
            stroke="#14b8a6"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'dns':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="10"
            cy="6.2"
            r="2.2"
            fill="#6366f1"
            fillOpacity="0.22"
            stroke="#6366f1"
            strokeWidth="1.4"
          />
          <circle
            cx="5.2"
            cy="14"
            r="2"
            fill="#6366f1"
            fillOpacity="0.22"
            stroke="#6366f1"
            strokeWidth="1.4"
          />
          <circle
            cx="14.8"
            cy="14"
            r="2"
            fill="#6366f1"
            fillOpacity="0.22"
            stroke="#6366f1"
            strokeWidth="1.4"
          />
          <path
            d="M8.8 8.2 6.2 12.1M11.2 8.2l2.6 3.9"
            stroke="#6366f1"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'scheduler':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect x="3" y="4.5" width="6.5" height="2.6" rx="1" fill="#ec4899" />
          <rect x="7" y="8.7" width="8.2" height="2.6" rx="1" fill="#f472b6" />
          <rect
            x="11.2"
            y="12.9"
            width="5.8"
            height="2.6"
            rx="1"
            fill="#ec4899"
            fillOpacity="0.7"
          />
        </svg>
      );
    case 'mmu':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3"
            y="4"
            width="5.5"
            height="12"
            rx="1.4"
            fill="#7c3aed"
            fillOpacity="0.16"
            stroke="#7c3aed"
            strokeWidth="1.4"
          />
          <rect
            x="11.5"
            y="4"
            width="5.5"
            height="12"
            rx="1.4"
            fill="#7c3aed"
            fillOpacity="0.16"
            stroke="#7c3aed"
            strokeWidth="1.4"
          />
          <path
            d="M8.5 7.5 11.5 12.5M8.5 12.5 11.5 7.5"
            stroke="#a78bfa"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'semaphore':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="4.4"
            y="9"
            width="11.2"
            height="7.6"
            rx="2"
            fill="#f97316"
            fillOpacity="0.18"
            stroke="#f97316"
            strokeWidth="1.45"
          />
          <path
            d="M6.8 9V6.8a3.2 3.2 0 1 1 6.4 0V9"
            stroke="#f97316"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
          <circle cx="10" cy="12.8" r="1.15" fill="#f97316" />
        </svg>
      );
    case 'inode':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3"
            y="4"
            width="5.2"
            height="5.2"
            rx="1"
            fill="#d97706"
            fillOpacity="0.22"
            stroke="#d97706"
            strokeWidth="1.4"
          />
          <rect
            x="11.8"
            y="3.5"
            width="5.2"
            height="3.6"
            rx="0.9"
            fill="#f59e0b"
            fillOpacity="0.2"
            stroke="#d97706"
            strokeWidth="1.3"
          />
          <rect
            x="11.8"
            y="8.4"
            width="5.2"
            height="3.6"
            rx="0.9"
            fill="#f59e0b"
            fillOpacity="0.2"
            stroke="#d97706"
            strokeWidth="1.3"
          />
          <rect
            x="11.8"
            y="13.3"
            width="5.2"
            height="3.6"
            rx="0.9"
            fill="#f59e0b"
            fillOpacity="0.2"
            stroke="#d97706"
            strokeWidth="1.3"
          />
          <path
            d="M8.2 6.6h3.6M8.2 7.4l3.6 2.8M6.6 9.2v5.9h5.2"
            stroke="#d97706"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    default:
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M10 3.2 16.2 6.6v6.8L10 16.8l-6.2-3.4V6.6L10 3.2Z"
            fill="#64748b"
            fillOpacity="0.16"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d="M3.8 6.6 10 10l6.2-3.4M10 10v6.8"
            stroke="currentColor"
            strokeWidth="1.3"
            opacity="0.7"
          />
        </svg>
      );
  }
}

export function StudioNodeIcon({
  iconId,
  size = 16,
  className,
}: {
  iconId: string;
  path?: string;
  size?: number;
  className?: string;
}) {
  const meta = getStudioIconMeta(iconId);
  if (meta.devFile) {
    return (
      <DevelopmentFileIcon
        name={meta.devFile}
        kind="file"
        size={size}
        className={className ? `es-brand-img ${className}` : 'es-brand-img'}
      />
    );
  }
  return (
    <span
      className={className ? `es-brand-svg ${className}` : 'es-brand-svg'}
      style={{ width: size, height: size }}
    >
      <BrandVectorIcon id={meta.id} size={size} />
    </span>
  );
}
