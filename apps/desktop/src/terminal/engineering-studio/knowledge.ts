import {
  blankPlan,
  newNode,
  type CodeLanguage,
  type EngineeringPlan,
} from './model';

export type Topic = {
  title: string;
  group: string;
  use: string;
  cost: string;
  example: string;
  principle?: string;
  pros?: string[];
  cons?: string[];
  deps?: string[];
  templateIds?: string[];
};

export interface LanguageComparisonRow {
  name: string;
  codeLang?: CodeLanguage;
  tier: 'deep' | 'reference';
  typing: string;
  runtime: string;
  concurrency: string;
  performance: string;
  ecosystem: string;
  deploy: string;
}

type Row =
  | [string, string, string, string]
  | [
      string,
      string,
      string,
      string,
      {
        principle?: string;
        pros?: string[];
        cons?: string[];
        deps?: string[];
        templateIds?: string[];
      },
    ];

function group(groupName: string, rows: Row[]): Topic[] {
  return rows.map((row) => {
    const [title, use, cost, example, extra] = row;
    return {
      title,
      group: groupName,
      use,
      cost,
      example,
      principle: extra?.principle,
      pros: extra?.pros,
      cons: extra?.cons,
      deps: extra?.deps,
      templateIds: extra?.templateIds,
    };
  });
}

export const languageMatrix: LanguageComparisonRow[] = [
  {
    name: 'Python',
    codeLang: 'python',
    tier: 'deep',
    typing: '动态 + 可选类型注解',
    runtime: 'CPython 解释执行',
    concurrency: 'asyncio / 多进程 / 扩展释放 GIL',
    performance: '中（数值计算靠 C/Rust 扩展）',
    ecosystem: 'AI、数据分析、脚本、FastAPI',
    deploy: 'uv / venv / Docker',
  },
  {
    name: 'TypeScript',
    codeLang: 'typescript',
    tier: 'deep',
    typing: '静态结构类型（编译期擦除）',
    runtime: 'V8 / 浏览器 / Node / Bun',
    concurrency: '事件循环 + Promise / Worker',
    performance: '高（JIT 优化）',
    ecosystem: 'React、前端工程、全栈 API',
    deploy: '静态产物 / Node / Edge',
  },
  {
    name: 'JavaScript',
    codeLang: 'javascript',
    tier: 'deep',
    typing: '动态弱类型',
    runtime: '浏览器 / Node / Deno',
    concurrency: '单线程事件循环 + 异步 I/O',
    performance: '高（JIT 优化）',
    ecosystem: 'Web 原生交互与 npm 生态',
    deploy: '浏览器直接运行 / Node',
  },
  {
    name: 'Java',
    codeLang: 'java',
    tier: 'deep',
    typing: '静态强类型',
    runtime: 'JVM（JIT + GC）',
    concurrency: '线程池 + 虚拟线程 (Loom)',
    performance: '高（长时吞吐强）',
    ecosystem: '企业后端、Spring、大数据',
    deploy: 'JAR / 容器 / GraalVM',
  },
  {
    name: 'C',
    codeLang: 'c',
    tier: 'deep',
    typing: '静态弱类型、贴近硬件',
    runtime: 'AOT 原生机器码',
    concurrency: 'POSIX 线程 / 原子操作',
    performance: '极高（零运行时抽象）',
    ecosystem: '嵌入式、内核、FFI 接口',
    deploy: '原生二进制 / 静态库',
  },
  {
    name: 'C++',
    codeLang: 'cpp',
    tier: 'deep',
    typing: '静态强类型 + 模板泛型',
    runtime: 'AOT 原生机器码',
    concurrency: 'std::thread / 协程 / SIMD',
    performance: '极高（零成本抽象）',
    ecosystem: '量化、图形引擎、数值计算',
    deploy: '原生二进制 / 共享库',
  },
  {
    name: 'Rust',
    codeLang: 'rust',
    tier: 'deep',
    typing: '静态强类型 + 所有权借用检查',
    runtime: 'AOT 原生机器码（无 GC）',
    concurrency: 'Send/Sync 无数据竞争 + Tokio',
    performance: '极高且内存安全',
    ecosystem: 'CLI、Tauri、高性能后端、WASM',
    deploy: '单文件原生二进制',
  },
  {
    name: 'SQL',
    codeLang: 'sql',
    tier: 'deep',
    typing: '声明式关系模式与列类型',
    runtime: '数据库查询优化器与执行引擎',
    concurrency: '事务隔离 + MVCC / 锁',
    performance: '依赖索引与执行计划',
    ecosystem: 'SQLite / Postgres / DuckDB',
    deploy: '嵌入或数据库服务',
  },
  {
    name: 'Go',
    tier: 'reference',
    typing: '静态类型 + 隐式接口',
    runtime: 'AOT 原生 + 轻量 GC',
    concurrency: 'goroutine + channel',
    performance: '高（低延迟网络服务）',
    ecosystem: '云原生、K8s、微服务网关',
    deploy: '单文件静态二进制',
  },
  {
    name: 'C#',
    tier: 'reference',
    typing: '静态强类型 + LINQ',
    runtime: '.NET CLR / NativeAOT',
    concurrency: 'async/await Task 并发',
    performance: '高',
    ecosystem: 'ASP.NET、Unity、桌面服务',
    deploy: '运行时或自包含包',
  },
  {
    name: 'Kotlin',
    tier: 'reference',
    typing: '静态空安全类型',
    runtime: 'JVM / KMP Native',
    concurrency: '结构化协程',
    performance: '高',
    ecosystem: 'Android 官方、JVM 后端',
    deploy: 'APK / JAR',
  },
  {
    name: 'Swift',
    tier: 'reference',
    typing: '静态强类型 + 值语义',
    runtime: 'LLVM 原生 + ARC',
    concurrency: 'Swift Concurrency / Actor',
    performance: '极高',
    ecosystem: 'iOS / macOS 原生生态',
    deploy: 'Apple 应用包',
  },
  {
    name: 'R',
    codeLang: 'r',
    tier: 'deep',
    typing: '动态向量化语言',
    runtime: 'R 解释器 + C/Fortran 扩展',
    concurrency: 'future / parallel 进程池',
    performance: '中（统计向量运算强）',
    ecosystem: '统计建模、tidyverse、ggplot2',
    deploy: '脚本 / Shiny / Quarto',
  },
  {
    name: 'Julia',
    tier: 'reference',
    typing: '动态 + 多重分派 JIT',
    runtime: 'LLVM JIT 编译',
    concurrency: '多线程 / 分布式计算',
    performance: '极高（科学计算）',
    ecosystem: '数值优化、微分方程、物理仿真',
    deploy: 'Julia 环境 / sysimage',
  },
  {
    name: 'PHP',
    tier: 'reference',
    typing: '渐进类型（PHP 8+）',
    runtime: 'Zend VM / FPM',
    concurrency: '进程池 / Swoole 协程',
    performance: '中高（Web 请求）',
    ecosystem: 'Laravel、内容管理与中小型 Web',
    deploy: 'PHP-FPM / Docker',
  },
  {
    name: 'Ruby',
    tier: 'reference',
    typing: '动态面向对象',
    runtime: 'YARV / YJIT',
    concurrency: 'Fiber / 多进程',
    performance: '中（研发效率高）',
    ecosystem: 'Ruby on Rails、自动化脚本',
    deploy: '容器 / Puma',
  },
  {
    name: 'Scala',
    tier: 'reference',
    typing: '强静态类型 + 函数式',
    runtime: 'JVM',
    concurrency: 'Akka / ZIO / Future',
    performance: '高',
    ecosystem: 'Spark 大数据批流处理',
    deploy: 'JVM JAR',
  },
  {
    name: 'Dart',
    tier: 'reference',
    typing: '静态空安全',
    runtime: 'AOT / JIT Dart VM',
    concurrency: 'Isolate + Future/Stream',
    performance: '高（UI 帧率稳）',
    ecosystem: 'Flutter 跨端应用',
    deploy: '全端安装包',
  },
  {
    name: 'Lua',
    tier: 'reference',
    typing: '轻量动态表模型',
    runtime: '嵌入式 VM / LuaJIT',
    concurrency: '协作式协程',
    performance: '高（LuaJIT 极快）',
    ecosystem: '游戏脚本、Nginx/Redis 扩展',
    deploy: '随宿主嵌入',
  },
  {
    name: 'Zig',
    tier: 'reference',
    typing: '静态类型 + 编译期计算',
    runtime: 'AOT 原生机器码',
    concurrency: '显式线程与分配器',
    performance: '极高',
    ecosystem: '系统编程、C 交叉编译工具链',
    deploy: '单文件零依赖二进制',
  },
  {
    name: 'Elixir',
    tier: 'reference',
    typing: '动态不可变函数式',
    runtime: 'Erlang BEAM VM',
    concurrency: '百万级 Actor 轻量进程',
    performance: '高并发低尾延迟',
    ecosystem: 'Phoenix、即时通讯与高可用系统',
    deploy: 'OTP Release',
  },
  {
    name: 'Shell',
    tier: 'reference',
    typing: '字符串流与退出码',
    runtime: 'Bash / Zsh / PowerShell',
    concurrency: '管道与后台子进程',
    performance: '适合编排外部工具',
    ecosystem: 'DevOps、CI/CD、构建脚本',
    deploy: '系统原生执行',
  },
  {
    name: 'MATLAB',
    tier: 'reference',
    typing: '矩阵优先动态类型',
    runtime: 'MATLAB 运行时 + MKL',
    concurrency: 'parfor / GPU 工具箱',
    performance: '矩阵运算极强',
    ecosystem: '控制工程、信号处理、Simulink',
    deploy: 'MATLAB / Compiler',
  },
];

export const languageInfo = group('语言选型', [
  [
    'Python',
    '动态类型，适合脚本、数据处理、机器学习与快速 API 原型',
    'CPU 密集循环应交给 NumPy/DuckDB/Rust 扩展或多进程',
    'def predict(x: float) -> float:\n    return x * 2',
    {
      principle: '解释型胶水语言，以 C/C++/Rust 底层扩展承担重计算',
      pros: ['数据与 AI 生态最全', '原型迭代极快', '可读性高'],
      cons: ['单线程受 GIL 限制', '运行时才暴露部分类型错误'],
      deps: ['pandas', 'duckdb', 'scikit-learn', 'fastapi'],
      templateIds: ['python/定义类', 'python/dataclass'],
    },
  ],
  [
    'TypeScript',
    '静态类型，适合浏览器界面与服务端共享数据契约',
    '编译后类型擦除，外部 JSON 输入仍需运行时校验',
    'type User = { id: number; name: string };',
    {
      principle: 'JavaScript 的静态结构类型超集，在编译期捕获契约不匹配',
      pros: ['IDE 重构与补全极佳', '前后端类型共享', '生态庞大'],
      cons: ['需要构建工具链', '复杂泛型类型维护成本高'],
      deps: ['vite', 'react', 'zod'],
      templateIds: ['typescript/类型与接口', 'typescript/React 组件'],
    },
  ],
  [
    'JavaScript',
    '动态类型，浏览器原生交互与轻量异步 I/O',
    '复杂业务对象缺少编译期契约约束',
    'const getUser = async (id) => fetch("/users/" + id);',
    {
      principle: '基于原型链与事件循环的动态脚本语言',
      pros: ['零编译即可在浏览器与 Node 运行', '生态丰富'],
      cons: ['重构风险较高', '隐式类型转换易埋坑'],
      templateIds: ['javascript/类与方法', 'javascript/异步查询'],
    },
  ],
  [
    'Java',
    'JVM 静态强类型，适合大型团队、稳定后端与并发服务',
    '留意 JVM 内存占用与冷启动开销',
    'record User(long id, String name) {}',
    {
      principle: '编译为字节码运行于 JVM，结合 JIT 与现代垃圾回收器',
      pros: ['工程规范成熟', '生态与监控工具极全', '虚拟线程降低并发门槛'],
      cons: ['样板代码偏多', '镜像体积较大'],
      deps: ['Spring Boot', 'JUnit 5'],
      templateIds: ['java/类与构造器', 'java/接口与多态'],
    },
  ],
  [
    'C',
    '嵌入式、操作系统内核、硬件接口与极致内存布局控制',
    '内存释放、越界与指针生命周期完全由开发者负责',
    'typedef struct { int id; double score; } Run;',
    {
      principle: '过程式系统语言，直接映射底层内存地址与 CPU 指令',
      pros: ['性能上限最高', '二进制极小', '跨语言 FFI 通用标准'],
      cons: ['缺少内存安全保护', '没有内置泛型与包管理器'],
      templateIds: ['c/结构体', 'c/函数指针策略'],
    },
  ],
  [
    'C++',
    '高频量化、数值引擎、图形渲染与 RAII 资源确定性管理',
    '模板报错、编译时长与所有权规则较复杂',
    'std::vector<double> prices{10.5, 11.2};',
    {
      principle: '零成本抽象 + RAII 确定性析构的多范式系统语言',
      pros: ['极低延迟与可控内存', '模板与 STL 算法强大'],
      cons: ['语言特性庞杂', '构建与 ABI 兼容成本高'],
      templateIds: ['cpp/类与构造器', 'cpp/抽象接口'],
    },
  ],
  [
    'Rust',
    '所有权与借用检查，适合高性能桌面核心、CLI 与并发后端',
    '前期学习借用生命周期与异步 Trait 需要投入时间',
    'struct Run { id: u64, score: f64 }',
    {
      principle: '编译期所有权模型实现无 GC 内存安全与无数据竞争并发',
      pros: ['性能媲美 C/C++', '无空指针与数据竞争', 'Cargo 工具链极佳'],
      cons: ['学习曲线偏陡', '增量编译耗时高于脚本语言'],
      deps: ['tokio', 'serde', 'axum'],
      templateIds: ['rust/结构体与 impl', 'rust/trait 接口'],
    },
  ],
  [
    'SQL',
    '声明式关系集合运算，适合查询、聚合、约束与数据建模',
    '具体方言、窗口语法与执行计划依赖目标数据库引擎',
    'SELECT model, AVG(score) FROM runs GROUP BY model;',
    {
      principle: '只描述“要什么结果”，由查询优化器决定索引与连接执行路径',
      pros: ['聚合表达力极强', '天然支持事务与一致性约束'],
      cons: ['复杂递归与过程控制不如通用语言直观'],
      templateIds: ['sql/建表', 'sql/窗口函数'],
    },
  ],
  [
    'Go',
    '静态编译、goroutine 轻量并发，适合云原生网关与网络服务',
    '注意协程泄漏、context 取消传播与显式错误检查',
    'type User struct { ID int }',
  ],
  [
    'C#',
    '.NET 企业应用、桌面端与 Unity 游戏开发，语法现代',
    '部署需选择 .NET 运行时或 NativeAOT 自包含发布',
    'record Run(int Id, double Score);',
  ],
  [
    'Kotlin',
    '空安全类型与结构化协程，适合 Android 和现代 JVM 后端',
    '关注与 Java 互操作边界及 Gradle 构建耗时',
    'data class Run(val id: Long, val score: Double)',
  ],
  [
    'Swift',
    '值语义优先与现代并发，适合 iOS / macOS 原生应用',
    '跨平台 UI 生态相对有限',
    'struct Run { let id: Int; let score: Double }',
  ],
  [
    'PHP',
    '动态 Web 请求与内容管理系统的成熟后端方案',
    '长耗时离线任务通常需要配合独立队列进程',
    'function doubleVal(int $x): int { return $x * 2; }',
  ],
  [
    'Ruby',
    '高表达力动态语言，适合业务原型与 Rails 全栈开发',
    '大规模数值循环应下沉至原生扩展或独立服务',
    'scores = [1, 2].map { |n| n * 2 }',
  ],
  [
    'R',
    '统计建模、计量分析与科研图表可视化利器',
    '大型表操作需关注内存复制（可用 data.table 优化）',
    'fit <- lm(y ~ x, data = df)',
  ],
  [
    'Julia',
    '多重分派与 LLVM JIT，兼顾脚本写法与接近 C 的数值速度',
    '首次运行存在 TTFP 编译预热时间',
    'predict(x) = 2x + 1',
  ],
  [
    'Scala',
    'JVM 强类型函数式语言，适合 Spark 大数据批流处理',
    '过度使用高级类型技巧会拉高团队维护门槛',
    'case class Run(id: Long, score: Double)',
  ],
  [
    'Dart',
    '静态空安全与 Flutter 跨端自绘 UI 引擎',
    '访问系统底层硬件通常需要编写平台插件',
    'double predict(double x) => x * 2;',
  ],
  [
    'Lua',
    '极轻量嵌入式脚本语言，常用于游戏、Nginx 与 Redis 扩展',
    '本身标准库极小，核心能力依赖宿主程序注入',
    'local run = { id = 1, score = 0.92 }',
  ],
  [
    'Zig',
    '显式内存分配器、零隐藏控制流与 C 无缝互操作',
    '生态尚在演进，需锁定工具链版本',
    'const Run = struct { id: u32, score: f64 };',
  ],
  [
    'Elixir',
    'BEAM 进程隔离与容错监督树，适合高可用实时通信',
    '纯 CPU 数值计算需借助 Rustler NIF 扩展',
    'Enum.map([1, 2, 3], &(&1 * 2))',
  ],
  [
    'Shell',
    '系统命令编排、批处理与 CI 流水线粘合脚本',
    '复杂状态逻辑与跨平台引号转义维护成本高',
    'printf "%s\\n" "$HOME"',
  ],
  [
    'MATLAB',
    '矩阵仿真、信号控制与成熟学科工具箱',
    '需考虑商业授权与跨环境独立部署成本',
    'y = X * w;',
  ],
]);

export const topics: Topic[] = [
  ...group('需求分析', [
    [
      '功能需求与核心流程',
      '先写清“谁在什么场景下完成哪件事”，拆解主路径与次路径',
      '避免一上来就先选框架而忽略真实业务目标',
      '研究员导入股票 CSV → 清洗特征 → 训练基线 → 对比多次预测曲线',
      {
        principle: '用用户故事与验收标准锁定 MVP 边界，先跑通端到端主链路',
        pros: ['防止范围蔓延', '对齐验收标准'],
        cons: ['若跳过访谈容易遗漏隐性步骤'],
      },
    ],
    [
      '输入输出契约',
      '明确每一步的数据格式、字段类型、单位、排序与错误响应',
      '外部 CSV/API 数据经常出现空值、重复行、编码或时区异常',
      '输入: date(YYYY-MM-DD), close(float)\n输出: 按日期升序的 pred_close 与 MAE',
      {
        principle: '先定契约再写实现，模块之间只依赖稳定的数据结构',
        pros: ['前后端/算法可并行开发', '易写自动化测试'],
      },
    ],
    [
      '性能与规模估算',
      '量化数据行数、QPS、吞吐、延迟 P95 与内存上限',
      '区分“首版实测规模”与“远期假设”，避免过早分布式化',
      '单机离线，日线 50 万行 CSV，查询 < 200ms，训练 < 10s',
      {
        principle: '用数量级决定存储与计算选型（10 万行 vs 1 亿行完全不同）',
        pros: ['选型有据可依', '避免过度设计'],
      },
    ],
    [
      '用户规模与协作模式',
      '区分本机单人工具、小团队共享服务还是公开高并发系统',
      '单人本机引入登录鉴权和独立数据库集群会成倍增加运维成本',
      '首版单机 SQLite；后续多人评审再迁移 PostgreSQL + FastAPI',
      {
        principle: '按并发写与权限隔离需求决定是否引入网络服务层',
      },
    ],
    [
      '运行环境与交付形态',
      '确定离线桌面、命令行脚本、内网服务还是公网 Web',
      '离线环境不能依赖外部 SaaS API 或在线 CDN 资源',
      'Windows 本地 Python 3.11 环境 + 浏览器本地预览图表',
    ],
    [
      '边界条件与失败降级',
      '穷举空文件、缺失列、超长输入、网络超时与磁盘不足等异常',
      '仅测试“正常路径”会导致上线后遇到脏数据直接崩溃',
      '缺少 close 列时明确报字段错误，不静默填 0 污染训练结果',
    ],
  ]),
  ...languageInfo,
  ...group('软件架构', [
    [
      'MVC 模式',
      'Model 管理数据与状态，View 负责展示，Controller 处理输入调度',
      '控制器容易膨胀为“上帝类”，需将复杂规则下沉到 Service',
      'View(图表页面) ↔ Controller(路由) ↔ Model(实验记录)',
      {
        principle: '分离展示逻辑与业务状态，降低界面改版对核心数据的影响',
        pros: ['概念直白', 'Web 框架原生支持'],
        cons: ['大型项目容易在 Controller 堆砌逻辑'],
      },
    ],
    [
      '分层架构',
      '按展示层、应用服务层、领域/算法层、数据访问层单向依赖',
      '小脚本如果硬拆四层会产生大量透传样板代码',
      'UI / API → Application Service → Algorithm → Repository',
      {
        principle: '上层调用下层，底层不反向依赖上层，隔离变更半径',
        pros: ['职责边界清晰', '每层可单独替换与单测'],
        cons: ['跨层传参略显繁琐'],
      },
    ],
    [
      '模块化单体',
      '按业务能力拆分高内聚模块，但保持单一进程与统一部署',
      '必须守住模块边界，禁止绕过公开接口直接读取其他模块表',
      'data_module | feature_module | train_module | report_module',
      {
        principle: '用代码边界代替网络边界，兼得清晰架构与极低运维成本',
        pros: ['个人与中小团队性价比最高', '重构和调试极快', '日后易于拆分'],
        cons: ['依赖团队自律维持模块隔离'],
      },
    ],
    [
      '微服务架构',
      '按独立业务域拆分为多进程服务，各团队独立发布与弹性扩缩',
      '引入网络抖动、分布式事务、链路追踪与部署编排的高昂成本',
      'Gateway → 训练服务 / 查询服务 / 通知服务（独立库）',
      {
        principle: '以团队组织解耦换取独立演进与按需扩容能力',
        pros: ['技术栈可异构', '故障隔离'],
        cons: ['单人/小项目绝对避免过早采用'],
      },
    ],
    [
      '事件驱动架构',
      '通过发布/订阅事件解耦耗时任务、异步通知与多方响应',
      '消费者必须实现幂等、处理乱序并保留死信重试机制',
      'ModelTrainedEvent → 保存实验指标 + 刷新预测图表 + 发通知',
      {
        principle: '生产者只宣告“发生了什么”，不直接耦合下游有多少监听者',
        pros: ['削峰填谷', '扩展新订阅者零侵入'],
        cons: ['调用链路不如同步代码直观'],
      },
    ],
    [
      '领域驱动设计 (DDD)',
      '用聚合根、实体、值对象和领域服务显式建模复杂业务规则',
      '简单 CRUD 数据表强行套用 DDD 只会增加概念负担',
      'ExperimentRun(聚合根) 内部守卫“仅评估通过后才允许发布模型”',
      {
        principle: '统一业务语言与代码模型，把核心不变量锁在领域对象里',
      },
    ],
    [
      '六边形架构 (端口与适配器)',
      '核心业务逻辑居中，数据库、HTTP、文件全部通过抽象接口接入',
      '初期需要为每个外部依赖定义 Port 接口和 Adapter 实现',
      'Core Trainer → RunStore(Port) ← SQLiteAdapter / MemoryFake',
      {
        principle:
          '依赖倒置让核心代码完全脱离框架与数据库，实现毫秒级纯内存单测',
        templateIds: ['python/Protocol 接口', 'python/组合与依赖注入'],
      },
    ],
  ]),
  ...group('数据库', [
    [
      'SQLite',
      '零配置嵌入式单文件事务库，最适合桌面软件与本地实验记录',
      '高并发多进程同时写入受限（开启 WAL 可显著改善读写并发）',
      'CREATE TABLE runs(id INTEGER PRIMARY KEY, mae REAL, created_at TEXT);',
      {
        principle: '直接读写本地 B-Tree 数据库文件，支持完整 ACID 事务',
        pros: ['零运维单文件', '随项目即拷贝即走', '内置于 Python 标准库'],
        cons: ['不适合多台服务器共享写入'],
        templateIds: ['sql/建表', 'python/SQLite 实验仓储'],
      },
    ],
    [
      'PostgreSQL',
      '功能最全面的开源关系型数据库，支持复杂联表、JSONB 与高并发事务',
      '需要独立部署服务、管理连接池与 Schema 迁移脚本',
      'CREATE INDEX idx_runs_created ON runs(created_at DESC);',
      {
        principle:
          'MVCC 多版本并发控制 + 丰富的索引类型（B-Tree / GIN / GiST）',
        pros: ['ACID 强一致', '扩展生态极强（pgvector/Timescale）'],
        cons: ['单机小工具部署过重'],
      },
    ],
    [
      'MySQL',
      '成熟稳定的在线交易关系型数据库，Web 业务普及度高',
      '复杂分析查询能力弱于 PostgreSQL / DuckDB，需注意锁等待',
      'EXPLAIN SELECT * FROM runs WHERE model = "ridge";',
    ],
    [
      'DuckDB',
      '嵌入式列式 OLAP 引擎，本地直查千万行 CSV / Parquet 速度惊人',
      '定位分析型批量查询，不适合高频单行并发 OLTP 更新',
      "SELECT date, avg(close) FROM read_csv_auto('stock.csv') GROUP BY date;",
      {
        principle:
          '向量化列式执行引擎，零拷贝直接扫描本地 Parquet/CSV 与 Pandas DataFrame',
        pros: ['比纯 Pandas 快数倍且省内存', '嵌入式免装服务', '标准 SQL'],
        cons: ['不适合高并发在线交易写入'],
        deps: ['duckdb'],
        templateIds: ['python/DuckDB 本地查询'],
      },
    ],
    [
      'Redis',
      '内存键值数据库，用于毫秒级热点缓存、限流计数器与轻量队列',
      '内存容量受限，必须提前设计过期 TTL 与缓存击穿/失效策略',
      'SET forecast:AAPL:latest "{...}" EX 300',
    ],
    [
      'MongoDB',
      '面向文档的 NoSQL 数据库，适合嵌套 JSON 与结构快速演进的场景',
      '跨文档强事务与复杂多表联结成本高于关系库，避免无界内嵌数组',
      'db.runs.find({ status: "done" }).sort({ mae: 1 })',
    ],
    [
      'ClickHouse',
      '分布式列式实时数仓，面向亿级日志、行情 Tick 与指标聚合',
      '不适合高频单行 UPDATE/DELETE，强调批量追加写入',
      'SELECT symbol, count() FROM ticks GROUP BY symbol;',
    ],
    [
      '向量数据库',
      '基于 HNSW/IVF 索引做高维嵌入向量近似最近邻 (ANN) 检索',
      '需同步管理切块策略、嵌入模型版本与混合关键词重排',
      '查询文本 → Embedding → Top-K 近邻检索 → Rerank',
    ],
  ]),
  ...group('后端开发', [
    [
      'REST API 与路由设计',
      '以名词资源 + HTTP 动词 + 标准状态码定义清晰接口契约',
      '提前约定分页参数、版本前缀与统一错误体结构',
      'GET /api/v1/runs/{id} → 200 OK / 404 Not Found',
      {
        principle: '无状态请求契约 + OpenAPI 自动文档，降低前后端联调成本',
        deps: ['FastAPI', 'Express', 'Axum'],
      },
    ],
    [
      '中间件管道',
      '在请求前后统一织入日志追踪、CORS、超时控制与全局异常兜底',
      '注意洋葱模型执行顺序，切忌在中间件塞入具体业务规则',
      'RequestID → 日志耗时 → 鉴权 → 路由处理 → 统一错误包装',
    ],
    [
      '身份认证与权限校验',
      '区分认证（你是谁：JWT/Session）与授权（你能做什么：RBAC/资源归属）',
      '令牌绝不写进 URL 参数或前端明文日志，资源级归属需在业务层二次校验',
      'Bearer Token 校验 → 解析主体 → 核验 resource.owner_id == user.id',
    ],
    [
      '缓存策略',
      '以 Cache-Aside 旁路缓存减少重复昂贵计算与数据库压力',
      '写操作后应失效缓存而非盲目覆盖，防止并发脏读与雪崩',
      '查缓存 → 未命中查库并带随机 TTL 回填 → 更新时删除旧键',
    ],
    [
      '消息队列与异步任务',
      '把模型训练、导出报表等秒级/分钟级任务移出 HTTP 主请求链路',
      '需设计任务状态机、超时取消、幂等键与失败重试上限',
      'POST /train → 返回 202 + job_id → 后台 Worker 执行 → 轮询/推送进度',
    ],
    [
      'WebSocket 实时通信',
      '服务端主动向浏览器推送训练损失曲线、日志流或实时行情',
      '必须处理断线指数退避重连、心跳保活与背压限流',
      'ws.connect("/ws/jobs/42") → 流式接收 {epoch, loss}',
    ],
    [
      '参数校验与错误处理',
      '在系统入口边界立即将原始 JSON 校验并转换为强类型 DTO',
      '区分 4xx 调用方错误与 5xx 内部故障，对外隐藏敏感堆栈',
      'Pydantic / Zod 校验入参 → 领域异常映射为结构化错误码',
    ],
  ]),
  ...group('前端开发', [
    [
      'HTML / CSS 现代布局',
      '语义化标签 + Flex/Grid 自适应 + CSS 变量主题令牌',
      '注意窄屏溢出 (`min-width: 0`)、键盘可达与文字对比度',
      'display: grid; grid-template-columns: minmax(0, 1fr) 360px;',
    ],
    [
      'React 组件化',
      '声明式 UI、单向数据流与 Hooks 组合封装复用逻辑',
      '将派生值用 useMemo 或直接计算，避免多余 Effect 造成连锁重渲染',
      '<PredictionChart series={filteredSeries} />',
      { templateIds: ['typescript/React 组件'] },
    ],
    [
      'Vue 响应式工程',
      '组合式 API + 模板编译优化，上手平滑且响应式粒度精细',
      '避免对数万行大数组做深度响应式代理（改用 shallowRef）',
      'const rows = shallowRef<Run[]>([]);',
    ],
    [
      'Svelte 编译型框架',
      '在构建期将状态变更编译为精准 DOM 更新指令，运行时体积小',
      '需结合对应版本的 Runes 响应式语法与社区组件生态',
      'let count = $state(0);',
    ],
    [
      '组件拆分与 Props 设计',
      '区分无状态展示组件与容器状态组件，保持接口最小化',
      '避免超过 3 层的 Props 透传或把所有布尔开关堆在同一个万能组件',
      'Toolbar(纯展示) + ExperimentList(列表) + Workspace(编排状态)',
    ],
    [
      '状态管理分层',
      '严格区分服务端异步缓存、全局 UI 状态与组件局部交互状态',
      '把输入草稿等临时状态放进全局 Store 会导致不必要渲染与耦合',
      'URL/路由状态 + 服务端查询缓存 + 局部 useState',
    ],
    [
      '数据可视化工程',
      '结合任务场景选型 Plotly / ECharts / Canvas，处理大点数降采样',
      '数万个 SVG DOM 节点会拖垮帧率，超 5000 点优先 LTTB 抽样或 Canvas',
      '原始时序 → LTTB 抽样 → 双轴对比曲线（真实值 vs 预测值）',
    ],
  ]),
  ...group('语言基础', [
    [
      '变量与类型契约',
      '明确字段类型、物理单位与可空性，拒绝含糊的“万能字典”',
      '在边界显式处理 None/null/NaN，不要让隐式默认值掩盖缺失数据',
      'close_price: float | None = None',
      { templateIds: ['python/函数与类型注解', 'typescript/类型与接口'] },
    ],
    [
      '条件分支与卫语句',
      '用提前返回 (Guard Clause) 展平深层 if/else 嵌套',
      '超过三层嵌套会显著降低可读性并遗漏异常分支',
      'if not rows:\n    return []\nreturn [r for r in rows if r > 0]',
      { templateIds: ['python/循环与条件', 'javascript/循环与条件'] },
    ],
    [
      '函数与模块边界',
      '单函数专注一件事，明确纯计算与副作用 I/O 的分界',
      '避免修改隐藏全局状态或让单个函数超过百行混合读写与算法',
      'def normalize(values: list[float]) -> list[float]: ...',
      { templateIds: ['python/函数与类型注解', 'c/函数'] },
    ],
    [
      '异常处理与错误传递',
      '只捕获你能恢复的异常；底层携带上下文向上传递',
      '禁止裸 `except: pass` 静默吞错导致排查黑洞',
      'try:\n    return float(raw)\nexcept ValueError as err:\n    raise ParseError(raw) from err',
      { templateIds: ['python/异常处理与日志', 'rust/Result 错误传递'] },
    ],
    [
      '文件与资源管理',
      '使用 `with` / RAII / `defer` 保证文件句柄、连接在异常时仍释放',
      '大文件优先流式逐行迭代，不要一次性 `read()` 撑爆内存',
      'with open(path, encoding="utf-8") as f:\n    for line in f: ...',
      { templateIds: ['python/CSV 数据读取', 'cpp/RAII 资源封装'] },
    ],
  ]),
  ...group('编程范式', [
    [
      '面向对象 · 封装与不变量',
      '把紧密关联的状态与操作聚合在同一对象中，通过方法守卫不变量',
      '纯数据转换或无状态计算优先使用普通函数，无需硬套类',
      'class Portfolio: 内部维护持仓并在下单前校验可用资金',
      {
        principle: '对外隐藏内部表示，只暴露稳定方法与属性约束',
        templateIds: [
          'python/定义类',
          'python/封装与 property',
          'java/类与构造器',
          'cpp/类与构造器',
        ],
      },
    ],
    [
      '继承、重写与多态',
      '通过统一抽象契约（ABC / interface / trait）让不同实现可无缝互换',
      '优先遵守里氏替换原则；避免超过两层的深继承树',
      'Predictor 接口 ← RidgePredictor / LightGBMPredictor',
      {
        templateIds: [
          'python/继承与重写',
          'python/抽象类与多态',
          'java/接口与多态',
          'rust/trait 接口',
        ],
      },
    ],
    [
      '组合优于继承与依赖注入',
      '把协作对象（模型、仓储、时钟）通过构造参数注入，解耦具体实现',
      '构造参数过多（>5 个）说明类职责过大，应重新拆分模块',
      'ModelTrainer(model=Ridge(), store=SqliteRunStore())',
      { templateIds: ['python/组合与依赖注入', 'typescript/组合与依赖注入'] },
    ],
    [
      '函数式与不可变变换',
      '用纯函数 + 管道组合（filter / map / reduce）表达清晰数据流',
      '纯函数无副作用极易测试，但热路径需留意中间集合分配开销',
      'rows |> filter_valid |> compute_returns |> summarize',
      {
        templateIds: [
          'python/迭代器与生成器',
          'javascript/箭头函数',
          'rust/迭代器链式变换',
        ],
      },
    ],
    [
      '过程式与数据导向设计',
      '以紧凑连续数组 + 顺序步骤实现高缓存命中率的数值管线',
      '高频数值计算中，把数组拆成结构体数组 (SoA) 往往比面向对象更快',
      'prices[] -> returns[] -> rolling_mean[]',
      { templateIds: ['c/遍历数组', 'c/结构体'] },
    ],
    [
      '泛型与参数化多态',
      '编写一次容器或算法逻辑，同时保持编译期静态类型安全',
      '不要为只出现一次的具体类型提前引入复杂泛型约束',
      'fn top_k<T: Ord>(items: &[T], k: usize) -> Vec<&T>',
      { templateIds: ['typescript/泛型函数', 'cpp/泛型函数', 'rust/泛型函数'] },
    ],
    [
      '异步、并发与内存管理',
      'I/O 密集选异步协程，CPU 密集选多核并行池；明确数据所有权与生命周期',
      '无界并发会打爆文件句柄或内存，始终设置并发上限与取消超时',
      'Async Queue → Bounded Worker Pool(N=4) → Gather Results',
      {
        templateIds: [
          'python/异步函数',
          'javascript/Promise.all 并发任务',
          'rust/Tokio 异步函数',
        ],
      },
    ],
  ]),
  ...group('设计模式', [
    [
      '工厂模式 (Factory)',
      '集中封装对象创建逻辑，根据配置名返回对应模型或适配器实例',
      '仅有一两种固定实现时直接构造即可，无需过度工厂化',
      'create_model("ridge", alpha=1.0) → RidgeModel',
      { templateIds: ['python/策略与工厂模式', 'javascript/工厂函数'] },
    ],
    [
      '策略模式 (Strategy)',
      '把可互换的算法（预测模型、排序规则、特征缩放）抽象为统一策略',
      '运行时自由切换对比不同策略，彻底消除长串 if/elif 分支',
      'Evaluator(metric=mae_strategy) / Evaluator(metric=rmse_strategy)',
      {
        templateIds: [
          'python/策略与工厂模式',
          'c/函数指针策略',
          'typescript/策略模式',
        ],
      },
    ],
    [
      '观察者模式 (Observer)',
      '让多个视图或日志记录器订阅核心状态变化（如训练 epoch 进度）',
      '组件卸载时务必取消订阅，防止内存泄漏与陈旧回调',
      'trainer.on("epoch", update_curve) / unsubscribe()',
      { templateIds: ['javascript/观察者事件总线'] },
    ],
    [
      '适配器模式 (Adapter)',
      '将第三方库或旧接口包装成项目内部统一契约，隔离外部变动',
      '避免在业务代码到处散落第三方库特有字段与异常类型',
      'YahooCsvAdapter → 统一 MarketBar(date, open, close, volume)',
    ],
    [
      '装饰器模式 (Decorator)',
      '在不修改原函数主体的前提下透明叠加计时、重试、缓存或鉴权',
      '控制多层装饰器顺序，Python 中使用 `@wraps` 保留函数元信息',
      '@timed\n@cached\ndef compute_features(df): ...',
      { templateIds: ['python/装饰器'] },
    ],
    [
      '依赖注入 (DI)',
      '由装配层统一创建并注入依赖，让核心业务与测试替身无缝切换',
      '无需一开始就引入重型 DI 框架，构造函数传参即可满足绝大多数项目',
      'service = ForecastService(repo=InMemoryRepo(), model=FakeModel())',
      { templateIds: ['python/组合与依赖注入', 'rust/依赖注入仓储'] },
    ],
    [
      'Repository 仓储模式',
      '在业务逻辑与 SQL/文件存储之间建立领域集合语义接口',
      '隔离 SQL 细节并避免 ORM 会话对象泄漏到界面或算法层',
      'run_repo.save(run) / run_repo.list_recent(limit=20)',
      { templateIds: ['python/SQLite 实验仓储', 'python/Protocol 接口'] },
    ],
  ]),
  ...group('数据结构与算法', [
    [
      '数组与链表',
      '数组支持 O(1) 随机访问与高缓存局部性；链表适合已知节点 O(1) 摘插',
      '现代 CPU 缓存体系下，动态数组在多数遍历场景显著快于链表',
      '连续数组保存时序价格，双端队列维护滑动窗口',
    ],
    [
      '哈希表与索引',
      '用 O(1) 均摊查找替代 O(N) 线性扫描，常用于去重、分组与计数',
      '注意哈希冲突退化与键的不可变性约束',
      'by_date = {row["date"]: row for row in rows}',
    ],
    [
      '树与优先队列 (堆)',
      '有序区间检索用平衡树/B-Tree，动态取 Top-K / 调度优先用二叉堆',
      '只求前 K 大无需对全量 N 排序，O(N log K) 更省时间与空间',
      'heapq.nlargest(5, runs, key=lambda r: r.score)',
    ],
    [
      '图与拓扑排序',
      '建模模块依赖、任务编排与路径查找；拓扑排序可检测循环依赖',
      '遍历带环图必须记录 visited 集合防止死循环',
      'Kahn 拓扑排序 → 确定模块构建顺序与检测环路',
    ],
    [
      '搜索算法 (二分 / BFS / DFS)',
      '有序序列用 O(log N) 二分查找；无权最短路用 BFS，全路径/回溯用 DFS',
      '二分边界牢记左闭右开 `[lo, hi)` 不变量避免死循环',
      'bisect_left(sorted_dates, target_date)',
    ],
    [
      '排序与稳定性',
      '多关键字排序依赖稳定排序（如 TimSort / 归并排序 O(N log N)）',
      '大数据集外部排序应按块归并或直接交给 DuckDB/SQL 引擎',
      'runs.sort(key=lambda r: (r.mae, -r.r2))',
    ],
    [
      '动态规划与复杂度分析',
      '明确状态定义、转移方程与边界条件；用时间/空间复杂度预估扩展性',
      '先写清晰递归记忆化验证正确性，再按需压成滚动数组降空间',
      'O(N²) 两两比较在 N=10 万时需 10¹⁰ 次运算 → 改用哈希/排序降为 O(N log N)',
    ],
  ]),
  ...group('数据与机器学习', [
    [
      '数据清洗与质量校验',
      '显式处理缺失值、异常离群点、重复时间戳与数据类型转换',
      '先做数据画像统计再定清洗规则，保留原始只读数据不原地覆盖',
      '原始 CSV → 校验必填列 → 去重排序 → 缺失值插补策略',
      { templateIds: ['python/CSV 数据读取', 'python/DuckDB 本地查询'] },
    ],
    [
      '特征工程与防泄漏',
      '构造滞后项、滚动均值、比率等业务特征，严格在训练集拟合缩放器',
      '把验证集/未来数据混入归一化或滚动窗口会造成虚假高分（数据泄漏）',
      'train_df 先 fit StandardScaler → 再 transform(valid_df)',
    ],
    [
      '基线模型与训练',
      '先用线性/岭回归或树模型跑通端到端基线，再逐步升级深度模型',
      '没有简单基线对照，无法判断复杂模型是否真的带来收益',
      'Ridge Baseline → RandomForest / LightGBM → PyTorch 时序模型',
      { templateIds: ['python/训练与评估'] },
    ],
    [
      '科学评估与交叉验证',
      '时序数据用滚动时间切分（TimeSeriesSplit），绝不随机打乱未来预测过去',
      '单一指标容易失真，同时观察 MAE / RMSE / 方向准确率与分时段表现',
      '2021-2024 训练 → 2025 验证 → 2026 测试，记录每次指标',
    ],
    [
      '推理服务与契约一致',
      '把特征变换与模型封装成同一 Pipeline，保证训练与推理特征完全一致',
      '避免反序列化来源不明的 pickle 文件；显式记录输入特征顺序与版本',
      'Pipeline([("scaler", StandardScaler()), ("model", Ridge())])',
    ],
    [
      '实验追踪与模型管理',
      '持久化每次实验的超参数、数据指纹、评估指标与模型文件路径',
      '未记录随机种子与数据版本会导致好结果无法复现',
      'SQLite 记录 run_id / git_sha / params_json / mae / artifact_path',
      { templateIds: ['python/SQLite 实验仓储'] },
    ],
  ]),
  ...group('工程交付', [
    [
      '单元测试',
      '针对纯函数、边界条件与核心模块契约编写毫秒级自动化测试',
      '使用内存假对象隔离外部网络和真实数据库，保证测试稳定可重复',
      'def test_clean_prices_drops_negative(): assert ...',
      {
        templateIds: [
          'python/单元测试',
          'typescript/Vitest 单元测试',
          'rust/单元测试',
        ],
      },
    ],
    [
      '集成测试与端到端回归',
      '用小样本固件验证“数据导入 → 训练 → 存储 → 查询”整条链路',
      '控制回归数据集体积（几十行即可），确保每次提交前都能秒级跑完',
      'fixture_stock_50rows.csv → 跑完整管线 → 断言产物与指标有效',
    ],
    [
      'Git 分支与提交规范',
      '小步高频提交、清晰提交说明、善用 .gitignore 隔离缓存与密钥',
      '大体积原始数据集与模型权重不要直接提交进 Git 历史',
      'feat(model): add rolling 5d return feature & baseline test',
    ],
    [
      '环境隔离与依赖锁定',
      '使用 uv / venv / package-lock / Cargo.lock 锁定精确依赖版本',
      '未锁版本容易出现“在我电脑能跑，换台机器报错”',
      'pyproject.toml + uv.lock 一键复现一致运行环境',
    ],
    [
      'Docker 容器化部署',
      '用多阶段构建打包最小运行镜像，屏蔽宿主机环境差异',
      '单机本地工具无需强行容器化，服务端交付时再引入',
      'FROM python:3.12-slim → 复制依赖锁文件 → 非 root 运行',
    ],
    [
      'CI/CD 自动化流水线',
      '每次 push 自动执行 lint、类型检查、单元测试与构建产物校验',
      '让质量门禁前置到提交阶段，减少人工漏检',
      'push → ruff/tsc → pytest/vitest → build',
    ],
    [
      '结构化日志与性能分析',
      '记录关键步骤耗时、数据行数、错误上下文，用 Profiler 定位真瓶颈',
      '严禁打印 API Key、令牌或隐私字段；先测量再优化，不做盲目微调',
      'logger.info("train_done", extra={"rows": n, "elapsed_ms": dt})',
      { templateIds: ['python/异常处理与日志'] },
    ],
  ]),
];

export const categories = [...new Set(topics.map((t) => t.group))];

export interface DecisionSuggestion {
  key: string;
  choices: string[];
  pick: string;
  why: string;
  alternatives: string;
  tradeoff: string;
}

export function suggest(p: EngineeringPlan): DecisionSuggestion[] {
  const s = (p.goal + ' ' + p.constraints).toLowerCase();
  const prof = p.profile;
  const data = /数据|训练|分析|模型|csv|预测|机器学习|量化|parquet|股票/.test(
    s,
  );
  const large = prof?.scale === 'large' || /千万|亿|大数据|海量/.test(s);
  const online =
    prof?.users === 'team' ||
    prof?.users === 'public' ||
    /多人|多用户|并发写|团队|协作/.test(s);
  const realtime =
    prof?.realtime === 'near-realtime' ||
    prof?.realtime === 'streaming' ||
    /实时|流式|行情|websocket|推送/.test(s);
  const web =
    prof?.surface === 'web' ||
    online ||
    /网页|web|网站|浏览器|访问|前端|api|看板/.test(s);
  const native =
    prof?.surface === 'desktop' ||
    /嵌入式|驱动|系统编程|原生工具|低延迟/.test(s);

  const langPick =
    native && !data ? 'Rust' : data ? 'Python' : web ? 'TypeScript' : 'Python';
  const selectedLang = p.decisions['语言选型']?.choice || langPick;

  const dbPick = large
    ? 'ClickHouse'
    : online
      ? 'PostgreSQL'
      : data
        ? 'DuckDB'
        : 'SQLite';

  const backendPick = !web
    ? '本地函数'
    : (
        {
          Python: 'FastAPI',
          Java: 'Spring Boot',
          Rust: 'Axum',
          TypeScript: 'Express',
          JavaScript: 'Express',
        } as Record<string, string>
      )[selectedLang] || 'FastAPI';

  return [
    {
      key: '语言选型',
      choices: languageInfo.map((t) => t.title),
      pick: langPick,
      why:
        native && !data
          ? '需要原生执行速度与可控内存占用'
          : data
            ? '数据处理、特征工程与机器学习生态最成熟'
            : web
              ? '前后端共享静态类型契约，开发效率高'
              : '语法简洁，便于快速验证输入输出与核心逻辑',
      alternatives: data ? 'R / Julia / C++' : 'Go / Rust / Java',
      tradeoff:
        langPick === 'Python'
          ? 'CPU 密集纯循环需借助向量库（NumPy/DuckDB）或原生扩展'
          : '前期类型与工具链配置成本略高于脚本语言',
    },
    {
      key: '软件架构',
      choices: [
        '模块化单体',
        '分层架构',
        'MVC 模式',
        '事件驱动架构',
        '六边形架构 (端口与适配器)',
        '领域驱动设计 (DDD)',
        '微服务架构',
      ],
      pick: realtime ? '事件驱动架构' : web ? '分层架构' : '模块化单体',
      why: realtime
        ? '实时数据更新与下游计算/图表解耦，防止阻塞主链路'
        : web
          ? '隔离接口路由、业务服务与数据存储，职责清晰'
          : '单进程低运维成本，同时保持清晰的模块边界',
      alternatives: '六边形架构 / MVC 模式',
      tradeoff: realtime
        ? '需要处理事件幂等、重放与消费延迟监控'
        : '随项目增长需严守模块单向依赖，避免互相直连',
    },
    {
      key: '数据库',
      choices: [
        ...topics.filter((t) => t.group === '数据库').map((t) => t.title),
        '无需数据库',
      ],
      pick: dbPick,
      why: large
        ? '列式引擎面向千万级以上聚合查询具备数量级优势'
        : online
          ? '支持多用户并发事务、约束校验与权限隔离'
          : data
            ? '嵌入式直查 CSV/Parquet 且兼容 SQL，与 SQLite 互补存储实验记录'
            : '单文件零配置事务存储，最适合本机实验记录',
      alternatives: data ? 'SQLite / PostgreSQL' : 'PostgreSQL / DuckDB',
      tradeoff:
        dbPick === 'DuckDB' || dbPick === 'SQLite'
          ? '单机文件库不适合多服务器高并发写入'
          : '需要维护独立数据库服务与迁移脚本',
    },
    {
      key: '后端开发',
      choices: [
        '本地函数',
        'FastAPI',
        'Express',
        'Spring Boot',
        'Axum',
        '无需后端',
      ],
      pick: backendPick,
      why: web
        ? `与 ${selectedLang} 生态契合，分离核心算法与 HTTP/WebSocket 访问接口`
        : '单机运行无需起网络服务，先用纯模块函数跑通端到端链路',
      alternatives: web
        ? '本地函数 / Django / Go Fiber'
        : '需要网页访问时再引入 FastAPI',
      tradeoff: web
        ? '引入接口契约、鉴权、超时与跨域配置成本'
        : '后续若要多人远程访问，需要再包一层 API 路由',
    },
    {
      key: '前端开发',
      choices: ['React', 'Vue', 'Svelte', 'Plotly', '命令行', '无需前端'],
      pick: web ? 'React' : data ? 'Plotly' : '命令行',
      why: web
        ? '组件化编排表单、实验对比表与交互式预测图表'
        : data
          ? '几行代码即可生成可缩放交互的预测曲线与残差图'
          : '零界面负担，优先把核心逻辑与测试跑通',
      alternatives: data ? 'Matplotlib / ECharts / React' : 'Vue / Svelte',
      tradeoff: web
        ? '需要维护前后端联调与打包构建流程'
        : '交互复杂度上升后仍需迁移到完整前端框架',
    },
    {
      key: '工程交付',
      choices: [
        '单元测试',
        '集成测试与端到端回归',
        'Git 分支与提交规范',
        'Docker 容器化部署',
        'CI/CD 自动化流水线',
        '结构化日志与性能分析',
      ],
      pick: '单元测试',
      why: '先用小样本固件验证数据清洗、特征防泄漏与预测输出契约',
      alternatives: '集成测试 / CI/CD / Docker',
      tradeoff: '初期需要多花 15% 时间编写测试夹具，但可避免后续反复回归破坏',
    },
  ];
}

export function scaffold(p: EngineeringPlan): EngineeringPlan {
  const data = /数据|训练|模型|预测|csv|分析|股票/i.test(p.goal);
  const steps: [string, string, string][] = [
    ['输入校验', '需求分析', '校验数据格式、必填列与边界异常'],
    [
      p.decisions['数据库']?.choice || '数据访问',
      '数据库',
      '持久化原始记录或实验结果',
    ],
    ...(data
      ? ([
          [
            '特征工程',
            '数据与机器学习',
            '构造滞后/滚动特征，仅在训练集拟合变换',
          ],
          [
            '训练与评估',
            '数据与机器学习',
            '建立基线模型，按时间切分验证 MAE/RMSE',
          ],
        ] as [string, string, string][])
      : ([['核心业务', '编程范式', '封装核心领域规则与模块接口']] as [
          string,
          string,
          string,
        ][])),
    [
      p.decisions['后端开发']?.choice || '业务服务',
      '后端开发',
      '编排业务用例与对外调用接口',
    ],
    [
      p.decisions['前端开发']?.choice || '结果展示',
      '前端开发',
      '展示指标对比与交互可视化',
    ],
    ['边界与集成测试', '工程交付', '验证异常输入与端到端主链路'],
  ];
  const nodes = steps
    .filter(([name, g]) => !name.startsWith('无需') && !p.skipped?.includes(g))
    .map(([title, g, note], i) => ({
      ...newNode(title, i, g, note),
      x: 40 + Math.floor(i / 3) * 280,
      y: 44 + (i % 3) * 134,
    }));
  const edges = nodes
    .slice(1)
    .map((n, i) =>
      n.group === '工程交付'
        ? { from: n.id, to: nodes[i].id, kind: '依赖' as const }
        : { from: nodes[i].id, to: n.id, kind: '数据流' as const },
    );
  return { ...p, nodes, edges };
}

/**
 * Built-in starter matching the spec's end-to-end Stock CSV ML Prediction architecture.
 */
export function stockPredictionExamplePlan(): EngineeringPlan {
  const p = blankPlan('股票 CSV 预测实验系统');
  p.goal =
    '导入股票 CSV 数据、清洗并构造特征、训练预测模型、保存每次实验结果并展示预测曲线。';
  p.constraints =
    '本机单人使用，百万行级日线/分钟线数据，支持离线查询与交互式曲线对比。';
  p.profile = {
    scale: 'medium',
    users: 'single',
    realtime: 'batch',
    surface: 'desktop',
  };
  p.decisions = {
    语言选型: { choice: 'Python', reason: '数据处理与机器学习生态成熟' },
    软件架构: {
      choice: '模块化单体',
      reason: '本机单人运行，保持清晰分层与零运维',
    },
    数据库: {
      choice: 'DuckDB',
      reason: '本地直查 CSV/Parquet，搭配 SQLite 存实验记录',
    },
    后端开发: {
      choice: '本地函数',
      reason: '首版优先跑通本地管线，需要网页访问再包 FastAPI',
    },
    前端开发: { choice: 'Plotly', reason: '交互式缩放对比真实曲线与预测曲线' },
    工程交付: {
      choice: '单元测试',
      reason: '守卫时间切分防数据泄漏与异常 CSV 解析',
    },
  };
  const make = (
    title: string,
    groupName: string,
    note: string,
    x: number,
    y: number,
    templates?: string[],
  ) => ({
    ...newNode(title, 0, groupName, note),
    x,
    y,
    templates,
  });

  const csv = make(
    'CSV 数据源',
    '数据层',
    '只读行情 CSV 文件入口与字段校验',
    36,
    48,
    ['python/CSV 数据读取'],
  );
  const duck = make(
    'DuckDB 查询',
    '数据层',
    '向量化聚合与按日期排序查询',
    36,
    174,
    ['python/DuckDB 本地查询'],
  );
  const clean = make(
    '数据清洗',
    '数据层',
    '去重、缺失值处理与异常价格过滤',
    36,
    300,
    ['python/异常处理与日志'],
  );

  const feat = make(
    '特征工程',
    '算法层',
    '收益率、均线、波动率（仅训练集拟合）',
    316,
    48,
    ['python/函数与类型注解'],
  );
  const train = make(
    '模型训练',
    '算法层',
    'scikit-learn 基线模型封装与可替换策略',
    316,
    174,
    ['python/定义类', 'python/训练与评估'],
  );
  const evalNode = make(
    '模型评估',
    '算法层',
    '时序切分计算 MAE / RMSE / 方向准确率',
    316,
    300,
    ['python/单元测试'],
  );

  const sqlite = make(
    'SQLite 实验记录',
    '存储层',
    '保存超参数、指标与时间戳便于横向对比',
    596,
    108,
    ['python/SQLite 实验仓储', 'sql/建表'],
  );
  const artifact = make(
    '模型文件',
    '存储层',
    '按版本号归档训练好的 Pipeline 产物',
    596,
    240,
    ['python/dataclass'],
  );

  const querySvc = make(
    '查询服务',
    '应用层',
    '按指标排序检索历史实验记录',
    876,
    108,
  );
  const predSvc = make(
    '预测服务',
    '应用层',
    '加载指定版本模型输出预测序列',
    876,
    240,
  );
  const viz = make(
    '可视化页面',
    '应用层',
    'Plotly 展示真实曲线与预测区间对比',
    1148,
    174,
  );

  p.nodes = [
    csv,
    duck,
    clean,
    feat,
    train,
    evalNode,
    sqlite,
    artifact,
    querySvc,
    predSvc,
    viz,
  ];
  p.edges = [
    { from: csv.id, to: duck.id, kind: '数据流' },
    { from: duck.id, to: clean.id, kind: '数据流' },
    { from: clean.id, to: feat.id, kind: '数据流' },
    { from: feat.id, to: train.id, kind: '数据流' },
    { from: train.id, to: evalNode.id, kind: '数据流' },
    { from: evalNode.id, to: sqlite.id, kind: '数据流' },
    { from: train.id, to: artifact.id, kind: '数据流' },
    { from: sqlite.id, to: querySvc.id, kind: '调用' },
    { from: artifact.id, to: predSvc.id, kind: '依赖' },
    { from: querySvc.id, to: viz.id, kind: '数据流' },
    { from: predSvc.id, to: viz.id, kind: '数据流' },
  ];
  return p;
}

/**
 * Full-lifecycle E-Commerce Platform System Design reference case:
 * 6 architectural layers, 17 domain services & data components, acyclic DAG with zero high-fanout warnings.
 */
export function ecommercePlatformExamplePlan(): EngineeringPlan {
  const p = blankPlan('电商平台全链路系统设计');
  p.goal =
    '构建支持高并发商品浏览、搜索推荐、购物车、防超卖扣减库存、分布式下单支付、履约物流与实时经营大盘的电商全链路交易平台。';
  p.constraints =
    '大促峰值 5 万 QPS 读 / 3000 TPS 下单写；核心交易 P99 < 120ms；严防超卖与重复支付；账务与订单强一致，搜索与经营大盘允许秒级最终一致。';
  p.profile = {
    scale: 'large',
    users: 'public',
    realtime: 'near-realtime',
    surface: 'web',
  };
  p.decisions = {
    语言选型: {
      choice: 'Java',
      reason:
        '交易与账务核心采用强类型高吞吐 JVM 生态，前端配合 TypeScript / React',
    },
    软件架构: {
      choice: '领域驱动设计 (DDD)',
      reason:
        '按商品、库存、订单、支付、履约划分限界上下文，通过 MQ 事件解耦非核心链路',
    },
    数据库: {
      choice: 'PostgreSQL',
      reason:
        '订单与账务强事务 ACID；配合 Redis 防超卖、ES 检索与 ClickHouse 经营大盘',
    },
    后端开发: {
      choice: 'Spring Boot',
      reason: '统一网关鉴权、限流熔断、幂等下单与事务消息编排',
    },
    前端开发: {
      choice: 'React',
      reason: '商品详情 SSR 首屏加速，状态机驱动购物车、结算页与支付轮询',
    },
    工程交付: {
      choice: '集成测试与端到端回归',
      reason: '覆盖下单支付契约测试、秒杀防超卖压测与全链路资金对账',
    },
  };

  const make = (
    title: string,
    groupName: string,
    note: string,
    x: number,
    y: number,
    templates?: string[],
  ) => ({
    ...newNode(title, 0, groupName, note),
    x,
    y,
    templates,
  });

  // 1. 接入网关层
  const web = make(
    'Web / 小程序前端',
    '接入网关层',
    '商品详情 SSR、SKU 规格选择、购物车与支付结果轮询',
    36,
    48,
    ['typescript/React 组件', 'typescript/Result 联合类型错误处理'],
  );
  const cdn = make(
    'CDN 与边缘缓存',
    '接入网关层',
    '静态资源与热点商品详情页边缘缓存，削减 80% 读请求',
    36,
    180,
  );
  const gateway = make(
    'API 网关与限流熔断',
    '接入网关层',
    '统一路由、JWT 鉴权、令牌桶限流、防刷风控与灰度分发',
    36,
    312,
    ['typescript/异步查询'],
  );

  // 2. 商品与流量层
  const product = make(
    '商品中心服务',
    '商品与流量层',
    'SPU/SKU 规格建模、类目属性、价格策略与上下架发布',
    326,
    48,
    ['java/类与构造器', 'java/数据记录 (record)'],
  );
  const search = make(
    '搜索与推荐引擎',
    '商品与流量层',
    'Elasticsearch 倒排分词检索、多维筛选排序与个性召回',
    326,
    180,
  );
  const cart = make(
    '购物车服务',
    '商品与流量层',
    'Redis Hash 高速读写与异步落库，实时试算选中商品优惠',
    326,
    312,
  );

  // 3. 交易核心层
  const inventory = make(
    '库存与防超卖服务',
    '交易核心层',
    'Redis Lua 原子预扣减 + 数据库条件更新校验 + 超时回补库存',
    616,
    48,
    ['sql/事务与幂等写入 (UPSERT)'],
  );
  const order = make(
    '订单核心状态机',
    '交易核心层',
    '幂等 Token 防重下单、状态机流转（待支付/已支付/已发货/已取消）与拆单',
    616,
    180,
    ['java/接口与多态', 'java/抽象类'],
  );
  const pricing = make(
    '营销优惠与计价',
    '交易核心层',
    '满减叠加规则、优惠券核销锁定、运费模板与精确分单位结算',
    616,
    312,
    ['java/策略模式'],
  );

  // 4. 支付与履约层
  const payment = make(
    '支付网关与清结算',
    '支付与履约层',
    '对接第三方支付渠道、回调验签幂等落账、防重复扣款与 T+1 对账',
    906,
    48,
    ['java/依赖注入与仓储'],
  );
  const fulfillment = make(
    '仓储与物流履约',
    '支付与履约层',
    '智能分仓寻源、WMS 拣货出库、电子面单与物流轨迹回传',
    906,
    180,
  );
  const notify = make(
    '消息通知与售后',
    '支付与履约层',
    '支付/发货通知推送、逆向退款退货状态机与客服工单联动',
    906,
    312,
  );

  // 5. 数据与消息底座
  const redis = make(
    'Redis 热点缓存',
    '数据与消息底座',
    '热点 SKU 缓存、秒杀库存令牌、布隆过滤器防缓存穿透',
    1196,
    48,
  );
  const pg = make(
    'PostgreSQL 交易主库',
    '数据与消息底座',
    '按用户/订单号分片存储订单、库存流水与账务凭证，保证 ACID',
    1196,
    180,
    ['sql/建表', 'sql/索引优化'],
  );
  const mq = make(
    'MQ 事务消息总线',
    '数据与消息底座',
    '可靠事件投递解耦履约与搜索同步，延迟队列 15 分钟未支付自动关单',
    1196,
    312,
  );

  // 6. 观测与交付层
  const analytics = make(
    'ClickHouse 经营大盘',
    '观测与交付层',
    '实时聚合 GMV、支付转化漏斗、客单价与大促异常告警',
    1486,
    110,
    ['sql/窗口函数'],
  );
  const opsTest = make(
    '压测、对账与集成测试',
    '观测与交付层',
    '核心下单支付集成测试、大促防超卖并发压测、全链路 Trace 与资金对账',
    1486,
    248,
    ['java/CompletableFuture 异步任务'],
  );

  p.nodes = [
    web,
    cdn,
    gateway,
    product,
    search,
    cart,
    inventory,
    order,
    pricing,
    payment,
    fulfillment,
    notify,
    redis,
    pg,
    mq,
    analytics,
    opsTest,
  ];
  p.edges = [
    { from: web.id, to: cdn.id, kind: '调用' },
    { from: web.id, to: gateway.id, kind: '调用' },
    { from: cdn.id, to: product.id, kind: '数据流' },
    { from: gateway.id, to: product.id, kind: '调用' },
    { from: gateway.id, to: search.id, kind: '调用' },
    { from: gateway.id, to: cart.id, kind: '调用' },
    { from: gateway.id, to: order.id, kind: '调用' },
    { from: product.id, to: redis.id, kind: '依赖' },
    { from: product.id, to: mq.id, kind: '数据流' },
    { from: cart.id, to: redis.id, kind: '依赖' },
    { from: cart.id, to: pricing.id, kind: '调用' },
    { from: order.id, to: inventory.id, kind: '调用' },
    { from: order.id, to: pricing.id, kind: '调用' },
    { from: order.id, to: payment.id, kind: '调用' },
    { from: order.id, to: pg.id, kind: '数据流' },
    { from: inventory.id, to: redis.id, kind: '依赖' },
    { from: inventory.id, to: pg.id, kind: '数据流' },
    { from: payment.id, to: pg.id, kind: '数据流' },
    { from: payment.id, to: mq.id, kind: '数据流' },
    { from: mq.id, to: fulfillment.id, kind: '数据流' },
    { from: mq.id, to: notify.id, kind: '数据流' },
    { from: mq.id, to: search.id, kind: '数据流' },
    { from: mq.id, to: analytics.id, kind: '数据流' },
    { from: fulfillment.id, to: notify.id, kind: '调用' },
    { from: pg.id, to: analytics.id, kind: '数据流' },
    { from: opsTest.id, to: order.id, kind: '依赖' },
    { from: opsTest.id, to: payment.id, kind: '依赖' },
    { from: opsTest.id, to: inventory.id, kind: '依赖' },
  ];
  return p;
}

export interface ExampleStarter {
  id: 'stock-ml' | 'ecommerce-full';
  title: string;
  subtitle: string;
  badge: string;
  create: () => EngineeringPlan;
}

export const exampleStarters: ReadonlyArray<ExampleStarter> = [
  {
    id: 'stock-ml',
    title: '股票 CSV 预测实验系统',
    subtitle: 'Python + DuckDB + SQLite + Plotly，本地数据与机器学习闭环',
    badge: '4 层 · 11 模块',
    create: stockPredictionExamplePlan,
  },
  {
    id: 'ecommerce-full',
    title: '电商平台全链路系统设计',
    subtitle: '网关限流、商品搜索、防超卖库存、分布式交易支付、履约与大盘',
    badge: '6 层 · 17 模块',
    create: ecommercePlatformExamplePlan,
  },
];
