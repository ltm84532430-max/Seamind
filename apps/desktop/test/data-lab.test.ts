import { describe, expect, it } from 'vitest';
import {
  createDependencyAnalyzer,
  affected,
  automaticQueue,
} from '../src/terminal/data-lab/cell-graph';
import {
  analysisPython,
  datasetSql,
  initSpec,
  requestCode,
  type Result,
  type DataSource,
} from '../src/terminal/data-lab/analysis';
import type { CodeLabCell } from '../src/terminal/terminal-codelab-model';

const cell = (
  id: string,
  source: string,
  extra: Partial<CodeLabCell> = {},
): CodeLabCell => ({
  id,
  kind: 'code',
  language: 'python',
  source,
  executionCount: 1,
  lastExecutedSource: source,
  status: 'success',
  outputs: [],
  stdinInput: '',
  ...extra,
});

describe('notebook dependencies', () => {
  it('traces definitions, mutations and consumers without using unrelated cells', () => {
    const analyze = createDependencyAnalyzer();
    const cells = [
      cell('a', 'import pandas as pd'),
      cell('b', 'df = pd.DataFrame({"x":[1]})', {
        lastExecutedSource: 'df = None',
      }),
      cell('c', 'df["b"] = df.x + 2'),
      cell('d', 'df.dropna(inplace=True)'),
      cell('e', 'print(df)'),
      cell('f', 'print("df") # df'),
      cell('g', 'df = 42'),
      cell('h', 'n = df * 3'),
    ];
    const nodes = analyze(cells);
    expect(nodes.filter((n) => n.stale).map((n) => n.cell.id)).toEqual([
      'b',
      'c',
      'd',
      'e',
    ]);
    expect(affected(nodes, new Set(['d'])).map((n) => n.cell.id)).toEqual([
      'b',
      'c',
      'd',
      'e',
    ]);
    expect(nodes[7].parents.map((n) => n.cell.id)).toEqual(['g']);
    expect(
      analyze([
        cell('b', 'renamed = 2', { lastExecutedSource: 'df = 1' }),
        cells[4],
      ])[1].stale,
    ).toBe(true);
  });
  it('recognizes SQL and R table handoffs and excludes markdown', () => {
    const nodes = createDependencyAnalyzer()([
      cell('1', 'sm_save("prices", df)'),
      cell('2', 'select * from prices', {
        language: 'sql',
        sqlResultVar: 'agg',
      }),
      cell('3', 'z <- sm_load("agg")', { language: 'r' }),
      cell('4', 'sm_load("agg")', { kind: 'markdown' }),
    ]);
    expect(nodes.map((n) => n.parents.map((p) => p.index))).toEqual([
      [],
      [0],
      [1],
    ]);
    expect(nodes.some((n) => n.automatic)).toBe(false);
  });
  it('only replays edited scalar chains and recreates their inputs in order', () => {
    const nodes = createDependencyAnalyzer()([
      cell('x', 'x = 2'),
      cell('y', 'y = x * 3', { lastExecutedSource: 'y = 1' }),
      cell('z', 'z = (x + y) / 2'),
      cell('a', 'model.fit(x, y)'),
      cell('b', 'a = x ** 100000'),
      cell('c', 'b = a + 1'),
      cell('d', 'c = z.value'),
      cell('e', 'd = z + external'),
      cell('f', 'w = z; run()'),
      cell('g', 'z = 5'),
    ]);
    expect(automaticQueue(nodes, new Set(['y'])).map((n) => n.cell.id)).toEqual(
      ['x', 'y', 'z'],
    );
    expect(
      automaticQueue(nodes, new Set(['a', 'b', 'c', 'd', 'e', 'f'])),
    ).toEqual([]);
  });
});

describe('reproducible data recipes', () => {
  const source: DataSource = {
    kind: 'file',
    name: '测试',
    path: "D:/data/O'Brien.csv",
  };
  const result: Result = {
    rawTotal: 1,
    total: 1,
    page: 0,
    fields: [],
    sql: '',
    scoped: 'SELECT * FROM "source_data"',
    expr: '_db.read_csv("D:/data/O\'Brien.csv")',
    plotSql: 'WITH points AS (SELECT * FROM scoped) SELECT * FROM points',
  };
  it('escapes file names and nests plot CTEs in generated DuckDB SQL and Python', () => {
    const sql = datasetSql(source, result);
    expect(sql).toContain("read_csv('D:/data/O''Brien.csv')");
    expect(sql).toContain('SELECT * FROM (\nWITH points');
    expect(analysisPython(source, result, initSpec.chart)).toContain(
      'AS plotted',
    );
  });
  it('keeps user data out of the helper source, and preserves inputs named df_analysis', () => {
    const df: DataSource = { kind: 'variable', name: 'df_analysis' };
    const spec = {
      ...initSpec,
      actions: [{ field: 'a"', op: '=' as const, value: "x');print(1)#" }],
    };
    const code = requestCode(df, spec);
    const payload = JSON.parse(code.slice(code.lastIndexOf('.loads(') + 7, -3));
    expect(JSON.parse(payload)).toEqual({ source: df, ...spec });
    expect(
      analysisPython(
        df,
        { ...result, expr: df.name, plotSql: undefined },
        initSpec.chart,
      ),
    ).toContain('df_analysis_result = _db.execute');
  });
  it('links generated analysis cells back to their inputs and on to consumers', () => {
    const code = analysisPython(
      { kind: 'variable', name: 'df' },
      { ...result, expr: 'df', plotSql: undefined },
      initSpec.chart,
    );
    const nodes = createDependencyAnalyzer()([
      cell('a', 'df = read()'),
      cell('b', code),
      cell('c', 'print(df_analysis)'),
    ]);
    expect(nodes.map((n) => n.parents.map((p) => p.cell.id))).toEqual([
      [],
      ['a'],
      ['b'],
    ]);
  });
});
