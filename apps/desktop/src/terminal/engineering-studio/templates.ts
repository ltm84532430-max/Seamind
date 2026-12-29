import { snippet } from '@codemirror/autocomplete';
import { isolateHistory } from '@codemirror/commands';
import type { EditorView } from 'codemirror';
import type { CodeLanguage } from './model';

export interface CodeTemplate {
  id: string;
  language: CodeLanguage;
  title: string;
  section: string;
  hint: string;
  source: string;
  imports: string[];
  fields: Record<string, string>;
  /** Enables the structured multi-attribute/multi-method class builder in the config drawer. */
  classBuilder?: boolean;
}

export interface ClassBuilderOptions {
  className: string;
  parentClass: string;
  attributes: string;
  methods: string;
  typed: boolean;
  includeInit: boolean;
  includeTest: boolean;
}

export const names: Record<CodeLanguage, string> = {
  python: 'Python',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  java: 'Java',
  c: 'C',
  cpp: 'C++',
  rust: 'Rust',
  sql: 'SQL',
  r: 'R',
};

export const shortNames: Record<CodeLanguage, string> = {
  python: 'Py',
  typescript: 'TS',
  javascript: 'JS',
  java: 'Java',
  c: 'C',
  cpp: 'C++',
  rust: 'Rust',
  sql: 'SQL',
  r: 'R',
};

/**
 * Cross-language idiomatic mapping so switching language immediately highlights
 * how the same software-engineering & scripting concept is written in the active language.
 */
export const crossLanguageIdioms: ReadonlyArray<{
  concept: string;
  byLang: Partial<Record<CodeLanguage, string>>;
}> = [
  {
    concept: '抽象接口',
    byLang: {
      python: 'ABC / Protocol',
      typescript: 'interface',
      javascript: '约定方法 / JSDoc',
      java: 'interface',
      c: '结构体 + 函数指针',
      cpp: '纯虚类 (virtual = 0)',
      rust: 'trait',
      r: 'S3 UseMethod / R6',
    },
  },
  {
    concept: '数据载体',
    byLang: {
      python: '@dataclass / dict',
      typescript: 'type / interface',
      javascript: 'Object / Map',
      java: 'record / class',
      c: 'typedef struct',
      cpp: 'struct / class',
      rust: 'struct + #[derive]',
      sql: 'CREATE TABLE',
      r: 'data.frame / tibble / list',
    },
  },
  {
    concept: '分支与管道',
    byLang: {
      python: 'match / 列表推导式',
      typescript: 'switch / ?. ?? / map',
      javascript: 'switch / ?. ?? / map',
      java: 'switch 表达式 / Stream',
      c: 'switch / 三元 ?:',
      cpp: 'switch / ranges',
      rust: 'match / iter().map()',
      sql: 'CASE WHEN / CTE',
      r: 'if / case_when / |>',
    },
  },
  {
    concept: '错误处理',
    byLang: {
      python: 'try / except / raise',
      typescript: 'Result 联合类型 / try',
      javascript: 'try / catch / Error',
      java: 'Checked / RuntimeException',
      c: '状态码枚举 (int / enum)',
      cpp: 'RAII + std::expected / throw',
      rust: 'Result<T, E> + ?',
      sql: '事务 ROLLBACK',
      r: 'tryCatch / stop / warning',
    },
  },
];

type Spec = [string, string, string, string, string?, boolean?];
const types = '数据类型与集合';
const ops = '运算符与表达式';
const flow = '分支与循环';
const fn = '函数与闭包';
const oo = '结构体 / 类与抽象';
const io = '数据、模式与工程';

const specs: Record<CodeLanguage, Spec[]> = {
  python: [
    // 1. 数据类型与集合
    [
      types,
      '基础数据类型与变量',
      '标量类型注解与常用字面量初始化',
      '«名称:name»: str = "«文本:demo»"\n«计数:count»: int = «整数:10»\n«权重:weight»: float = «浮点:0.85»\n«开关:enabled»: bool = True',
    ],
    [
      types,
      '集合容器 (list / dict / set)',
      '构建列表、键值映射与去重集合',
      '«列表:items»: list[float] = [1.0, 2.5, 3.8]\n«字典:metrics»: dict[str, float] = {"«键:mae»": 0.12}\n«集合:tags»: set[str] = {"train", "valid"}',
    ],
    [
      types,
      '元组与解包',
      '不可变记录与星号解包赋值',
      '«记录:point»: tuple[int, int] = («x:10», «y:20»)\nfirst, *rest = «序列:items»',
    ],
    // 2. 运算符与表达式
    [
      ops,
      '比较、逻辑与三元运算符',
      '链式范围比较、短路逻辑与条件表达式',
      '«有效:in_range» = «下界:0» <= «值:score» <= «上界:100» and «标志:active»\n«标签:status» = "pass" if «有效:in_range» else "reject"',
    ],
    [
      ops,
      '列表与字典推导式',
      '用单行声明式过滤并变换集合',
      '«结果:cleaned» = [x * «倍数:2» for x in «集合:values» if x is not None]\n«映射:index» = {k: v for k, v in «键值:pairs» if v > 0}',
    ],
    // 3. 分支与循环
    [
      flow,
      'if / elif / else 条件分支',
      '多条件阶梯判断与兜底处理',
      'if «条件1:score >= 90»:\n    «动作1:grade = "A"»\nelif «条件2:score >= 60»:\n    «动作2:grade = "B"»\nelse:\n    «兜底:grade = "C"»',
    ],
    [
      flow,
      'match 模式匹配分支',
      '按结构与值精准匹配多态分支 (Python 3.10+)',
      'match «目标:command»:\n    case "«分支1:train»":\n        «处理1:run_train()»\n    case "«分支2:eval»":\n        «处理2:run_eval()»\n    case _:\n        raise ValueError(f"Unknown: {«目标:command»}")',
    ],
    [
      flow,
      '循环与条件',
      '筛选可用元素',
      'for «元素:item» in «集合:items»:\n    if «元素:item» is not None:\n        print(«元素:item»)',
    ],
    [
      flow,
      'for / enumerate / zip 遍历',
      '带下标或并行遍历多列序列',
      'for idx, («左:a», «右:b») in enumerate(zip(«序列A:xs», «序列B:ys»)):\n    print(f"{idx}: {«左:a»} -> {«右:b»}")',
    ],
    [
      flow,
      'while 循环与 break / continue',
      '基于收敛条件或重试上限循环控制',
      '«步骤:step» = 0\nwhile «步骤:step» < «上限:10»:\n    «步骤:step» += 1\n    if «跳过条件:step % 2 == 0»:\n        continue\n    if «终止条件:step > 7»:\n        break',
    ],
    // 4. 函数与闭包
    [
      fn,
      '函数与类型注解',
      '无副作用的数据变换与清晰契约',
      'def «函数:transform»(«参数:value»: float) -> float:\n    return «参数:value»',
    ],
    [
      fn,
      '默认参数与可变参数 (*args / **kwargs)',
      '灵活接收配置项且避免可变默认值陷阱',
      'def «函数:run_job»(«必填:name»: str, «默认:limit»: int = 100, **options: object) -> dict[str, object]:\n    return {"name": «必填:name», "limit": «默认:limit», **options}',
    ],
    [
      fn,
      'Lambda 与高阶函数',
      '内联匿名函数配合 sorted / filter / map',
      '«排序后:ordered» = sorted(«集合:records», key=lambda «元素:row»: «元素:row»["«字段:score»"], reverse=True)',
    ],
    [
      fn,
      '迭代器与生成器',
      '流式逐项产出，节省内存',
      'def «函数:valid_items»(«集合:items»):\n    for item in «集合:items»:\n        if item is not None:\n            yield item',
    ],
    [
      fn,
      '装饰器',
      '透明包装耗时统计或日志，保留原函数元信息',
      'def «函数:trace»(«参数:func»):\n    @wraps(«参数:func»)\n    def wrapper(*args, **kwargs):\n        print(«参数:func».__name__)\n        return «参数:func»(*args, **kwargs)\n    return wrapper',
      'from functools import wraps',
    ],
    [
      fn,
      '异步函数',
      '等待异步 I/O 调用',
      'async def «函数:load»(«参数:client»):\n    return await «参数:client».fetch()',
    ],
    // 5. 结构体 / 类与抽象
    [
      oo,
      '定义类',
      '支持配置类名、父类、多属性、多方法与可选测试',
      'class «类名:ModelTrainer»:\n    def __init__(self, «属性:model»):\n        self.«属性:model» = «属性:model»\n\n    def «方法:predict»(self, «参数:features»):\n        raise NotImplementedError',
      undefined,
      true,
    ],
    [
      oo,
      '构造函数 __init__',
      '拖入类体，初始化实例状态',
      'def __init__(self, «属性:model», «属性2:dataset»):\n    self.«属性:model» = «属性:model»\n    self.«属性2:dataset» = «属性2:dataset»',
    ],
    [
      oo,
      '实例属性 / 类属性',
      '区分所有实例共享的类属性与实例独立状态',
      '«类属性:version»: str = "v1"\n\ndef __init__(self, «属性:name»: str):\n    self.«属性:name» = «属性:name»',
    ],
    [
      oo,
      '实例方法',
      '拖入类体，读取或更新当前实例状态',
      'def «方法:evaluate»(self, «参数:features»):\n    return self.«属性:model».predict(«参数:features»)',
    ],
    [
      oo,
      '静态方法',
      '拖入类体，无需实例状态',
      '@staticmethod\ndef «方法:valid»(«参数:value»):\n    return «参数:value» is not None',
    ],
    [
      oo,
      '类方法',
      '拖入类体，提供工厂/命名构造器',
      '@classmethod\ndef «方法:from_config»(cls, «参数:config»: dict):\n    return cls(**«参数:config»)',
    ],
    [
      oo,
      '封装与 property',
      '拖入类体，对外暴露只读或校验属性',
      '@property\ndef «属性:value»(self):\n    return self._«属性:value»',
    ],
    [
      oo,
      '继承与重写',
      '复用并扩展父类行为',
      'class «类名:Child»(«父类:Parent»):\n    def «方法:run»(self):\n        return super().«方法:run»()',
    ],
    [
      oo,
      '多态分发',
      '面向统一契约调用不同模型或处理器',
      'def «函数:run_all»(«集合:predictors», «参数:features»):\n    return [item.«方法:predict»(«参数:features») for item in «集合:predictors»]',
    ],
    [
      oo,
      '抽象类与多态',
      '子类必须实现抽象方法',
      'class «类名:Predictor»(ABC):\n    @abstractmethod\n    def «方法:predict»(self, features):\n        ...',
      'from abc import ABC, abstractmethod',
    ],
    [
      oo,
      'Protocol 接口',
      '结构化鸭子类型接口，无需显式继承',
      'class «类名:Repository»(Protocol):\n    def «方法:save»(self, item: object) -> None: ...',
      'from typing import Protocol',
    ],
    [
      oo,
      '组合与依赖注入',
      '通过构造参数注入可替换仓储或模型',
      'class «类名:Service»:\n    def __init__(self, «依赖:repository»):\n        self.«依赖:repository» = «依赖:repository»\n\n    def save(self, item):\n        self.«依赖:repository».save(item)',
    ],
    [
      oo,
      'dataclass',
      '生成标准数据对象与相等性比较',
      '@dataclass\nclass «类名:Run»:\n    «属性:score»: float',
      'from dataclasses import dataclass',
    ],
    // 6. 数据、模式与工程
    [
      io,
      '策略与工厂模式',
      '按名称分发不同算法实现，消除长分支',
      'STRATEGIES = {\n    "«键:ridge»": «实现:train_ridge»,\n}\n\ndef «函数:make_strategy»(name: str):\n    if name not in STRATEGIES:\n        raise ValueError(f"Unknown strategy: {name}")\n    return STRATEGIES[name]',
    ],
    [
      io,
      'CSV 数据读取',
      '使用标准库逐行读取字典',
      'def «函数:read_rows»(«路径:path»):\n    with open(«路径:path», encoding="utf-8-sig", newline="") as stream:\n        yield from csv.DictReader(stream)',
      'import csv',
    ],
    [
      io,
      'DuckDB 本地查询',
      '向量化 SQL 直查本地 CSV / Parquet',
      'def «函数:query_csv»(«路径:path»: str):\n    return duckdb.sql(f"SELECT * FROM read_csv_auto(\'{«路径:path»}\') LIMIT 100").df()',
      'import duckdb',
    ],
    [
      io,
      'SQLite 实验仓储',
      '嵌入式单文件记录实验指标与参数',
      'class «类名:RunRepository»:\n    def __init__(self, «路径:db_path»: str):\n        self.conn = sqlite3.connect(«路径:db_path»)\n        self.conn.execute("CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY, score REAL)")\n\n    def save(self, score: float) -> None:\n        with self.conn:\n            self.conn.execute("INSERT INTO runs(score) VALUES (?)", (score,))',
      'import sqlite3',
    ],
    [
      io,
      '异常处理与日志',
      '记录解析失败并抛出原始错误',
      'try:\n    «结果:number» = float(«输入:value»)\nexcept (ValueError, TypeError):\n    logging.exception("数值转换失败")\n    raise',
      'import logging',
    ],
    [
      io,
      '单元测试',
      '验证边界输入与期望输出',
      'def test_«函数:transform»():\n    assert «函数:transform»(«输入:1») == «期望:1»',
    ],
    [
      io,
      '训练与评估',
      '依赖 scikit-learn，使用独立测试集评估',
      '«模型:model» = Ridge(alpha=1.0)\n«模型:model».fit(«特征:X_train», «目标:y_train»)\nprint(«模型:model».score(X_test, y_test))',
      'from sklearn.linear_model import Ridge',
    ],
  ],

  typescript: [
    // 1. 数据类型与集合
    [
      types,
      '基础数据类型与字面量联合',
      '精确约束原始类型、枚举状态与只读数组',
      'type «状态:Status» = "idle" | "running" | "done";\nconst «名称:label»: string = "«文本:demo»";\nconst «数值:scores»: readonly number[] = [0.82, 0.91];',
    ],
    [
      types,
      'Map / Set 与 Record 映射',
      '强类型键值索引与集合去重',
      'const «索引:lookup» = new Map<string, number>([["«键:alpha»", 1]]);\nconst «表:weights»: Record<string, number> = { «键:alpha»: 0.5 };',
    ],
    // 2. 运算符与表达式
    [
      ops,
      '可选链 (?.)、空值合并 (??) 与解构',
      '安全读取嵌套属性并不可变展开更新对象',
      'const «值:limit» = «配置:config»?.«字段:limit» ?? «默认:50»;\nconst «副本:next» = { ...«配置:config», «字段:limit»: «值:limit» };',
    ],
    [
      ops,
      '三元与逻辑短路运算符',
      '紧凑表达条件取值与类型收窄',
      'const «标签:badge» = «条件:score >= 0.8» ? "high" : "low";\nconst «提示:note» = «开关:debug» && `score=${«分数:score»}`;',
    ],
    // 3. 分支与循环
    [
      flow,
      'if / else if / else 条件分支',
      '条件判断与提前返回守护',
      'if («条件1:value <= 0») {\n  return «分支1:0»;\n} else if («条件2:value < 10») {\n  return «分支2:value * 2»;\n} else {\n  return «兜底:value»;\n}',
    ],
    [
      flow,
      'switch 穷尽分支检查',
      '结合 never 在编译期保证覆盖全部联合分支',
      'switch («状态:stage») {\n  case "«分支1:init»":\n    return «值1:0»;\n  case "«分支2:done»":\n    return «值2:1»;\n  default: {\n    const _never: never = «状态:stage»;\n    return _never;\n  }\n}',
    ],
    [
      flow,
      'for...of 与 map / filter / reduce',
      '遍历或不可变管道处理数组',
      'const «结果:total» = «集合:items»\n  .filter((x) => x > «阈值:0»)\n  .reduce((acc, x) => acc + x, 0);',
    ],
    [
      flow,
      'Result 联合类型错误处理',
      '以判别联合类型显式表达成功或失败',
      'export type «类型:Result»<T> = { ok: true; value: T } | { ok: false; error: string };',
    ],
    // 4. 函数与闭包
    [
      fn,
      '函数定义与默认参数',
      '清晰入参类型、默认值与显式返回类型',
      'export function «函数:scale»(«参数:value»: number, «因子:factor» = 1): number {\n  return «参数:value» * «因子:factor»;\n}',
    ],
    [
      fn,
      '泛型函数',
      '保留输入与输出精确类型',
      'export function «函数:identity»<T>(«参数:value»: T): T {\n  return «参数:value»;\n}',
    ],
    // 5. 结构体 / 类与抽象
    [
      oo,
      '类型与接口',
      '定义模块间稳定调用契约',
      'export interface «接口:Predictor» {\n  «方法:predict»(input: number[]): number;\n}',
    ],
    [
      oo,
      '类与构造函数',
      '支持配置类名、属性、方法与测试',
      'export class «类名:ModelTrainer» {\n  constructor(private readonly «属性:weight»: number) {}\n\n  «方法:predict»(x: number): number {\n    return x * this.«属性:weight»;\n  }\n}',
      undefined,
      true,
    ],
    [
      oo,
      '抽象类与多态',
      '封装公共流程，要求子类实现核心步骤',
      'export abstract class «类名:BaseRunner» {\n  abstract «方法:execute»(input: number[]): number;\n}',
    ],
    [
      oo,
      '组合与依赖注入',
      '依赖抽象接口而非具体存储实现',
      'export class «类名:ExperimentService» {\n  constructor(private readonly «依赖:repo»: { save(score: number): void }) {}\n  record(score: number): void {\n    this.«依赖:repo».save(score);\n  }\n}',
    ],
    // 6. 数据、模式与工程
    [
      io,
      '策略模式',
      '通过映射表切换不同算法策略',
      'const «策略表:strategies»: Record<string, (x: number) => number> = {\n  «名称:linear»: (x) => x * 2,\n};',
    ],
    [
      io,
      '异步查询',
      '先检查 HTTP 状态，再解析 JSON',
      'async function «函数:load»(«参数:url»: string): Promise<unknown> {\n  const response = await fetch(«参数:url»);\n  if (!response.ok) throw new Error(response.statusText);\n  return response.json();\n}',
    ],
    [
      io,
      'React 组件',
      '用于 .tsx 界面展示组件',
      'export function «组件:RunList»({ «参数:items» }: { «参数:items»: string[] }) {\n  return <ul>{«参数:items».map((item) => <li key={item}>{item}</li>)}</ul>;\n}',
    ],
    [
      io,
      'Vitest 单元测试',
      '验证核心逻辑行为',
      'describe("«模块:predictor»", () => {\n  it("returns expected value", () => {\n    expect(«调用:predict(2)»).toBe(«期望:4»);\n  });\n});',
      "import { describe, expect, it } from 'vitest';",
    ],
  ],

  javascript: [
    // 1. 数据类型与集合
    [
      types,
      '基础数据类型与集合 (Array / Map / Set)',
      '声明常量、数组、键值 Map 与唯一 Set',
      'const «数组:items» = [1, 2, 3];\nconst «映射:counts» = new Map([["«键:ok»", 1]]);\nconst «集合:unique» = new Set(«数组:items»);',
    ],
    // 2. 运算符与表达式
    [
      ops,
      '解构、展开与空值合并 (?? / ?.)',
      '安全读取默认值并创建浅拷贝对象',
      'const { «字段:name» = "anonymous", ...rest } = «对象:payload» ?? {};\nconst «上限:limit» = «配置:opts»?.limit ?? 20;',
    ],
    // 3. 分支与循环
    [
      flow,
      'if / else 与 switch 分支',
      '条件分发与清晰默认处理',
      'if («条件:score >= 60») {\n  console.log("«通过:pass»");\n} else {\n  console.log("«失败:fail»");\n}',
    ],
    [
      flow,
      '循环与条件',
      '过滤空值并处理元素',
      'for (const «元素:item» of «集合:items») {\n  if («元素:item» != null) console.log(«元素:item»);\n}',
    ],
    [
      flow,
      'try / catch / finally 异常分支',
      '安全解析外部输入并保证收尾释放',
      'try {\n  const «结果:data» = JSON.parse(«输入:raw»);\n  return «结果:data»;\n} catch (err) {\n  console.error("解析失败", err);\n  return null;\n}',
    ],
    // 4. 函数与闭包
    [
      fn,
      '箭头函数',
      '不可变映射集合',
      'const «函数:transform» = («集合:items») => «集合:items».map((x) => x * 2);',
    ],
    [
      fn,
      '闭包计数器 / 状态封装',
      '通过词法作用域保留私有状态',
      'function «函数:createCounter»(«初始:start» = 0) {\n  let value = «初始:start»;\n  return () => ++value;\n}',
    ],
    [
      fn,
      'Promise.all 并发任务',
      '并行等待多个异步请求',
      'const «结果:results» = await Promise.all(«任务:urls».map((u) => fetch(u).then((r) => r.json())));',
    ],
    // 5. 结构体 / 类与抽象
    [
      oo,
      '类与方法',
      '封装实例状态与行为',
      'class «类名:Model» {\n  constructor(«属性:weight») {\n    this.«属性:weight» = «属性:weight»;\n  }\n  «方法:predict»(x) {\n    return x * this.«属性:weight»;\n  }\n}',
      undefined,
      true,
    ],
    [
      oo,
      '私有字段与 getter',
      '利用 # 私有字段保护内部不变量',
      'class «类名:Counter» {\n  #«属性:value» = 0;\n  get value() { return this.#«属性:value»; }\n  increment() { this.#«属性:value» += 1; }\n}',
    ],
    // 6. 数据、模式与工程
    [
      io,
      '异步查询',
      '处理非成功 HTTP 状态',
      'async function «函数:load»(«参数:url») {\n  const res = await fetch(«参数:url»);\n  if (!res.ok) throw new Error(res.statusText);\n  return res.json();\n}',
    ],
    [
      io,
      '工厂函数',
      '按配置构造实例，无需暴露 new 细节',
      'export function «函数:createModel»(«参数:weight» = 1) {\n  return { predict: (x) => x * «参数:weight» };\n}',
    ],
    [
      io,
      '观察者事件总线',
      '订阅状态变更并返回取消订阅函数',
      'function «函数:createBus»() {\n  const listeners = new Set();\n  return {\n    on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },\n    emit: (payload) => listeners.forEach((fn) => fn(payload)),\n  };\n}',
    ],
  ],

  java: [
    // 1. 数据类型与集合
    [
      types,
      '基础数据类型与集合 (List / Map)',
      '原始类型、不可变列表与 HashMap',
      'int «计数:count» = «整数:10»;\ndouble «权重:weight» = «浮点:0.75»;\nList<String> «列表:items» = new ArrayList<>(List.of("a", "b"));\nMap<String, Double> «映射:scores» = new HashMap<>();',
      'import java.util.ArrayList;\nimport java.util.HashMap;\nimport java.util.List;\nimport java.util.Map;',
    ],
    // 2. 运算符与表达式
    [
      ops,
      '三元运算符与 Stream 管道表达式',
      '声明式过滤、映射与聚合统计',
      'double «总计:sum» = «集合:values».stream()\n    .filter(x -> x > «阈值:0.0»)\n    .mapToDouble(x -> x * «倍数:2.0»)\n    .sum();',
    ],
    // 3. 分支与循环
    [
      flow,
      'if / else 与 switch 表达式',
      'Java 14+ 箭头 switch 返回值表达式',
      'String «标签:label» = switch («状态:code») {\n    case 1 -> "ready";\n    case 2 -> "running";\n    default -> "unknown";\n};',
    ],
    [
      flow,
      'for-each 与 while 循环',
      '增强 for 遍历集合与条件退出',
      'for (var «元素:item» : «集合:items») {\n    if («元素:item» == null) continue;\n    System.out.println(«元素:item»);\n}',
    ],
    // 4. 函数与闭包
    [
      fn,
      '静态泛型方法',
      '拖入类体，复用类型参数',
      'static <T> T «方法:identity»(T «参数:value») {\n    return «参数:value»;\n}',
    ],
    [
      fn,
      'CompletableFuture 异步任务',
      '异步编排并合并结果',
      'CompletableFuture<Double> «变量:task» = CompletableFuture.supplyAsync(() -> «计算:1.0»);',
      'import java.util.concurrent.CompletableFuture;',
    ],
    // 5. 结构体 / 类与抽象
    [
      oo,
      '类与构造器',
      '封装不可变字段与实例方法',
      'class «类名:Model» {\n    private final double «属性:weight»;\n    «类名:Model»(double «属性:weight») { this.«属性:weight» = «属性:weight»; }\n    double «方法:predict»(double x) { return x * «属性:weight»; }\n}',
      undefined,
      true,
    ],
    [
      oo,
      '接口与多态',
      '分离契约与具体算法实现',
      'interface «接口:Predictor» {\n    double «方法:predict»(double x);\n}',
    ],
    [
      oo,
      '抽象类',
      '模板方法模式固定骨架步骤',
      'abstract class «类名:BasePipeline» {\n    final double run(double x) { return «方法:compute»(x); }\n    protected abstract double «方法:compute»(double x);\n}',
    ],
    [
      oo,
      '数据记录 (record)',
      '不可变值载体，适用于 Java 16+',
      'record «类名:Run»(long id, double «属性:score») {}',
    ],
    // 6. 数据、模式与工程
    [
      io,
      '策略模式',
      '利用函数式接口注入不同算法',
      'Map<String, DoubleUnaryOperator> «策略表:strategies» = Map.of("«名称:linear»", x -> x * 2.0);',
      'import java.util.Map;\nimport java.util.function.DoubleUnaryOperator;',
    ],
    [
      io,
      '依赖注入与仓储',
      '通过构造函数注入仓储接口',
      'class «类名:RunService» {\n    private final «接口:RunRepository» repo;\n    «类名:RunService»(«接口:RunRepository» repo) { this.repo = repo; }\n}',
    ],
  ],

  c: [
    // 1. 数据类型与集合
    [
      types,
      '基础数据类型、数组与指针',
      '显式位宽整数、浮点数组与指针遍历起点',
      'int32_t «计数:count» = «整数:4»;\ndouble «数组:values»[4] = {1.0, 2.0, 3.0, 4.0};\ndouble *«指针:ptr» = «数组:values»;',
      '#include <stdint.h>',
    ],
    // 2. 运算符与表达式
    [
      ops,
      '位运算与三元条件运算符',
      '掩码位操作与紧凑上下界裁剪',
      'unsigned int «掩码:flags» = (1u << «位:2») | (1u << «位2:0»);\ndouble «裁剪:clamped» = («值:x» > «上限:1.0») ? «上限:1.0» : «值:x»;',
    ],
    // 3. 分支与循环
    [
      flow,
      'if / else 与 switch 分支',
      '清晰的状态码分支分发',
      'switch («状态:code») {\n    case 0:\n        break;\n    case -1:\n        return -1;\n    default:\n        return -2;\n}',
    ],
    [
      flow,
      '遍历数组',
      '用显式长度限定边界',
      'for (size_t i = 0; i < «长度:count»; ++i) {\n    «数组:values»[i] *= 2;\n}',
      '#include <stddef.h>',
    ],
    [
      flow,
      'while 条件循环',
      '带最大步数防护的循环控制',
      'size_t «索引:i» = 0;\nwhile («索引:i» < «长度:count» && «数组:values»[«索引:i»] > 0.0) {\n    ++«索引:i»;\n}',
      '#include <stddef.h>',
    ],
    // 4. 函数与闭包
    [
      fn,
      '函数',
      '显式声明参数与返回值',
      'double «函数:transform»(double «参数:x») {\n    return «参数:x»;\n}',
    ],
    [
      fn,
      '函数指针策略',
      '把行为作为参数传入',
      'typedef double (*«类型:Strategy»)(double);\ndouble «函数:apply»(«类型:Strategy» fn, double x) {\n    return fn(x);\n}',
    ],
    // 5. 结构体 / 类与抽象
    [
      oo,
      '结构体',
      '组织紧密关联的数据字段（支持字段/方法构造器）',
      'typedef struct {\n    double «属性:weight»;\n} «类型:Model»;',
      undefined,
      true,
    ],
    [
      oo,
      '结构体与函数指针接口',
      '在 C 中实现类似面向对象的多态接口',
      'typedef struct {\n    void *ctx;\n    double (*«方法:predict»)(void *ctx, double x);\n} «类型:Predictor»;',
    ],
    // 6. 数据、模式与工程
    [
      io,
      '错误码状态枚举',
      '以显式状态码传递错误而非隐藏异常',
      'typedef enum {\n    «成功:STATUS_OK» = 0,\n    «失败:STATUS_INVALID» = -1\n} «类型:Status»;',
    ],
    [
      io,
      '动态内存分配与释放',
      '检查 calloc 返回值并配对 free',
      'double *«变量:buf» = (double *)calloc(«长度:count», sizeof(double));\nif (!«变量:buf») return -1;\nfree(«变量:buf»);',
      '#include <stdlib.h>',
    ],
  ],

  cpp: [
    // 1. 数据类型与集合
    [
      types,
      '动态数组',
      '容器自动管理连续内存',
      'std::vector<«类型:double»> «数组:values»;',
      '#include <vector>',
    ],
    [
      types,
      '哈希表与字符串 (unordered_map / string)',
      '常数时间键值查找与标准字符串',
      'std::unordered_map<std::string, double> «表:metrics»{{"«键:loss»", 0.15}};',
      '#include <string>\n#include <unordered_map>',
    ],
    // 2. 运算符与表达式
    [
      ops,
      '三元、引用与结构化绑定',
      'C++17 结构化绑定解包键值对与范围裁剪',
      'const auto «裁剪:clamped» = («值:x» < «下界:0.0») ? «下界:0.0» : «值:x»;\nfor (const auto& [k, v] : «表:metrics») {\n    (void)k; (void)v;\n}',
    ],
    // 3. 分支与循环
    [
      flow,
      'if 初始化语句与范围 for 循环',
      'C++17 带作用域的 if 检查与零拷贝引用遍历',
      'if (auto it = «表:metrics».find("«键:loss»"); it != «表:metrics».end()) {\n    it->second *= 0.9;\n}\nfor (const auto& «元素:v» : «数组:values») {\n    if («元素:v» <= 0.0) continue;\n}',
    ],
    // 4. 函数与闭包
    [
      fn,
      '泛型函数',
      '编译期实例化零开销泛型',
      'template<typename T>\nT «函数:identity»(T «参数:value») {\n    return «参数:value»;\n}',
    ],
    [
      fn,
      'Lambda 闭包表达式',
      '捕获局部变量作为算法回调',
      'auto «闭包:scale» = [«因子:factor»](double x) noexcept -> double {\n    return x * «因子:factor»;\n};',
    ],
    // 5. 结构体 / 类与抽象
    [
      oo,
      '类与构造器',
      '使用成员初始化列表与 const 成员函数',
      'class «类名:Model» {\n    double «属性:weight»;\npublic:\n    explicit «类名:Model»(double w) : «属性:weight»(w) {}\n    double «方法:predict»(double x) const { return x * «属性:weight»; }\n};',
      undefined,
      true,
    ],
    [
      oo,
      '抽象接口',
      '纯虚函数与虚析构，支持多态',
      'struct «类型:Predictor» {\n    virtual ~«类型:Predictor»() = default;\n    virtual double «方法:predict»(double x) const = 0;\n};',
    ],
    [
      oo,
      'RAII 资源封装',
      '析构函数自动释放底层资源，禁用意外拷贝',
      'class «类名:ScopedHandle» {\npublic:\n    «类名:ScopedHandle»(const «类名:ScopedHandle»&) = delete;\n    «类名:ScopedHandle»& operator=(const «类名:ScopedHandle»&) = delete;\n    ~«类名:ScopedHandle»() noexcept {}\n};',
    ],
    // 6. 数据、模式与工程
    [
      io,
      '智能指针依赖注入',
      '用 unique_ptr 明确独占所有权',
      'class «类名:Service» {\n    std::unique_ptr<«接口:Predictor»> «依赖:model»;\npublic:\n    explicit «类名:Service»(std::unique_ptr<«接口:Predictor»> m) : «依赖:model»(std::move(m)) {}\n};',
      '#include <memory>',
    ],
    [
      io,
      '策略模式 (std::function)',
      '按需注入可调用策略函数',
      'using «类型:Strategy» = std::function<double(double)>;',
      '#include <functional>',
    ],
  ],

  rust: [
    // 1. 数据类型与集合
    [
      types,
      '标量、Vec 与 HashMap 集合',
      '不可变/可变绑定、动态数组与哈希表',
      'let «计数:count»: usize = «整数:8»;\nlet mut «数组:values»: Vec<f64> = vec![1.0, 2.5, 4.0];\nlet mut «表:scores» = HashMap::<String, f64>::new();\n«表:scores».insert("«键:acc»".into(), 0.94);',
      'use std::collections::HashMap;',
    ],
    // 2. 运算符与表达式
    [
      ops,
      '借用、切片与 Option / Result 链式运算',
      '安全解包默认值与切片引用',
      'let «切片:slice»: &[f64] = &«数组:values»[..«长度:2»];\nlet «值:first» = «切片:slice».first().copied().unwrap_or(«默认:0.0»);',
    ],
    // 3. 分支与循环
    [
      flow,
      '枚举与模式匹配',
      '编译期穷尽所有状态分支',
      'enum «类型:JobState» { Pending, Running, Done(f64) }\nfn «函数:describe»(s: &«类型:JobState») -> &\'static str {\n    match s {\n        «类型:JobState»::Pending => "pending",\n        «类型:JobState»::Running => "running",\n        «类型:JobState»::Done(_) => "done",\n    }\n}',
    ],
    [
      flow,
      'if let / for / while 循环控制',
      '解构 Option 分支与区间遍历',
      'if let Some(«值:top») = «数组:values».first() {\n    for (idx, v) in «数组:values».iter().enumerate() {\n        if *v > *«值:top» { println!("{idx}: {v}"); }\n    }\n}',
    ],
    [
      flow,
      '迭代器链式变换',
      '零中间分配惰性过滤与映射',
      'let «结果:out»: Vec<f64> = «集合:values».iter().copied().filter(|x| *x > 0.0).map(|x| x * 2.0).collect();',
    ],
    // 4. 函数与闭包
    [
      fn,
      '泛型函数',
      '保持所有权与静态类型安全',
      'fn «函数:identity»<T>(«参数:value»: T) -> T {\n    «参数:value»\n}',
    ],
    [
      fn,
      '闭包与 Fn 约束函数',
      '以零开销泛型接收任意闭包变换',
      'fn «函数:apply_all»<F: Fn(f64) -> f64>(«集合:xs»: &[f64], f: F) -> Vec<f64> {\n    «集合:xs».iter().copied().map(f).collect()\n}',
    ],
    // 5. 结构体 / 类与抽象
    [
      oo,
      '结构体与 impl',
      '组织字段与关联方法',
      'struct «类型:Model» { «属性:weight»: f64 }\nimpl «类型:Model» {\n    fn «方法:predict»(&self, x: f64) -> f64 { self.«属性:weight» * x }\n}',
      undefined,
      true,
    ],
    [
      oo,
      'trait 接口',
      '定义零开销或动态分发行为约束',
      'trait «接口:Predictor» {\n    fn «方法:predict»(&self, x: f64) -> f64;\n}',
    ],
    [
      oo,
      '依赖注入仓储',
      '使用泛型 trait 约束注入可测试存储',
      'struct «类型:Service»<R: «接口:Repository»> {\n    «依赖:repo»: R,\n}',
    ],
    // 6. 数据、模式与工程
    [
      io,
      'Result 错误传递',
      '使用 ? 运算符简洁向上传递错误',
      'fn «函数:load»(«路径:path»: &str) -> std::io::Result<String> {\n    let text = std::fs::read_to_string(«路径:path»)?;\n    Ok(text)\n}',
    ],
    [
      io,
      'Tokio 异步函数',
      '异步非阻塞 I/O 处理',
      'async fn «函数:fetch»(«参数:id»: u64) -> Result<String, String> {\n    Ok(format!("run-{«参数:id»}"))\n}',
    ],
    [
      io,
      '单元测试',
      '内联 #[cfg(test)] 模块验证核心逻辑',
      '#[cfg(test)]\nmod tests {\n    use super::*;\n    #[test]\n    fn «测试:works»() {\n        assert_eq!(«调用:2 + 2», «期望:4»);\n    }\n}',
    ],
  ],

  sql: [
    // 1. 数据类型与集合
    [
      types,
      '建表',
      '包含主键与非空约束',
      'CREATE TABLE «表:runs» (\n  id INTEGER PRIMARY KEY,\n  «字段:score» REAL NOT NULL\n);',
    ],
    [
      types,
      '列类型与检查约束 (CHECK / DEFAULT)',
      '定义数值、文本、时间戳与合法范围约束',
      "CREATE TABLE «表:orders» (\n  id BIGINT PRIMARY KEY,\n  «金额:amount» NUMERIC(12, 2) NOT NULL CHECK («金额:amount» >= 0),\n  «状态:status» TEXT NOT NULL DEFAULT 'pending',\n  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP\n);",
    ],
    // 2. 运算符与表达式
    [
      ops,
      '比较、范围与空值运算 (BETWEEN / IN / COALESCE)',
      '处理区间筛选、集合匹配与 NULL 兜底',
      "SELECT id, COALESCE(«字段:score», 0) AS safe_score\nFROM «表:runs»\nWHERE «字段:score» BETWEEN «下界:0.5» AND «上界:1.0»\n  AND «分组:model» IN ('ridge', 'xgb');",
    ],
    // 3. 分支与循环
    [
      flow,
      'CASE WHEN 条件分支',
      '在查询层按阈值分段打标',
      "SELECT id,\n  CASE\n    WHEN «字段:score» >= «高阈:0.9» THEN 'excellent'\n    WHEN «字段:score» >= «中阈:0.7» THEN 'good'\n    ELSE 'review'\n  END AS «别称:tier»\nFROM «表:runs»;",
    ],
    [
      flow,
      '递归 CTE 循环',
      '用 WITH RECURSIVE 生成序列或遍历树形层级',
      'WITH RECURSIVE «序列:seq»(n) AS (\n  SELECT 1\n  UNION ALL\n  SELECT n + 1 FROM «序列:seq» WHERE n < «上限:10»\n)\nSELECT n FROM «序列:seq»;',
    ],
    // 4. 函数与闭包
    [
      fn,
      '分组统计',
      '按维度聚合均值与计数',
      'SELECT «分组:model», COUNT(*) AS n, AVG(«字段:score») AS avg_score\nFROM «表:runs»\nGROUP BY «分组:model»;',
    ],
    [
      fn,
      '窗口函数',
      '按分组排名而不折叠明细行',
      'SELECT *, ROW_NUMBER() OVER (\n  PARTITION BY «分组:model» ORDER BY «字段:score» DESC\n) AS rank_no FROM «表:runs»;',
    ],
    // 5. 结构体 / 类与抽象 (视图与关系结构)
    [
      oo,
      '视图 (CREATE VIEW)',
      '封装复用查询契约，解耦下游报表',
      'CREATE OR REPLACE VIEW «视图:v_top_runs» AS\nSELECT id, «字段:score» FROM «表:runs» WHERE «字段:score» >= «阈值:0.8»;',
    ],
    // 6. 数据、模式与工程
    [
      io,
      '索引优化',
      '为高频过滤与排序字段建索引',
      'CREATE INDEX IF NOT EXISTS idx_«表:runs»_«字段:created_at» ON «表:runs» («字段:created_at» DESC);',
    ],
    [
      io,
      '条件查询',
      '指定字段、条件和排序',
      'SELECT id, «字段:score»\nFROM «表:runs»\nWHERE «字段:score» > «阈值:0»\nORDER BY «字段:score» DESC;',
    ],
    [
      io,
      '关联查询',
      '保留没有对应记录的主表行',
      'SELECT a.id, b.«字段:score»\nFROM «主表:models» a\nLEFT JOIN «关联表:runs» b ON b.model_id = a.id;',
    ],
    [
      io,
      'CTE 公用表表达式',
      '分步骤拆解复杂查询，提高可读性',
      'WITH «别名:recent» AS (\n  SELECT * FROM «表:runs» WHERE «字段:score» IS NOT NULL\n)\nSELECT * FROM «别名:recent» ORDER BY «字段:score» DESC LIMIT 20;',
    ],
    [
      io,
      '事务与幂等写入 (UPSERT)',
      '存在主键时更新，避免重复插入报错',
      'INSERT INTO «表:runs» (id, «字段:score»)\nVALUES («主键:1», «值:0.95»)\nON CONFLICT(id) DO UPDATE SET «字段:score» = excluded.«字段:score»;',
    ],
  ],

  r: [
    // 1. 数据类型与集合
    [
      types,
      '向量 (c / seq) 与基础类型',
      '数值、逻辑、字符向量与 NA 缺失值处理',
      '«数值:scores» <- c(0.82, 0.91, NA_real_, 0.76)\n«标签:groups» <- c("train", "valid", "test")\n«区间:grid» <- seq(from = «起点:0», to = «终点:1», by = «步长:0.1»)',
    ],
    [
      types,
      '因子与列表 (factor / list)',
      '有序分类变量与异构嵌套列表',
      '«因子:stage» <- factor(c("low", "high", "mid"), levels = c("low", "mid", "high"))\n«配置:cfg» <- list(name = "«名称:baseline»", alpha = «参数:0.05», enabled = TRUE)',
    ],
    [
      types,
      '数据框与 Tibble (data.frame)',
      '列式表格数据结构与列访问',
      '«数据框:df» <- data.frame(\n  id = 1:3,\n  «列1:group» = c("A", "A", "B"),\n  «列2:value» = c(12.4, 15.1, 9.8)\n)',
    ],
    // 2. 运算符与表达式
    [
      ops,
      '赋值 (<-)、向量比较与 %in% 运算符',
      '向量化逻辑筛选与缺失值剔除',
      '«有效:mask» <- !is.na(«数值:scores») & («数值:scores» >= «阈值:0.8»)\n«命中:selected» <- «数值:scores»[«有效:mask»]\n«包含:in_set» <- «标签:groups» %in% c("train", "valid")',
    ],
    [
      ops,
      '原生管道 (|>) 与向量化条件 (ifelse)',
      'R 4.1+ 零依赖原生管道串联数据变换',
      '«结果:out» <- «数值:scores» |>\n  na.omit() |>\n  (\\(x) ifelse(x >= «阈值:0.8», "pass", "review"))()',
    ],
    // 3. 分支与循环
    [
      flow,
      'if / else if / else 条件分支',
      '标量条件守护与分支返回',
      'if («条件1:score >= 0.9») {\n  «标签:grade» <- "A"\n} else if («条件2:score >= 0.7») {\n  «标签:grade» <- "B"\n} else {\n  «标签:grade» <- "C"\n}',
    ],
    [
      flow,
      'for 循环与 seq_along 遍历',
      '使用 seq_along 安全避免空向量 1:0 陷阱',
      '«结果:out» <- numeric(length(«向量:xs»))\nfor (i in seq_along(«向量:xs»)) {\n  «结果:out»[[i]] <- «向量:xs»[[i]] * «倍数:2»\n}',
    ],
    [
      flow,
      'while 循环与 next / break',
      '迭代收敛控制与早停退出',
      '«步数:step» <- 0L\nwhile («步数:step» < «上限:10L») {\n  «步数:step» <- «步数:step» + 1L\n  if («步数:step» %% 2L == 0L) next\n  if («步数:step» > 7L) break\n}',
    ],
    [
      flow,
      'apply / lapply 向量化迭代',
      '替代显式循环批量映射列表或矩阵行列',
      '«结果:means» <- vapply(«列表:groups», mean, numeric(1), na.rm = TRUE)',
    ],
    [
      flow,
      'tryCatch 异常处理',
      '捕获错误与警告并返回安全兜底值',
      '«结果:val» <- tryCatch(\n  «表达式:as.numeric(raw_input)»,\n  warning = function(w) NA_real_,\n  error = function(e) {\n    message("处理失败: ", conditionMessage(e))\n    NA_real_\n  }\n)',
    ],
    // 4. 函数与闭包
    [
      fn,
      '函数定义与默认参数',
      '显式参数校验与默认参数',
      '«函数:normalize» <- function(«参数:x», na.rm = TRUE) {\n  stopifnot(is.numeric(«参数:x»))\n  («参数:x» - mean(«参数:x», na.rm = na.rm)) / sd(«参数:x», na.rm = na.rm)\n}',
    ],
    [
      fn,
      '匿名函数与闭包 (\\(x) ...)',
      '构造带配置状态的偏函数工厂',
      '«工厂:make_scaler» <- function(«因子:k» = 1) {\n  \\(x) x * «因子:k»\n}',
    ],
    // 5. 结构体 / 类与抽象
    [
      oo,
      'R6 封装类 (R6Class)',
      '支持配置类名、父类、多属性与多方法的引用语义类',
      '«类名:ModelTrainer» <- R6::R6Class(\n  "«类名:ModelTrainer»",\n  public = list(\n    «属性:model» = NULL,\n    initialize = function(«属性:model» = NULL) {\n      self$«属性:model» <- «属性:model»\n    },\n    «方法:predict» = function(«参数:newdata») {\n      stats::predict(self$«属性:model», newdata = «参数:newdata»)\n    }\n  )\n)',
      'library(R6)',
      true,
    ],
    [
      oo,
      'S3 泛型与类方法 (UseMethod)',
      'R 生态最轻量的多态分发机制',
      '«泛型:evaluate» <- function(x, ...) UseMethod("«泛型:evaluate»")\n\n«泛型:evaluate».«类名:my_model» <- function(x, ...) {\n  mean(x$residuals^2)\n}',
    ],
    // 6. 数据、模式与工程
    [
      io,
      'dplyr / readr 数据清洗管道',
      '读取 CSV、过滤、分组汇总一气呵成',
      '«结果:summary_df» <- readr::read_csv("«路径:data.csv»", show_col_types = FALSE) |>\n  dplyr::filter(!is.na(«字段:value»)) |>\n  dplyr::group_by(«分组:group») |>\n  dplyr::summarise(n = dplyr::n(), mean_val = mean(«字段:value»), .groups = "drop")',
      'library(dplyr)\nlibrary(readr)',
    ],
    [
      io,
      'ggplot2 可视化图层',
      '按图形语法叠加散点与趋势线',
      'ggplot2::ggplot(«数据框:df», ggplot2::aes(x = «X轴:x», y = «Y轴:y»)) +\n  ggplot2::geom_point(alpha = 0.75) +\n  ggplot2::geom_smooth(method = "lm", se = TRUE) +\n  ggplot2::theme_minimal()',
      'library(ggplot2)',
    ],
    [
      io,
      'lm / glm 统计回归建模',
      '拟合线性回归并输出系数与显著性摘要',
      '«模型:fit» <- stats::lm(«因变量:y» ~ «自变量:x1 + x2», data = «数据框:df»)\nsummary(«模型:fit»)',
    ],
    [
      io,
      'testthat 单元测试',
      '验证 R 函数边界与数值精度',
      'testthat::test_that("«描述:normalize works»", {\n  testthat::expect_equal(«调用:normalize(c(1, 2, 3))», c(-1, 0, 1))\n})',
      'library(testthat)',
    ],
  ],
};

const token = /«([^:]+):([^»]+)»/g;

export function templatesFor(language: CodeLanguage): CodeTemplate[] {
  return specs[language].map(
    ([section, title, hint, source, imp, classBuilder]) => ({
      id: language + '/' + title,
      language,
      section,
      title,
      hint,
      source,
      imports: imp ? imp.split('\n').filter(Boolean) : [],
      fields: Object.fromEntries(
        [...source.matchAll(token)].map((m) => [m[1], m[2]]),
      ),
      classBuilder: Boolean(classBuilder),
    }),
  );
}

function splitList(raw: string): string[] {
  return raw
    .split(/[,，、;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Generates multi-attribute / multi-method class or struct code for the structured Class Builder UI.
 */
export function buildClassCode(
  language: CodeLanguage,
  opts: ClassBuilderOptions,
): string {
  const cls = opts.className.trim() || 'ModelTrainer';
  const parent = opts.parentClass.trim();
  const hasParent =
    Boolean(parent) && parent !== '无' && parent.toLowerCase() !== 'none';
  const attrs = splitList(opts.attributes);
  const methods = splitList(opts.methods);
  const safeAttrs = attrs.length ? attrs : ['model', 'dataset'];
  const safeMethods = methods.length
    ? methods
    : ['train', 'evaluate', 'predict'];

  if (language === 'python') {
    const lines: string[] = [];
    lines.push(`class ${cls}${hasParent ? `(${parent})` : ''}:`);
    if (opts.includeInit) {
      const params = safeAttrs
        .map((a) => (opts.typed ? `${a}: object` : a))
        .join(', ');
      lines.push(
        `    def __init__(self, ${params})${opts.typed ? ' -> None' : ''}:`,
      );
      for (const a of safeAttrs) {
        lines.push(`        self.${a} = ${a}`);
      }
      lines.push('');
    }
    for (const m of safeMethods) {
      const arg =
        m === 'predict'
          ? opts.typed
            ? ', features: object'
            : ', features'
          : '';
      lines.push(`    def ${m}(self${arg})${opts.typed ? ' -> object' : ''}:`);
      lines.push('        raise NotImplementedError');
      lines.push('');
    }
    if (opts.includeTest) {
      const initArgs = safeAttrs.map(() => 'None').join(', ');
      lines.push('');
      lines.push(`def test_${cls.toLowerCase()}_init() -> None:`);
      lines.push(`    instance = ${cls}(${opts.includeInit ? initArgs : ''})`);
      lines.push(`    assert isinstance(instance, ${cls})`);
    }
    return lines.join('\n').trimEnd();
  }

  if (language === 'typescript' || language === 'javascript') {
    const isTs = language === 'typescript';
    const lines: string[] = [];
    lines.push(`export class ${cls}${hasParent ? ` extends ${parent}` : ''} {`);
    if (opts.includeInit) {
      if (isTs && opts.typed) {
        const params = safeAttrs.map((a) => `private ${a}: unknown`).join(', ');
        lines.push(
          `  constructor(${params}) {${hasParent ? ' super();' : ''}}`,
        );
      } else {
        lines.push(`  constructor(${safeAttrs.join(', ')}) {`);
        if (hasParent) lines.push('    super();');
        for (const a of safeAttrs) lines.push(`    this.${a} = ${a};`);
        lines.push('  }');
      }
      lines.push('');
    }
    for (const m of safeMethods) {
      const arg =
        m === 'predict'
          ? isTs && opts.typed
            ? 'features: unknown'
            : 'features'
          : '';
      const ret = isTs && opts.typed ? ': unknown' : '';
      lines.push(`  ${m}(${arg})${ret} {`);
      lines.push(`    throw new Error("${m} not implemented");`);
      lines.push('  }');
    }
    lines.push('}');
    if (opts.includeTest) {
      const initArgs = safeAttrs.map(() => 'null').join(', ');
      lines.push('');
      lines.push(
        `// test: const instance = new ${cls}(${opts.includeInit ? initArgs : ''});`,
      );
    }
    return lines.join('\n');
  }

  if (language === 'java') {
    const lines: string[] = [];
    lines.push(`public class ${cls}${hasParent ? ` extends ${parent}` : ''} {`);
    for (const a of safeAttrs) lines.push(`    private final Object ${a};`);
    if (opts.includeInit) {
      lines.push('');
      lines.push(
        `    public ${cls}(${safeAttrs.map((a) => `Object ${a}`).join(', ')}) {`,
      );
      for (const a of safeAttrs) lines.push(`        this.${a} = ${a};`);
      lines.push('    }');
    }
    for (const m of safeMethods) {
      lines.push('');
      lines.push(`    public Object ${m}() {`);
      lines.push(`        throw new UnsupportedOperationException("${m}");`);
      lines.push('    }');
    }
    lines.push('}');
    return lines.join('\n');
  }

  if (language === 'c') {
    const lines: string[] = [];
    lines.push('typedef struct {');
    for (const a of safeAttrs) lines.push(`    double ${a};`);
    lines.push(`} ${cls};`);
    if (opts.includeInit) {
      const params = safeAttrs.map((a) => `double ${a}`).join(', ');
      const inits = safeAttrs.map((a) => `.${a} = ${a}`).join(', ');
      lines.push('');
      lines.push(`${cls} ${cls.toLowerCase()}_init(${params}) {`);
      lines.push(`    ${cls} obj = { ${inits} };`);
      lines.push('    return obj;');
      lines.push('}');
    }
    for (const m of safeMethods) {
      lines.push('');
      lines.push(`double ${cls.toLowerCase()}_${m}(const ${cls} *self) {`);
      lines.push('    (void)self;');
      lines.push('    return 0.0;');
      lines.push('}');
    }
    return lines.join('\n');
  }

  if (language === 'cpp') {
    const lines: string[] = [];
    lines.push(`class ${cls}${hasParent ? ` : public ${parent}` : ''} {`);
    for (const a of safeAttrs) lines.push(`    double ${a}_;`);
    lines.push('public:');
    if (opts.includeInit) {
      const params = safeAttrs.map((a) => `double ${a}`).join(', ');
      const inits = safeAttrs.map((a) => `${a}_(${a})`).join(', ');
      lines.push(`    explicit ${cls}(${params}) : ${inits} {}`);
    }
    for (const m of safeMethods) {
      lines.push(`    double ${m}() const { return 0.0; }`);
    }
    lines.push('};');
    return lines.join('\n');
  }

  if (language === 'rust') {
    const lines: string[] = [];
    lines.push(`pub struct ${cls} {`);
    for (const a of safeAttrs) lines.push(`    pub ${a}: f64,`);
    lines.push('}');
    lines.push('');
    lines.push(`impl ${cls} {`);
    if (opts.includeInit) {
      const params = safeAttrs.map((a) => `${a}: f64`).join(', ');
      lines.push(`    pub fn new(${params}) -> Self {`);
      lines.push(`        Self { ${safeAttrs.join(', ')} }`);
      lines.push('    }');
    }
    for (const m of safeMethods) {
      lines.push(`    pub fn ${m}(&self) -> f64 { todo!("${m}") }`);
    }
    lines.push('}');
    return lines.join('\n');
  }

  if (language === 'r') {
    const lines: string[] = [];
    lines.push(`${cls} <- R6::R6Class(`);
    lines.push(`  "${cls}",`);
    if (hasParent) lines.push(`  inherit = ${parent},`);
    lines.push('  public = list(');
    for (const a of safeAttrs) {
      lines.push(`    ${a} = NULL,`);
    }
    const members: string[] = [];
    if (opts.includeInit) {
      const params = safeAttrs.map((a) => `${a} = NULL`).join(', ');
      const assigns = safeAttrs
        .map((a) => `      self$${a} <- ${a}`)
        .join('\n');
      members.push(`    initialize = function(${params}) {\n${assigns}\n    }`);
    }
    for (const m of safeMethods) {
      const arg = m === 'predict' ? 'newdata' : '';
      members.push(
        `    ${m} = function(${arg}) {\n      stop("${m} not implemented")\n    }`,
      );
    }
    lines.push(members.join(',\n'));
    lines.push('  )');
    lines.push(')');
    if (opts.includeTest) {
      lines.push('');
      lines.push(`testthat::test_that("${cls} initializes", {`);
      lines.push(`  obj <- ${cls}$new()`);
      lines.push(`  testthat::expect_s3_class(obj, "${cls}")`);
      lines.push('})');
    }
    return lines.join('\n');
  }

  return '';
}

export function renderTemplate(
  t: CodeTemplate,
  fields: Record<string, string>,
  markers = false,
) {
  const base = markers ? t.source.replace(/([#$])\{/g, '$1\\{') : t.source;
  return base.replace(token, (_, key, def) => {
    const field = fields[key]?.trim() || def;
    if (!markers) return field;
    const safeField = field.replace(/([#$])\{/g, '$1\\{');
    return (
      '#{' + (Object.keys(t.fields).indexOf(key) + 1) + ':' + safeField + '}'
    );
  });
}

export function missingImports(t: CodeTemplate, doc: string) {
  const lines = new Set(doc.split('\n').map((l) => l.trimEnd()));
  return t.imports.filter((i) => !lines.has(i));
}

export function insertRawCode(
  view: EditorView,
  from: number,
  to: number,
  rawCode: string,
  importsToAdd: string[],
  label: string,
  hasSnippetMarkers = false,
) {
  const doc = view.state.doc;
  let code = hasSnippetMarkers
    ? rawCode
    : rawCode.replace(/([#$])\{/g, '$1\\{');
  if (from === to) {
    const line = doc.lineAt(from);
    if (line.text.trim()) {
      const first = line.from + line.text.search(/\S/);
      if (from <= first) {
        from = to = first;
        code += '\n';
      } else {
        from = to = line.to;
        code = '\n' + code;
      }
    }
  }
  const existingLines = new Set(
    doc
      .toString()
      .split('\n')
      .map((l) => l.trimEnd()),
  );
  const imports = importsToAdd.filter((i) => !existingLines.has(i));

  snippet(code)(
    {
      state: view.state,
      dispatch(tr) {
        const specs = [
          {
            changes: tr.changes,
            selection: tr.newSelection,
            effects: tr.effects,
            scrollIntoView: true,
            annotations: isolateHistory.of('full'),
          },
        ];
        if (!imports.length) {
          view.dispatch(...specs);
          return;
        }
        const prefix =
          doc
            .toString()
            .match(
              /^(?:#![^\n]*\n)?(?:#.*?coding[:=][^\n]*\n)?(?:(?:"""[\s\S]*?"""|'''[\s\S]*?''')[ \t]*\n)?(?:from __future__ import [^\n]*\n)*/,
            )?.[0].length ?? 0;
        view.dispatch(...specs, {
          changes: {
            from: Math.min(prefix, from),
            insert: imports.join('\n') + '\n',
          },
          sequential: true,
        });
      },
    },
    { label },
    from,
    to,
  );
  view.focus();
}

export function insertSnippet(
  view: EditorView,
  from: number,
  to: number,
  t: CodeTemplate,
  fields: Record<string, string>,
  addImports: boolean,
) {
  const doc = view.state.doc;
  const imports = addImports ? missingImports(t, doc.toString()) : [];
  const code = renderTemplate(t, fields, true);
  insertRawCode(view, from, to, code, imports, t.title, true);
}
