import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { history, undo } from '@codemirror/commands';
import { nextSnippetField } from '@codemirror/autocomplete';
import type { EditorView } from 'codemirror';
import {
  analyzePlanArchitecture,
  blankPlan,
  createGroupAroundNodes,
  findNodesInGroup,
  newNode,
  nextRecommendedNode,
  connect,
  flatten,
  moveNode,
  withoutGroup,
  withoutNode,
  withoutNodes,
  parsePlan,
  planMarkdown,
  projectKey,
  languages,
} from '../src/terminal/engineering-studio/model';
import {
  categories,
  ecommercePlatformExamplePlan,
  exampleStarters,
  languageInfo,
  languageMatrix,
  scaffold,
  stockPredictionExamplePlan,
  suggest,
} from '../src/terminal/engineering-studio/knowledge';
import {
  buildClassCode,
  crossLanguageIdioms,
  insertRawCode,
  insertSnippet,
  missingImports,
  renderTemplate,
  templatesFor,
} from '../src/terminal/engineering-studio/templates';
import {
  applyText,
  sensitive,
  shareable,
  validateProposals,
} from '../src/terminal/engineering-studio/proposals';
import {
  CANVAS_QUICK_NODE_PRESETS,
  resolveStudioNodeIcon,
  resolveStudioNodeLanguageIcon,
} from '../src/terminal/engineering-studio/node-icons';

describe('engineering plans', () => {
  it('keeps the workspace key stable and separates unrelated projects', () => {
    expect(projectKey('D:\\learn\\')).toBe(projectKey('d:/learn'));
    expect(projectKey('')).not.toBe(projectKey('D:/learn'));
    expect(projectKey('D:/learn')).not.toBe(projectKey('D:/other'));
  });
  it('offers relevant choices without silently confirming or reintroducing skipped steps', () => {
    const p = blankPlan();
    p.goal = '分析 CSV 并训练模型';
    p.skipped = ['数据库', '工程交付'];
    p.decisions['后端开发'] = { choice: '无需后端', reason: '本地使用' };
    expect(categories).toHaveLength(12);
    expect(languageInfo.length).toBeGreaterThanOrEqual(20);
    const options = suggest(p);
    expect(options[0].pick).toBe('Python');
    for (const o of options) expect(o.choices).toContain(o.pick);
    expect(
      suggest({ ...p, goal: '多用户网站' }).find((o) => o.key === '数据库')
        ?.pick,
    ).toBe('PostgreSQL');
    const result = scaffold(p);
    expect(result.nodes.map((n) => n.group)).not.toContain('数据库');
    expect(result.nodes.map((n) => n.group)).not.toContain('后端开发');
    expect(result.nodes.map((n) => n.title)).toContain('特征工程');
    expect(result.edges.at(-1)?.kind).toBe('数据流');
    expect(planMarkdown(result)).toContain('本地使用');
    const copy = parsePlan(JSON.stringify(result));
    expect(copy.id).not.toBe(result.id);
    expect(copy.skipped).toEqual(p.skipped);
    expect(copy.nodes).toEqual(result.nodes);
    expect(copy.edges).toEqual(result.edges);
  });
  it('keeps nested steps acyclic, validates links and reparents on delete', () => {
    const a = newNode('a', 0),
      b = newNode('b', 1);
    const p = blankPlan();
    p.nodes = moveNode([a, b], b.id, a.id, true);
    expect(flatten(p.nodes).map((n) => n.depth)).toEqual([0, 1]);
    expect(moveNode(p.nodes, a.id, b.id, true)).toBe(p.nodes);
    const linked = connect(p, { from: a.id, to: b.id, kind: '调用' });
    expect(connect(linked, linked.edges[0])).toBe(linked);
    const result = withoutNode(linked, a.id);
    expect(result.edges).toEqual([]);
    expect(flatten(result.nodes)[0].depth).toBe(0);
    for (const nodes of [
      [{ ...a, parent: b.id }, p.nodes[1]],
      [a, a],
      [{ ...a, path: '../outside.ts' }, b],
      [a],
    ]) {
      expect(() => parsePlan(JSON.stringify({ ...linked, nodes }))).toThrow();
    }
  });
});

function makeEditor(doc: string) {
  let state = EditorState.create({
    doc,
    extensions: [history()],
    selection: { anchor: doc.length },
  });
  return {
    get state() {
      return state;
    },
    dispatch(...args: Parameters<EditorState['update']>) {
      state = state.update(...args).state;
    },
    focus() {},
  } as unknown as EditorView;
}
describe('engineering snippets', () => {
  it('keeps a dropped block separate from an existing statement and matches indentation', () => {
    const t = templatesFor('python').find((t) => t.title === '静态方法')!;
    const doc = 'class Trainer:\n    # example';
    const view = makeEditor(doc);
    insertSnippet(view, doc.length, doc.length, t, t.fields, false);
    expect(view.state.doc.toString()).toBe(
      doc +
        '\n    @staticmethod\n    def valid(value):\n        return value is not None',
    );
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(doc);
  });
  it('keeps the first placeholder selected when the document starts with a new import', () => {
    const t = templatesFor('python').find((t) => t.title === 'dataclass')!;
    const view = makeEditor('');
    insertSnippet(view, 0, 0, t, t.fields, true);
    const range = view.state.selection.main;
    expect(view.state.sliceDoc(range.from, range.to)).toBe('Run');
    expect(view.state.doc.toString()).toBe(
      t.imports.join('\n') + '\n' + renderTemplate(t, t.fields),
    );
  });
  it('renders each language with actual field values', () => {
    for (const l of languages) {
      const templates = templatesFor(l);
      expect(templates.length).toBeGreaterThan(1);
      for (const t of templates) {
        expect(renderTemplate(t, t.fields)).not.toMatch(/[«»]/);
        const view = makeEditor('');
        insertSnippet(view, 0, 0, t, t.fields, false);
        expect(view.state.doc.toString()).toBe(renderTemplate(t, t.fields));
      }
    }
  });
  it('adds imports after the prologue, maps Tab fields and undoes the whole operation', () => {
    const t = templatesFor('python').find((t) => t.title === 'dataclass')!;
    const doc = '#!/usr/bin/env python\nfrom __future__ import annotations\n\n';
    const view = makeEditor(doc);
    insertSnippet(
      view,
      doc.length,
      doc.length,
      t,
      { ...t.fields, 类名: 'Forecast' },
      true,
    );
    const selected = () =>
      view.state.sliceDoc(
        view.state.selection.main.from,
        view.state.selection.main.to,
      );
    expect(view.state.doc.toString()).toBe(
      doc.trimEnd() +
        '\nfrom dataclasses import dataclass\n\n@dataclass\nclass Forecast:\n    score: float',
    );
    expect(missingImports(t, view.state.doc.toString())).toEqual([]);
    expect(selected()).toBe('Forecast');
    expect(nextSnippetField(view)).toBe(true);
    expect(selected()).toBe('score');
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(doc);
  });
});
describe('engineering agent file review', () => {
  const snapshot = 'private\nvalue = 42\nprivate';
  const source = {
    snapshot,
    saved: snapshot,
    start: 8,
    path: 'src/main.py',
    text: 'value = 42',
  };
  const edit = { path: source.path, edits: [{ before: '42', after: '99' }] };
  const validate = (...files: unknown[]) =>
    validateProposals(JSON.stringify({ files }), [source]).files;
  it('scopes replacements to the provided range and rejects stale buffers', () => {
    const changes = validate(edit, {
      path: 'new.py',
      create: true,
      content: 'pass',
    });
    expect(changes.map((c) => c.status)).toEqual(['pending', 'pending']);
    expect(applyText(changes[0], snapshot)).toBe(
      'private\nvalue = 99\nprivate',
    );
    expect(() => applyText(changes[0], snapshot + '!')).toThrow();
    expect(() =>
      validate({ ...edit, edits: [{ before: 'private', after: 'leak' }] }),
    ).toThrow();
    expect(() =>
      validate({
        ...edit,
        edits: [...edit.edits, { before: '= 42', after: '= 0' }],
      }),
    ).toThrow();
    expect(() => validate({ ...edit, path: 'src/not-provided.py' })).toThrow();
    expect(() => validate(edit, edit)).toThrow();
  });
  it('refuses absolute paths, traversal, sensitive files and obvious credentials', () => {
    for (const path of [
      '../out.py',
      '/root.py',
      'c:/a.py',
      'src\\escape.py',
      'src/../out.py',
      '.env',
      '.git/hooks/pre-commit.sh',
      'aux.py',
      'secrets.py',
      'x:hidden.py',
      'src/\0a.py',
    ]) {
      expect(shareable(path)).toBe(false);
      expect(() => validate({ path, create: true, content: 'pass' })).toThrow();
    }
    expect(sensitive("api_key = 'example-value'")).toBe(true);
  });
});

describe('engineering studio P0-P3 upgrades', () => {
  it('provides 23-language comparison matrix, cross-language idioms, and profile-driven decisions', () => {
    expect(languageMatrix).toHaveLength(23);
    expect(languageMatrix.filter((l) => l.tier === 'deep')).toHaveLength(9);
    expect(languages).toContain('r');
    expect(crossLanguageIdioms.length).toBeGreaterThanOrEqual(4);

    const p = blankPlan();
    p.goal = '股票 CSV 实验分析';
    p.profile = {
      scale: 'large',
      users: 'public',
      realtime: 'near-realtime',
      surface: 'web',
    };
    const options = suggest(p);
    expect(options.find((o) => o.key === '数据库')?.pick).toBe('ClickHouse');
    expect(options.find((o) => o.key === '软件架构')?.pick).toBe(
      '事件驱动架构',
    );
    expect(options.find((o) => o.key === '前端开发')?.pick).toBe('React');
    const teamWeb = suggest({
      ...p,
      profile: {
        scale: 'medium',
        users: 'public',
        realtime: 'batch',
        surface: 'web',
      },
    });
    expect(teamWeb.find((o) => o.key === '数据库')?.pick).toBe('PostgreSQL');
    for (const o of options) {
      expect(o.why.length).toBeGreaterThan(0);
      expect(o.alternatives.length).toBeGreaterThan(0);
      expect(o.tradeoff.length).toBeGreaterThan(0);
    }

    const roundTrip = parsePlan(JSON.stringify(p));
    expect(roundTrip.profile).toEqual(p.profile);
  });

  it('builds a clean 4-layer Stock CSV prediction starter and runs static architecture checks', () => {
    const example = stockPredictionExamplePlan();
    expect(example.nodes).toHaveLength(11);
    expect(new Set(example.nodes.map((n) => n.group))).toEqual(
      new Set(['数据层', '算法层', '存储层', '应用层']),
    );
    expect(analyzePlanArchitecture(example)).toEqual([]);

    const rec = nextRecommendedNode(example);
    expect(rec?.node.title).toBe('CSV 数据源');

    // Inject a cycle and an orphan node to verify diagnostics
    const orphan = newNode('孤立缓存', 12, '缓存层');
    const broken = {
      ...example,
      nodes: [...example.nodes, orphan],
      edges: [
        ...example.edges,
        {
          from: example.nodes[1].id,
          to: example.nodes[0].id,
          kind: '调用' as const,
        },
      ],
    };
    const issues = analyzePlanArchitecture(broken);
    expect(
      issues.some(
        (i) => i.severity === 'error' && i.title.includes('循环依赖'),
      ),
    ).toBe(true);
    expect(issues.some((i) => i.id === 'orphans')).toBe(true);
  });

  it('builds a clean 6-layer full-lifecycle E-Commerce Platform reference architecture with valid templates', () => {
    expect(exampleStarters.map((e) => e.id)).toEqual([
      'stock-ml',
      'ecommerce-full',
    ]);
    const ecom = ecommercePlatformExamplePlan();
    expect(ecom.name).toBe('电商平台全链路系统设计');
    expect(ecom.nodes).toHaveLength(17);
    expect(new Set(ecom.nodes.map((n) => n.group))).toEqual(
      new Set([
        '接入网关层',
        '商品与流量层',
        '交易核心层',
        '支付与履约层',
        '数据与消息底座',
        '观测与交付层',
      ]),
    );
    expect(analyzePlanArchitecture(ecom)).toEqual([]);

    const allTemplateIds = new Set(
      languages.flatMap((l) => templatesFor(l).map((t) => t.id)),
    );
    for (const n of ecom.nodes) {
      for (const tid of n.templates ?? []) {
        expect(allTemplateIds.has(tid)).toBe(true);
      }
    }

    const roundTrip = parsePlan(JSON.stringify(ecom));
    expect(roundTrip.nodes).toHaveLength(17);
    expect(roundTrip.edges).toHaveLength(ecom.edges.length);
  });

  it('builds structured multi-attribute/method classes and inserts with 1-step undo', () => {
    const pyCode = buildClassCode('python', {
      className: 'ModelTrainer',
      parentClass: 'BaseTrainer',
      attributes: 'model, dataset',
      methods: 'train, evaluate, predict',
      typed: true,
      includeInit: true,
      includeTest: true,
    });
    expect(pyCode).toContain('class ModelTrainer(BaseTrainer):');
    expect(pyCode).toContain(
      'def __init__(self, model: object, dataset: object) -> None:',
    );
    expect(pyCode).toContain('def predict(self, features: object) -> object:');
    expect(pyCode).toContain('def test_modeltrainer_init() -> None:');

    const tsCode = buildClassCode('typescript', {
      className: 'ModelTrainer',
      parentClass: '',
      attributes: 'model, dataset',
      methods: 'train, predict',
      typed: true,
      includeInit: true,
      includeTest: false,
    });
    expect(tsCode).toContain('export class ModelTrainer {');
    expect(tsCode).toContain(
      'private model: unknown, private dataset: unknown',
    );

    const rustCode = buildClassCode('rust', {
      className: 'ModelTrainer',
      parentClass: '',
      attributes: 'weight, bias',
      methods: 'predict',
      typed: true,
      includeInit: true,
      includeTest: false,
    });
    expect(rustCode).toContain('pub struct ModelTrainer {');
    expect(rustCode).toContain('pub fn predict(&self) -> f64');

    const cCode = buildClassCode('c', {
      className: 'ModelTrainer',
      parentClass: '',
      attributes: 'weight, bias',
      methods: 'predict',
      typed: true,
      includeInit: true,
      includeTest: false,
    });
    expect(cCode).toContain('} ModelTrainer;');
    expect(cCode).toContain('modeltrainer_init(');

    const rCode = buildClassCode('r', {
      className: 'ModelTrainer',
      parentClass: '',
      attributes: 'model, dataset',
      methods: 'train, predict',
      typed: false,
      includeInit: true,
      includeTest: true,
    });
    expect(rCode).toContain('R6::R6Class(');
    expect(rCode).toContain(
      'initialize = function(model = NULL, dataset = NULL)',
    );
    expect(rCode).toContain('testthat::test_that(');

    const initial = '# header\n';
    const view = makeEditor(initial);
    insertRawCode(view, initial.length, initial.length, pyCode, [], '定义类');
    expect(view.state.doc.toString()).toContain(
      'class ModelTrainer(BaseTrainer):',
    );
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(initial);
  });

  it('covers granular script primitives across all 9 deep languages including R', () => {
    const requiredSections = [
      '数据类型与集合',
      '运算符与表达式',
      '分支与循环',
      '函数与闭包',
      '结构体 / 类与抽象',
    ];
    for (const lang of languages) {
      const sections = new Set(templatesFor(lang).map((t) => t.section));
      for (const sec of requiredSections) {
        expect(sections.has(sec)).toBe(true);
      }
    }
    const rTemplates = templatesFor('r');
    expect(rTemplates.length).toBeGreaterThanOrEqual(10);
    expect(rTemplates.some((t) => t.title.includes('data.frame'))).toBe(true);
    expect(rTemplates.some((t) => t.classBuilder)).toBe(true);
  });

  it('supports whiteboard groups, multi-delete, and 4-side edge anchors on roundtrip', () => {
    const n1 = {
      ...newNode('数据类型', 0, '脚本', '', 'datatype'),
      x: 100,
      y: 100,
    };
    const n2 = {
      ...newNode('条件分支', 1, '脚本', '', 'branch'),
      x: 320,
      y: 100,
    };
    const n3 = { ...newNode('外部节点', 2, '其他'), x: 900, y: 600 };
    let p = blankPlan('分组与锚点');
    p = { ...p, nodes: [n1, n2, n3] };
    p = connect(p, {
      from: n1.id,
      to: n2.id,
      kind: '数据流',
      fromSide: 'right',
      toSide: 'left',
    });
    const grouped = createGroupAroundNodes(
      p,
      [n1.id, n2.id],
      '脚本主流程',
      'emerald',
    );
    expect(grouped.group).not.toBeNull();
    expect(findNodesInGroup(grouped.group!, grouped.plan.nodes)).toEqual([
      n1.id,
      n2.id,
    ]);

    // Default Delete on group removes ONLY frame and keeps cards
    const ungrouped = withoutGroup(grouped.plan, grouped.group!.id, false);
    expect(ungrouped.groups).toBeUndefined();
    expect(ungrouped.nodes).toHaveLength(3);

    // Shift+Delete on group deletes frame and member cards together
    const purged = withoutGroup(grouped.plan, grouped.group!.id, true);
    expect(purged.groups).toBeUndefined();
    expect(purged.nodes.map((n) => n.id)).toEqual([n3.id]);
    expect(purged.edges).toEqual([]);

    // Batch multi-node delete
    const batchDel = withoutNodes(grouped.plan, new Set([n1.id, n3.id]));
    expect(batchDel.nodes.map((n) => n.id)).toEqual([n2.id]);
    expect(batchDel.edges).toEqual([]);

    // Roundtrip persistence of groups + 4-side anchors
    const restored = parsePlan(JSON.stringify(grouped.plan));
    expect(restored.groups).toHaveLength(1);
    expect(restored.groups?.[0].tone).toBe('emerald');
    expect(restored.edges[0].fromSide).toBe('right');
    expect(restored.edges[0].toSide).toBe('left');
  });

  it('resolves script logic, language, database, middleware, and explicit node icons and preserves icon on roundtrip', () => {
    expect(resolveStudioNodeIcon({ title: '定义类', group: 'Python' }).id).toBe(
      'struct',
    );
    expect(
      resolveStudioNodeIcon({ title: '条件分支 if / elif', group: '控制流' })
        .id,
    ).toBe('branch');
    expect(
      resolveStudioNodeIcon({ title: '循环迭代 for / while', group: '控制流' })
        .id,
    ).toBe('loop');
    expect(
      resolveStudioNodeIcon({ title: '运算符与管道 (|>)', group: 'R' }).id,
    ).toBe('operator');
    expect(
      resolveStudioNodeIcon({ title: '基础类型与集合', group: 'Python' }).id,
    ).toBe('datatype');
    expect(
      resolveStudioNodeIcon({ title: '函数与闭包', group: 'Rust' }).id,
    ).toBe('func');
    expect(
      resolveStudioNodeIcon({ title: 'Python 核心服务', group: 'Python' }).id,
    ).toBe('python');
    expect(
      resolveStudioNodeIcon({ title: 'R 统计分析脚本', group: 'R' }).id,
    ).toBe('r');
    expect(
      resolveStudioNodeIcon({
        title: 'PostgreSQL 交易主库',
        group: '数据与消息底座',
        templates: ['sql/建表'],
      }).id,
    ).toBe('postgresql');
    expect(
      resolveStudioNodeIcon({ title: 'Redis 热点缓存', group: '存储层' }).id,
    ).toBe('redis');
    expect(
      resolveStudioNodeIcon({ title: 'ClickHouse 经营大盘', group: '观测层' })
        .id,
    ).toBe('clickhouse');
    expect(
      resolveStudioNodeIcon({ title: 'DuckDB 查询', group: '数据层' }).id,
    ).toBe('duckdb');
    expect(
      resolveStudioNodeIcon({ title: 'SQLite 实验记录', group: '存储层' }).id,
    ).toBe('sqlite');
    expect(
      resolveStudioNodeIcon({ title: 'MongoDB 文档库', group: '数据库' }).id,
    ).toBe('mongodb');
    expect(
      resolveStudioNodeIcon({ title: 'MQ 事务消息总线', group: '数据底座' }).id,
    ).toBe('mq');
    expect(
      resolveStudioNodeIcon({
        title: '自定义模块',
        path: 'src/engine.rs',
      }).id,
    ).toBe('rust');
    expect(
      resolveStudioNodeIcon({
        title: '自定义分析',
        path: 'scripts/model.R',
      }).id,
    ).toBe('r');
    expect(
      resolveStudioNodeIcon({
        title: '任意节点',
        icon: 'mysql',
        path: 'src/main.py',
      }).id,
    ).toBe('mysql');

    const dbPresets = CANVAS_QUICK_NODE_PRESETS.filter(
      (p) => p.section === '数据库与存储',
    );
    expect(dbPresets.length).toBeGreaterThanOrEqual(8);
    const scriptPresets = CANVAS_QUICK_NODE_PRESETS.filter(
      (p) => p.section === '脚本逻辑块',
    );
    expect(scriptPresets).toHaveLength(6);

    const plan = blankPlan('图标持久化');
    plan.nodes.push(newNode('Redis 缓存', 0, '存储层', '热点缓存', 'redis'));
    const restored = parsePlan(JSON.stringify(plan));
    expect(restored.nodes[0].icon).toBe('redis');

    // Miniature language badges for fine-grained logic cards on canvas
    expect(
      resolveStudioNodeLanguageIcon({
        title: '定义类',
        group: 'Python',
        templates: ['python/定义类'],
      })?.id,
    ).toBe('python');
    expect(
      resolveStudioNodeLanguageIcon({
        title: '结构体与 impl',
        group: 'Rust',
        templates: ['rust/结构体与 impl'],
      })?.id,
    ).toBe('rust');
    expect(
      resolveStudioNodeLanguageIcon({
        title: '向量 (c / seq) 与基础类型',
        group: 'R',
        templates: ['r/向量 (c / seq) 与基础类型'],
      })?.id,
    ).toBe('r');
    expect(
      resolveStudioNodeLanguageIcon({
        title: 'CASE WHEN 条件分支',
        group: 'SQL',
        templates: ['sql/CASE WHEN 条件分支'],
      })?.id,
    ).toBe('sql');
    expect(
      resolveStudioNodeLanguageIcon({
        title: '条件分支',
        group: '控制流',
        path: 'src/model.R',
      })?.id,
    ).toBe('r');
    expect(
      resolveStudioNodeLanguageIcon({
        title: '条件分支',
        group: '控制流',
      }),
    ).toBeNull();
  });
});
