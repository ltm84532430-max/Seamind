import { describe, expect, it } from 'vitest';
import {
  assembleCombinedCodeExport,
  detectPrimaryCodeLanguage,
  sanitizeCodeExportFilename,
  type CodeLabCell,
} from '../src/terminal/terminal-codelab-model';

function makeCell(partial: Partial<CodeLabCell> & { id: string }): CodeLabCell {
  return {
    kind: 'code',
    language: 'python',
    source: '',
    stdinInput: '',
    executionCount: null,
    status: 'idle',
    outputs: [],
    ...partial,
  };
}

describe('assembleCombinedCodeExport', () => {
  it('combines multi-region Python and Markdown cells into one clean runnable .py file with # %% markers', () => {
    const cells: CodeLabCell[] = [
      makeCell({
        id: 'c1',
        kind: 'code',
        language: 'python',
        source: 'import pandas as pd\ndf = pd.DataFrame({"a": [1, 2]})',
        groupId: 'blk-1',
        groupTitle: '图表 #1-#3: 总量拐点',
      }),
      makeCell({
        id: 'c2',
        kind: 'markdown',
        language: 'python',
        source: '# 核心结论\n全球峰值预计在 2084 年。',
        groupId: 'blk-1',
        groupTitle: '图表 #1-#3: 总量拐点',
      }),
      makeCell({
        id: 'c3',
        kind: 'code',
        language: 'python',
        source: 'print(df.shape)',
        groupId: 'blk-1',
        groupTitle: '图表 #1-#3: 总量拐点',
      }),
      makeCell({
        id: 'c4',
        kind: 'code',
        language: 'python',
        source: '   ',
        groupId: 'blk-1',
        groupTitle: '图表 #1-#3: 总量拐点',
      }),
    ];

    const res = assembleCombinedCodeExport(cells, {
      title: '图表 #1-#3: 总量拐点 / 区域份额',
      fallbackLanguage: 'python',
    });

    expect(res.language).toBe('python');
    expect(res.extension).toBe('py');
    expect(res.filename).toBe('图表_1-_3_总量拐点_区域份额.py');
    expect(res.regionCount).toBe(3);
    expect(res.codeRegionCount).toBe(2);
    expect(res.content).toContain('# %% [分区 #1 · PYTHON]');
    expect(res.content).toContain('import pandas as pd');
    expect(res.content).toContain('# %% [笔记 #2 · MARKDOWN]');
    expect(res.content).toContain('# # 核心结论');
    expect(res.content).toContain('# %% [分区 #3 · PYTHON]');
    expect(res.content).toContain('print(df.shape)');
  });

  it('keeps polyglot blocks syntactically valid by commenting cross-language regions with metadata', () => {
    const cells: CodeLabCell[] = [
      makeCell({
        id: 's1',
        kind: 'code',
        language: 'sql',
        source: 'SELECT country, pop FROM world LIMIT 10;',
        sqlResultVar: 'df_world',
        groupId: 'blk-poly',
        groupTitle: '跨语言分析',
      }),
      makeCell({
        id: 'p1',
        kind: 'code',
        language: 'python',
        source: 'df = sm_load("df_world")\nprint(df.head())',
        groupId: 'blk-poly',
        groupTitle: '跨语言分析',
      }),
      makeCell({
        id: 'p2',
        kind: 'code',
        language: 'python',
        source: 'df.describe()',
        groupId: 'blk-poly',
        groupTitle: '跨语言分析',
      }),
    ];

    expect(detectPrimaryCodeLanguage(cells, 'sql')).toBe('python');
    const res = assembleCombinedCodeExport(cells, {
      title: '跨语言分析',
      fallbackLanguage: 'sql',
      includeGroupBanners: true,
    });

    expect(res.extension).toBe('py');
    expect(res.content).toContain('# === 区块：跨语言分析 ===');
    expect(res.content).toContain('# %% [分区 #1 · SQL (跨语言保留)]');
    expect(res.content).toContain('# 目标共享变量: df_world');
    expect(res.content).toContain('# SELECT country, pop FROM world LIMIT 10;');
    expect(res.content).toContain('df = sm_load("df_world")');
  });

  it('infers SQL/R/C++ extensions and sanitizes filenames safely', () => {
    const sqlRes = assembleCombinedCodeExport(
      [
        makeCell({
          id: 'q1',
          language: 'sql',
          source: 'SELECT 1;',
        }),
      ],
      { title: 'SQL 笔记.sql', fallbackLanguage: 'python' },
    );
    expect(sqlRes.extension).toBe('sql');
    expect(sqlRes.filename).toBe('SQL_笔记.sql');
    expect(sqlRes.content).toContain('-- --- [分区 #1 · SQL]');

    expect(sanitizeCodeExportFilename('///:::***', 'py')).toBe(
      'seamind_code.py',
    );
  });
});
