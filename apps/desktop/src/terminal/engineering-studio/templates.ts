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
};

/**
 * Cross-language idiomatic mapping so switching language immediately highlights
 * how the same software-engineering concept is written in the active language.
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
    },
  },
  {
    concept: '数据载体',
    byLang: {
      python: '@dataclass',
      typescript: 'type / interface',
      javascript: 'Object / Class',
      java: 'record',
      c: 'typedef struct',
      cpp: 'struct / class',
      rust: 'struct + #[derive]',
      sql: 'CREATE TABLE',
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
    },
  },
];

type Spec = [string, string, string, string, string?, boolean?];
const oo = '面向对象与抽象';
const basic = '函数、范式与流程';
const io = '数据、模式与工程';

const specs: Record<CodeLanguage, Spec[]> = {
  python: [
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
    [
      basic,
      '函数与类型注解',
      '无副作用的数据变换与清晰契约',
      'def «函数:transform»(«参数:value»: float) -> float:\n    return «参数:value»',
    ],
    [
      basic,
      '循环与条件',
      '筛选可用元素',
      'for «元素:item» in «集合:items»:\n    if «元素:item» is not None:\n        print(«元素:item»)',
    ],
    [
      basic,
      '迭代器与生成器',
      '流式逐项产出，节省内存',
      'def «函数:valid_items»(«集合:items»):\n    for item in «集合:items»:\n        if item is not None:\n            yield item',
    ],
    [
      basic,
      '装饰器',
      '透明包装耗时统计或日志，保留原函数元信息',
      'def «函数:trace»(«参数:func»):\n    @wraps(«参数:func»)\n    def wrapper(*args, **kwargs):\n        print(«参数:func».__name__)\n        return «参数:func»(*args, **kwargs)\n    return wrapper',
      'from functools import wraps',
    ],
    [
      basic,
      '异步函数',
      '等待异步 I/O 调用',
      'async def «函数:load»(«参数:client»):\n    return await «参数:client».fetch()',
    ],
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
    [
      basic,
      '泛型函数',
      '保留输入与输出精确类型',
      'export function «函数:identity»<T>(«参数:value»: T): T {\n  return «参数:value»;\n}',
    ],
    [
      basic,
      'Result 联合类型错误处理',
      '以判别联合类型显式表达成功或失败',
      'export type «类型:Result»<T> = { ok: true; value: T } | { ok: false; error: string };',
    ],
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
    [
      basic,
      '箭头函数',
      '不可变映射集合',
      'const «函数:transform» = («集合:items») => «集合:items».map((x) => x * 2);',
    ],
    [
      basic,
      '循环与条件',
      '过滤空值并处理元素',
      'for (const «元素:item» of «集合:items») {\n  if («元素:item» != null) console.log(«元素:item»);\n}',
    ],
    [
      basic,
      'Promise.all 并发任务',
      '并行等待多个异步请求',
      'const «结果:results» = await Promise.all(«任务:urls».map((u) => fetch(u).then((r) => r.json())));',
    ],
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
    [
      basic,
      '静态泛型方法',
      '拖入类体，复用类型参数',
      'static <T> T «方法:identity»(T «参数:value») {\n    return «参数:value»;\n}',
    ],
    [
      basic,
      'CompletableFuture 异步任务',
      '异步编排并合并结果',
      'CompletableFuture<Double> «变量:task» = CompletableFuture.supplyAsync(() -> «计算:1.0»);',
      'import java.util.concurrent.CompletableFuture;',
    ],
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
    [
      oo,
      '结构体',
      '组织紧密关联的数据字段',
      'typedef struct {\n    double «属性:weight»;\n} «类型:Model»;',
    ],
    [
      oo,
      '结构体与函数指针接口',
      '在 C 中实现类似面向对象的多态接口',
      'typedef struct {\n    void *ctx;\n    double (*«方法:predict»)(void *ctx, double x);\n} «类型:Predictor»;',
    ],
    [
      oo,
      '函数指针策略',
      '把行为作为参数传入',
      'typedef double (*«类型:Strategy»)(double);\ndouble «函数:apply»(«类型:Strategy» fn, double x) {\n    return fn(x);\n}',
    ],
    [
      basic,
      '函数',
      '显式声明参数与返回值',
      'double «函数:transform»(double «参数:x») {\n    return «参数:x»;\n}',
    ],
    [
      basic,
      '遍历数组',
      '用显式长度限定边界',
      'for (size_t i = 0; i < «长度:count»; ++i) {\n    «数组:values»[i] *= 2;\n}',
      '#include <stddef.h>',
    ],
    [
      io,
      '错误码状态枚举',
      '以显式状态码传递错误而非隐藏异常',
      'typedef enum {\n    «成功:STATUS_OK» = 0,\n    «失败:STATUS_INVALID» = -1\n} «类型:Status»;',
    ],
    [
      io,
      '动态内存分配与释放',
      '检查 malloc 返回值并配对 free',
      'double *«变量:buf» = (double *)calloc(«长度:count», sizeof(double));\nif (!«变量:buf») return -1;\nfree(«变量:buf»);',
      '#include <stdlib.h>',
    ],
  ],
  cpp: [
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
    [
      basic,
      '泛型函数',
      '编译期实例化零开销泛型',
      'template<typename T>\nT «函数:identity»(T «参数:value») {\n    return «参数:value»;\n}',
    ],
    [
      io,
      '动态数组',
      '容器自动管理连续内存',
      'std::vector<«类型:double»> «数组:values»;',
      '#include <vector>',
    ],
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
    [
      basic,
      '泛型函数',
      '保持所有权与静态类型安全',
      'fn «函数:identity»<T>(«参数:value»: T) -> T {\n    «参数:value»\n}',
    ],
    [
      basic,
      '枚举与模式匹配',
      '编译期穷尽所有状态分支',
      'enum «类型:JobState» { Pending, Running, Done(f64) }\nfn «函数:describe»(s: &«类型:JobState») -> &\'static str {\n    match s {\n        «类型:JobState»::Pending => "pending",\n        «类型:JobState»::Running => "running",\n        «类型:JobState»::Done(_) => "done",\n    }\n}',
    ],
    [
      basic,
      '迭代器链式变换',
      '零中间分配惰性过滤与映射',
      'let «结果:out»: Vec<f64> = «集合:values».iter().copied().filter(|x| *x > 0.0).map(|x| x * 2.0).collect();',
    ],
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
    [
      io,
      '建表',
      '包含主键与非空约束',
      'CREATE TABLE «表:runs» (\n  id INTEGER PRIMARY KEY,\n  «字段:score» REAL NOT NULL\n);',
    ],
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
      '分组统计',
      '按维度聚合均值与计数',
      'SELECT «分组:model», COUNT(*) AS n, AVG(«字段:score») AS avg_score\nFROM «表:runs»\nGROUP BY «分组:model»;',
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
      '窗口函数',
      '按分组排名而不折叠明细行',
      'SELECT *, ROW_NUMBER() OVER (\n  PARTITION BY «分组:model» ORDER BY «字段:score» DESC\n) AS rank_no FROM «表:runs»;',
    ],
    [
      io,
      '事务与幂等写入 (UPSERT)',
      '存在主键时更新，避免重复插入报错',
      'INSERT INTO «表:runs» (id, «字段:score»)\nVALUES («主键:1», «值:0.95»)\nON CONFLICT(id) DO UPDATE SET «字段:score» = excluded.«字段:score»;',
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
 * Generates multi-attribute / multi-method class code for the structured Class Builder UI.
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

  return '';
}

export function renderTemplate(
  t: CodeTemplate,
  fields: Record<string, string>,
  markers = false,
) {
  return t.source.replace(token, (_, key, def) => {
    const field = fields[key]?.trim() || def;
    return markers
      ? '#{' + (Object.keys(t.fields).indexOf(key) + 1) + ':' + field + '}'
      : field;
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
) {
  const doc = view.state.doc;
  let code = rawCode;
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
  insertRawCode(view, from, to, code, imports, t.title);
}
