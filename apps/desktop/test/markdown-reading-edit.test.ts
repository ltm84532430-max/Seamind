import { afterEach, describe, expect, it, vi } from 'vitest';
import { readStoredViewMode } from '../src/workbench/doc-view-mode';
import {
  readMarkdownBlock,
  replaceMarkdownBlock,
} from '../src/workbench/markdown-selection';

describe('reading view block editing', () => {
  it('replaces only the selected occurrence and preserves metadata, hard breaks and CRLF', () => {
    const source =
      '---\r\ntags: [a]\r\n---\r\n相同\r\n\r\n相同  \r\n第二行\r\n\r\n尾段';
    const block = readMarkdownBlock(source, [3, 5])!;
    expect(block.text).toBe('相同  \r\n第二行');
    expect(replaceMarkdownBlock(source, block, '修改\n**正文**')).toBe(
      '---\r\ntags: [a]\r\n---\r\n相同\r\n\r\n修改\r\n**正文**\r\n\r\n尾段',
    );
    expect(replaceMarkdownBlock(source, block, '相同  \n第二行')).toBe(source);
  });

  it('keeps list separators and supports inserting paragraphs at EOF', () => {
    const source = '- 原文\n  \n- 下一项';
    const first = readMarkdownBlock(source, [0, 2])!;
    expect(replaceMarkdownBlock(source, first, '- 新内容')).toBe(
      '- 新内容\n  \n- 下一项',
    );
    const final = readMarkdownBlock(source, [2, 3])!;
    expect(replaceMarkdownBlock(source, final, '- 末项\n\n## 新标题')).toBe(
      '- 原文\n  \n- 末项\n\n## 新标题',
    );
  });

  it('allows writing the first block in an empty note or after front matter', () => {
    for (const source of [
      '',
      '---\ntitle: 笔记\n---',
      '---\ntitle: 笔记\n---\n',
    ]) {
      const block = readMarkdownBlock(source, null)!;
      expect(replaceMarkdownBlock(source, block, '正文')).toBe(
        source ? '---\ntitle: 笔记\n---\n正文' : '正文',
      );
    }
  });

  it('ignores unmapped generated text and invalid line ranges', () => {
    expect(readMarkdownBlock('原文', null)).toBeNull();
    expect(readMarkdownBlock('原文', [1, 2])).toBeNull();
    expect(readMarkdownBlock('原文', [0, 0])).toBeNull();
  });
});

describe('document view preference', () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([null, 'split', 'read', 'edit'])(
    'loads the old preference %s',
    (mode) => {
      vi.stubGlobal('localStorage', { getItem: () => mode });
      expect(readStoredViewMode()).toBe(mode === 'edit' ? 'edit' : 'read');
    },
  );
});
