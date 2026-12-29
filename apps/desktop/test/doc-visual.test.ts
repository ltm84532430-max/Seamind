import { describe, expect, it } from 'vitest';
import {
  buildDocVisualPrompts,
  composeSandboxHtmlDocument,
  computeCorpusHash,
  extractGeneratedHtml,
  extractSelectedDocumentCorpus,
  readLiveDocVisualThemeTokens,
  validateAndExtractGeneratedHtml,
} from '../src/workbench/doc-visual/doc-visual-prompts';
import {
  formatCompactCharCount,
  formatCompactTierLabel,
  groupDocVisualCliModels,
  resolveModelBrandKind,
} from '../src/workbench/doc-visual/doc-visual-types';
import { extractMarkdownHeadings } from '../src/workbench/markdown-outline';

describe('Knowledge document interactive visualization helpers', () => {
  it('computes deterministic corpus hashes and detects source edits', () => {
    const a = computeCorpusHash(
      '# Python For\n\nfor x in items:\n    print(x)',
    );
    const b = computeCorpusHash(
      '# Python For\r\n\r\nfor x in items:\r\n    print(x)\n',
    );
    const c = computeCorpusHash('# Python For\n\nfor x in items:\n    break');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('extracts either full document, distilled long document, or selected H2 sections without overlap duplication', () => {
    const md = [
      '# Python For 循环详解',
      '引言内容',
      '## 1. 基本语法',
      'for i in range(5): pass',
      '## 2. for ... else',
      '正常结束触发 else',
      '### 2.1 break 中断',
      '遇到 break 不会执行 else',
      '## 3. 总结',
      '结语',
    ].join('\n');
    const headings = extractMarkdownHeadings(md);

    const full = extractSelectedDocumentCorpus(md, headings, []);
    expect(full.headingLabels).toEqual([]);
    expect(full.distilled).toBe(false);
    expect(full.corpus).toContain('## 1. 基本语法');
    expect(full.corpus).toContain('## 3. 总结');

    const h2 = headings.find((h) => h.text.includes('for ... else'))!;
    const sub = headings.find((h) => h.text.includes('break 中断'))!;
    const selected = extractSelectedDocumentCorpus(md, headings, [
      h2.lineIndex,
      sub.lineIndex,
    ]);
    expect(selected.corpus).toContain('正常结束触发 else');
    expect(selected.corpus).toContain('遇到 break 不会执行 else');
    expect(selected.corpus).not.toContain('## 1. 基本语法');
    expect(selected.corpus).not.toContain('## 3. 总结');

    // Long document (> 8,800 chars) distills cleanly into outline + bounded section excerpts
    const longMd = [
      '# 超长技术手册',
      '总览引言。',
      ...Array.from(
        { length: 8 },
        (_, idx) =>
          `## 章节 ${idx + 1}\n` +
          `本节核心原理说明与示例代码。\n\`\`\`python\nfor x in range(${idx + 5}):\n    print(x)\n\`\`\`\n` +
          '详细展开分析段落。'.repeat(160),
      ),
    ].join('\n\n');
    const longHeadings = extractMarkdownHeadings(longMd);
    const distilled = extractSelectedDocumentCorpus(longMd, longHeadings, []);
    expect(distilled.distilled).toBe(true);
    expect(distilled.corpus).toContain('## 文档结构大纲');
    expect(distilled.corpus).toContain('章节 1');
    expect(distilled.corpus.length).toBeLessThan(11_000);
  });

  it('strictly validates complete interactive HTML and rejects truncated, static, or JS-broken outputs', () => {
    const valid = validateAndExtractGeneratedHtml(
      '```html\n<!doctype html>\n<html><head><title>For 循环演练</title></head><body><button id="step">Step</button><script>(function(){ const el = document.getElementById("step"); if (el) el.addEventListener("click", () => {}); })();</script></body></html>\n```',
      'For循环',
    );
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.title).toBe('For 循环演练');
      expect(valid.scriptCount).toBe(1);
    }

    // Reproduces the exact 66 KB truncated output bug: unclosed ```html fence & cut-off JS
    const truncatedFence = validateAndExtractGeneratedHtml(
      '```html\n<!doctype html>\n<html><body><button>Next</button><script>var steps = []; steps.push({',
      'For循环',
    );
    expect(truncatedFence.ok).toBe(false);
    if (!truncatedFence.ok) {
      expect(truncatedFence.reason).toBe('truncated');
    }

    // Rejects HTML with JS syntax error inside <script>
    const brokenJs = validateAndExtractGeneratedHtml(
      '<!doctype html><html><body><button>Go</button><script>function broken( { return 1; }</script></body></html>',
      'For循环',
    );
    expect(brokenJs.ok).toBe(false);
    if (!brokenJs.ok) {
      expect(brokenJs.reason).toBe('js-syntax');
    }

    // Rejects static HTML with zero interactive <script>
    const staticOnly = validateAndExtractGeneratedHtml(
      '<!doctype html><html><body><h1>Static Only</h1><p>No script here at all in this page.</p></body></html>',
      'For循环',
    );
    expect(staticOnly.ok).toBe(false);
    if (!staticOnly.ok) {
      expect(staticOnly.reason).toBe('no-script');
    }

    expect(
      extractGeneratedHtml('这里只有纯文本说明，没有网页', 'For'),
    ).toBeNull();
  });

  it('injects Seamind theme tokens, ready handshake, live theme listener, and error reporter into sandbox HTML', () => {
    const tokens = readLiveDocVisualThemeTokens('light');
    const composed = composeSandboxHtmlDocument(
      '<!doctype html><html><head><title>T</title></head><body><div id="app">hi</div><script>void 0;</script></body></html>',
      tokens,
    );
    expect(composed).toContain('--sm-bg:');
    expect(composed).toContain('--sm-accent:');
    expect(composed).toContain('seamind-doc-visual-ready');
    expect(composed).toContain('seamind-doc-visual-theme');
    expect(composed).toContain('seamind-doc-visual-error');
    expect(composed).toContain('<div id="app">hi</div>');
  });

  it('builds app-shell, iterative refinement, and compact-retry prompts cleanly', () => {
    const prompt = buildDocVisualPrompts({
      docTitle: 'For循环',
      corpus: '# For循环\nfor i in range(3): print(i)',
      preset: 'stepper',
      instruction: '增加自定义数组输入',
      compactRetryReason: '模型输出过长触发截断',
      runtimeError: 'TypeError: Cannot read properties of null',
    });
    expect(prompt.systemPrompt).toContain('var(--sm-bg)');
    expect(prompt.systemPrompt).toContain('300～560 行');
    expect(prompt.userPrompt).toContain('步进演练');
    expect(prompt.userPrompt).toContain('增加自定义数组输入');
    expect(prompt.userPrompt).toContain('重要重试约束');
    expect(prompt.userPrompt).toContain(
      'TypeError: Cannot read properties of null',
    );
  });

  it('stacks flat CLI model options into brand-tagged model families with sorted compact tiers', () => {
    const groups = groupDocVisualCliModels(
      [
        {
          id: 'Gemini Hydrogen (XHigh)',
          label: 'Gemini Hydrogen (XHigh)',
          family: 'Gemini Hydrogen',
          tier: 'XHigh',
        },
        {
          id: 'Gemini Hydrogen (Low)',
          label: 'Gemini Hydrogen (Low)',
          family: 'Gemini Hydrogen',
          tier: 'Low',
        },
        {
          id: 'Gemini Hydrogen (Medium)',
          label: 'Gemini Hydrogen (Medium)',
          family: 'Gemini Hydrogen',
          tier: 'Medium',
        },
        {
          id: 'Gemini Hydrogen (High)',
          label: 'Gemini Hydrogen (High)',
          family: 'Gemini Hydrogen',
          tier: 'High',
        },
        {
          id: 'Claude Sonnet 5.5 (High)',
          label: 'Claude Sonnet 5.5 (High)',
          family: 'Claude Sonnet 5.5',
          tier: 'High',
        },
        {
          id: 'Claude Sonnet 5.5 (Medium)',
          label: 'Claude Sonnet 5.5 (Medium)',
          family: 'Claude Sonnet 5.5',
          tier: 'Medium',
        },
        {
          id: 'Orchestrator (Neon)',
          label: 'Orchestrator (Neon)',
          family: 'Orchestrator',
          tier: 'Neon',
        },
        {
          id: 'Orchestrator (Carbon)',
          label: 'Orchestrator (Carbon)',
          family: 'Orchestrator',
          tier: 'Carbon',
        },
      ],
      undefined,
      'agy',
    );

    expect(groups).toHaveLength(3);
    expect(groups[0].family).toBe('Gemini Hydrogen');
    expect(groups[0].brand).toBe('gemini');
    expect(
      groups[0].variants.map((v) => formatCompactTierLabel(v.tier)),
    ).toEqual(['Low', 'Med', 'High', 'XHigh']);
    expect(groups[0].defaultVariant.id).toBe('Gemini Hydrogen (High)');

    expect(groups[1].family).toBe('Claude Sonnet 5.5');
    expect(groups[1].brand).toBe('claude');
    expect(
      groups[1].variants.map((v) => formatCompactTierLabel(v.tier)),
    ).toEqual(['Med', 'High']);

    expect(groups[2].family).toBe('Orchestrator');
    expect(groups[2].brand).toBe('orchestrator');
    expect(groups[2].defaultVariant.id).toBe('Orchestrator (Neon)');

    expect(resolveModelBrandKind('gpt-4o-mini')).toBe('openai');
    expect(resolveModelBrandKind('deepseek-chat')).toBe('deepseek');
    expect(resolveModelBrandKind('qwen2.5-coder:7b')).toBe('qwen');
    expect(resolveModelBrandKind('glm-4-plus')).toBe('glm');
    expect(resolveModelBrandKind('kimi-k2')).toBe('kimi');
    expect(resolveModelBrandKind('grok-3')).toBe('grok');
    expect(resolveModelBrandKind('llama-3.3-70b')).toBe('meta');
    expect(resolveModelBrandKind('mistral-large')).toBe('mistral');
    expect(resolveModelBrandKind('ollama')).toBe('ollama');
    expect(formatCompactCharCount(14712)).toBe('14.7k 字');
    expect(formatCompactCharCount(640)).toBe('640 字');
  });
});
