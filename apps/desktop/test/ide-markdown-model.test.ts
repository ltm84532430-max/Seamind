import { describe, expect, it } from 'vitest';
import {
  computeIdeMarkdownStats,
  extractIdeMarkdownHeadings,
  isIdeMarkdownFile,
  resolveIdeRelativeLink,
  toggleIdeMarkdownViewMode,
} from '../src/terminal/ide/ide-markdown-model';

describe('ide-markdown-model', () => {
  it('detects markdown files by language or extension', () => {
    expect(isIdeMarkdownFile('markdown', 'README')).toBe(true);
    expect(isIdeMarkdownFile('plaintext', '线性代数基础/阅读指南.md')).toBe(
      true,
    );
    expect(isIdeMarkdownFile(null, 'docs/guide.MDX')).toBe(true);
    expect(isIdeMarkdownFile(null, 'notes.markdown')).toBe(true);
    expect(isIdeMarkdownFile('python', 'train.py')).toBe(false);
    expect(isIdeMarkdownFile('json', '标量和向量.ipynb')).toBe(false);
  });

  it('toggles Alt+D view mode predictably between source and preview', () => {
    expect(toggleIdeMarkdownViewMode(undefined)).toBe('preview');
    expect(toggleIdeMarkdownViewMode('source')).toBe('preview');
    expect(toggleIdeMarkdownViewMode('split')).toBe('preview');
    expect(toggleIdeMarkdownViewMode('preview')).toBe('source');
  });

  it('extracts headings while skipping frontmatter and fenced code comments', () => {
    const md = [
      '---',
      'title: 线性代数',
      '---',
      '# 机器学习 · **线性代数**学习地图',
      '',
      '## 01. `基础`数学对象',
      '```python',
      '# not a heading inside code fence',
      'import numpy as np',
      '```',
      '~~~bash',
      '## also not a heading',
      '~~~',
      '### [向量空间](https://example.com) ###',
    ].join('\n');

    const headings = extractIdeMarkdownHeadings(md);
    expect(headings).toEqual([
      { level: 1, text: '机器学习 · 线性代数学习地图', line: 4, index: 0 },
      { level: 2, text: '01. 基础数学对象', line: 6, index: 1 },
      { level: 3, text: '向量空间', line: 14, index: 2 },
    ]);
  });

  it('computes CJK and Latin word stats and reading time', () => {
    expect(computeIdeMarkdownStats('')).toEqual({
      words: 0,
      lines: 0,
      headings: 0,
      readingMinutes: 0,
    });

    const stats = computeIdeMarkdownStats(
      '# 向量 Vector\n- 标量 Scalar\n- 点积 Dot',
    );
    expect(stats.headings).toBe(1);
    expect(stats.lines).toBe(3);
    expect(stats.words).toBe(9);
    expect(stats.readingMinutes).toBe(1);
  });

  it('resolves relative workspace links safely and rejects external/escaping hrefs', () => {
    const current = '线性代数基础/01. 基础数学对象/阅读指南.md';
    expect(resolveIdeRelativeLink(current, './标量和向量.ipynb')).toBe(
      '线性代数基础/01. 基础数学对象/标量和向量.ipynb',
    );
    expect(resolveIdeRelativeLink(current, '../README.md#intro')).toBe(
      '线性代数基础/README.md',
    );
    expect(resolveIdeRelativeLink(current, '../../Readme.md?raw=1')).toBe(
      'Readme.md',
    );
    expect(resolveIdeRelativeLink(current, './%E6%A0%87%E9%87%8F.ipynb')).toBe(
      '线性代数基础/01. 基础数学对象/标量.ipynb',
    );

    expect(
      resolveIdeRelativeLink(current, 'https://example.com/a.md'),
    ).toBeNull();
    expect(
      resolveIdeRelativeLink(current, 'mailto:test@example.com'),
    ).toBeNull();
    expect(resolveIdeRelativeLink(current, '#section-1')).toBeNull();
    expect(resolveIdeRelativeLink(current, '../../../outside.md')).toBeNull();
  });
});
