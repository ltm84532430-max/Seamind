import { describe, expect, it } from 'vitest';
import {
  buildFaviconBadge,
  buildGoogleSearchUrl,
  formatDisplayHost,
  resolveOmniboxInput,
} from '../src/browser/browser-url';
import {
  formatClipPayloadToMarkdown,
  htmlToCleanMarkdown,
  tableToCsv,
  tableToMarkdown,
  tableToPythonDataFrameCode,
} from '../src/browser/html-to-markdown';
import {
  formatClipModeLabel,
  type BrowserClipPayload,
} from '../src/browser/browser-types';

describe('browser omnibox & pure Google search routing', () => {
  it('routes plain keywords directly to Google Search', () => {
    const res = resolveOmniboxInput('transformer attention mechanism');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.isSearch).toBe(true);
      expect(res.url).toBe(
        'https://www.google.com/search?q=transformer%20attention%20mechanism',
      );
    }
    expect(buildGoogleSearchUrl('量化因子')).toBe(
      'https://www.google.com/search?q=%E9%87%8F%E5%8C%96%E5%9B%A0%E5%AD%90',
    );
  });

  it('auto-prefixes https:// for bare domains and http:// for localhost', () => {
    const bare = resolveOmniboxInput('arxiv.org/abs/1706.03762');
    expect(bare).toEqual({
      ok: true,
      url: 'https://arxiv.org/abs/1706.03762',
      isSearch: false,
    });

    const local = resolveOmniboxInput('localhost:5173/dashboard');
    expect(local).toEqual({
      ok: true,
      url: 'http://localhost:5173/dashboard',
      isSearch: false,
    });
  });

  it('blocks unsafe URI schemes such as javascript:, file:, and data:', () => {
    expect(resolveOmniboxInput('javascript:alert(1)').ok).toBe(false);
    expect(resolveOmniboxInput('file:///C:/Windows/System32').ok).toBe(false);
    expect(resolveOmniboxInput('data:text/html,<script>1</script>').ok).toBe(
      false,
    );
  });

  it('formats display hosts, skips generic subdomains for badges, and localizes clip modes', () => {
    expect(formatDisplayHost('https://www.google.com/search?q=a')).toBe(
      'google.com',
    );
    expect(buildFaviconBadge('https://developer.mozilla.org/zh-CN/')).toBe('M');
    expect(buildFaviconBadge('https://zh.wikipedia.org/wiki/Main_Page')).toBe(
      'W',
    );
    expect(buildFaviconBadge('https://arxiv.org/abs/2301.00001')).toBe('A');
    expect(formatDisplayHost('')).toBe('新标签页');
    expect(formatClipModeLabel('article')).toBe('正文');
    expect(formatClipModeLabel('picker')).toBe('点选');
  });
});

describe('browser HTML-to-Markdown and structured clipping', () => {
  it('converts headings, KaTeX formulas, code fences, and preserves external image URLs', () => {
    const html = `
      <article>
        <h2>核心推导</h2>
        <p>注意力公式为 <span data-sm-tex="\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}(QK^T/\\sqrt{d_k})V" data-sm-display="inline"></span>。</p>
        <p>查看原图：<img src="/static/fig1.png" alt="架构图" /></p>
        <pre data-sm-lang="python"><code>import numpy as np\nprint(np.arange(3))</code></pre>
      </article>
    `;
    const md = htmlToCleanMarkdown(html, 'https://example.org/posts/attn');
    expect(md).toContain('## 核心推导');
    expect(md).toContain(
      '$\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}(QK^T/\\sqrt{d_k})V$',
    );
    expect(md).toContain('![架构图](https://example.org/static/fig1.png)');
    expect(md).toContain('```python');
    expect(md).toContain('import numpy as np');
  });

  it('renders tables to Markdown, CSV, and pandas DataFrame Python code', () => {
    const table = {
      index: 1,
      caption: '季度财务指标',
      headers: ['指标', 'Q1', '备注'],
      rows: [
        ['营收', '12.5', '同比 +18%, 稳健'],
        ['净利', '3.2', '含"一次性"收益'],
      ],
    };
    const md = tableToMarkdown(table);
    expect(md).toContain('| 指标 | Q1 | 备注 |');
    expect(md).toContain('| 营收 | 12.5 | 同比 +18%, 稳健 |');

    const csv = tableToCsv(table);
    expect(csv).toContain('"同比 +18%, 稳健"');
    expect(csv).toContain('"含""一次性""收益"');

    const py = tableToPythonDataFrameCode(table, 'https://finance.example.com');
    expect(py).toContain('import pandas as pd');
    expect(py).toContain('https://finance.example.com');
    expect(py).toContain('pd.DataFrame');
  });

  it('formats article, selection, tables, code, and links payloads with YAML frontmatter', () => {
    const basePayload: BrowserClipPayload = {
      mode: 'article',
      url: 'https://arxiv.org/abs/1706.03762',
      title: 'Attention Is All You Need',
      author: 'Ashish Vaswani',
      siteName: 'arXiv',
      excerpt: 'The dominant sequence transduction models...',
      contentHtml: '<p>Self-attention relates different positions.</p>',
      plainText: 'Self-attention relates different positions.',
      tables: [
        {
          index: 1,
          caption: 'BLEU Scores',
          headers: ['Model', 'EN-DE'],
          rows: [['Transformer (big)', '28.4']],
        },
      ],
      codeBlocks: [
        {
          index: 1,
          language: 'python',
          code: 'def scaled_dot_product(q, k, v):\n    return v',
        },
      ],
      images: [
        {
          src: 'https://cdn.example.com/transformer.png',
          alt: 'Transformer Model',
          width: 800,
          height: 600,
        },
      ],
      links: [
        {
          href: 'https://doi.org/10.48550/arXiv.1706.03762',
          text: 'DOI Link',
          isScholarly: true,
        },
      ],
    };

    const articleMd = formatClipPayloadToMarkdown(basePayload);
    expect(articleMd).toContain('title: "Attention Is All You Need"');
    expect(articleMd).toContain('source: "https://arxiv.org/abs/1706.03762"');
    expect(articleMd).toContain('Self-attention relates different positions.');

    const selectionMd = formatClipPayloadToMarkdown({
      ...basePayload,
      mode: 'selection',
    });
    expect(selectionMd).toContain(
      '> Self-attention relates different positions.',
    );

    const tablesMd = formatClipPayloadToMarkdown({
      ...basePayload,
      mode: 'tables',
    });
    expect(tablesMd).toContain('| Transformer (big) | 28.4 |');

    const codeMd = formatClipPayloadToMarkdown({
      ...basePayload,
      mode: 'code',
    });
    expect(codeMd).toContain('```python');
    expect(codeMd).toContain('def scaled_dot_product');

    const linksMd = formatClipPayloadToMarkdown({
      ...basePayload,
      mode: 'links',
    });
    expect(linksMd).toContain('## 学术/文献链接 (1)');
    expect(linksMd).toContain(
      '![Transformer Model](https://cdn.example.com/transformer.png)',
    );
  });
});
