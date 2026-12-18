import { describe, expect, it } from 'vitest';
import { parseHtmlCardDefinition } from '../src/app/app-style-utils';
import {
  clampDocHtmlHeight,
  clampDocHtmlWidth,
  extractHtmlCardFromElement,
  formatHtmlCardMarkdownBlock,
  insertHtmlEmbedIntoMarkdown,
  moveDocumentHtmlEmbed,
} from '../src/knowledge/document-html-embed';
import { markdownBody } from '../src/mindmap/commands';

const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000';

describe('Knowledge Base local HTML embed helpers', () => {
  it('formats a canonical seamind-html-card block accepted by parseHtmlCardDefinition', () => {
    const block = formatHtmlCardMarkdownBlock({
      assetId: VALID_UUID,
      entryPath: 'demos\\fourier_epicycles.html',
      title: '傅里叶级数交互演示',
      width: 1200, // clamped to 960
      height: 520,
    });

    expect(block.startsWith('```seamind-html-card\n')).toBe(true);
    expect(block.endsWith('\n```')).toBe(true);

    const jsonBody = block
      .replace(/^```seamind-html-card\n/, '')
      .replace(/\n```$/, '');
    const parsed = parseHtmlCardDefinition(jsonBody);
    expect(parsed).toEqual({
      assetId: VALID_UUID,
      entryPath: 'demos/fourier_epicycles.html',
      title: '傅里叶级数交互演示',
      width: 960,
      height: 520,
    });
  });

  it('clamps width and height cleanly within schema bounds', () => {
    expect(clampDocHtmlWidth(50)).toBe(180);
    expect(clampDocHtmlWidth(2000)).toBe(960);
    expect(clampDocHtmlHeight(40)).toBe(120);
    expect(clampDocHtmlHeight(1500)).toBe(700);
  });

  it('inserts HTML embed blocks cleanly at cursor offset or document end', () => {
    const block = formatHtmlCardMarkdownBlock({
      assetId: VALID_UUID,
      entryPath: 'viz.html',
      title: '可视化',
      height: 480,
    });

    const appended = insertHtmlEmbedIntoMarkdown('# 标题\n\n正文内容', block);
    expect(appended).toBe(`# 标题\n\n正文内容\n\n${block}\n`);

    const source = '第一段\n\n第二段';
    const mid = insertHtmlEmbedIntoMarkdown(source, block, 4);
    expect(mid).toBe(`第一段\n\n${block}\n\n第二段`);
  });

  it('extracts valid card metadata from placeholder attributes and rejects unsafe paths', () => {
    const fakeEl = {
      dataset: {
        seamindAssetId: VALID_UUID,
        seamindEntryPath: 'index.html',
        seamindTitle: '交互实验',
        seamindWidth: '860',
        seamindHeight: '480',
      },
      textContent: '交互实验',
    } as unknown as HTMLElement;

    expect(extractHtmlCardFromElement(fakeEl)).toEqual({
      assetId: VALID_UUID,
      entryPath: 'index.html',
      title: '交互实验',
      width: 860,
      height: 480,
    });

    const unsafeEl = {
      dataset: {
        seamindAssetId: VALID_UUID,
        seamindEntryPath: '../secret.html',
        seamindTitle: '非法路径',
        seamindWidth: '860',
        seamindHeight: '480',
      },
      textContent: '',
    } as unknown as HTMLElement;
    expect(extractHtmlCardFromElement(unsafeEl)).toBeNull();
  });

  it('moves seamind-html-card blocks upward and downward while preserving YAML frontmatter', () => {
    const block = formatHtmlCardMarkdownBlock({
      assetId: VALID_UUID,
      entryPath: 'demo.html',
      title: '交互图',
      height: 480,
    });
    const body = `# 第一节\n\n段落一\n\n${block}\n\n## 第二节\n\n段落二\n`;
    const doc = `---\ntitle: 测试文档\n---\n\n${body}`;

    // `renderMappedMarkdown` runs markdown-it on `markdownBody(doc)`, which retains the
    // leading `\n\n` after the closing `---` fence.
    const parsedLines = markdownBody(doc).split('\n');
    const blockLineCount = block.split('\n').length;
    const fromStart = parsedLines.indexOf('```seamind-html-card');
    const fromEnd = fromStart + blockLineCount;
    const afterLastParagraph = parsedLines.length;

    // Move upward before `# 第一节` (line 2 in markdownBody)
    const movedUp = moveDocumentHtmlEmbed(
      doc,
      fromStart,
      fromEnd,
      2,
      VALID_UUID,
    );
    expect(
      movedUp.startsWith('---\ntitle: 测试文档\n---\n\n```seamind-html-card'),
    ).toBe(true);
    expect(movedUp.indexOf('```seamind-html-card')).toBeLessThan(
      movedUp.indexOf('# 第一节'),
    );

    // Move downward after `段落二`
    const movedDown = moveDocumentHtmlEmbed(
      doc,
      fromStart,
      fromEnd,
      afterLastParagraph,
      VALID_UUID,
    );
    expect(movedDown.indexOf('段落二')).toBeLessThan(
      movedDown.indexOf('```seamind-html-card'),
    );
    expect(movedDown.startsWith('---\ntitle: 测试文档\n---\n\n# 第一节')).toBe(
      true,
    );

    // Also works without YAML frontmatter
    const plainLines = body.split('\n');
    const plainStart = plainLines.indexOf('```seamind-html-card');
    const movedPlain = moveDocumentHtmlEmbed(
      body,
      plainStart,
      plainStart + blockLineCount,
      0,
      VALID_UUID,
    );
    expect(movedPlain.startsWith('```seamind-html-card\n')).toBe(true);
    expect(movedPlain.indexOf('```seamind-html-card')).toBeLessThan(
      movedPlain.indexOf('# 第一节'),
    );

    // Dropping onto itself or wrong assetId is a safe no-op
    expect(
      moveDocumentHtmlEmbed(doc, fromStart, fromEnd, fromStart, VALID_UUID),
    ).toBe(doc);
    expect(
      moveDocumentHtmlEmbed(doc, fromStart, fromEnd, 0, 'wrong-uuid'),
    ).toBe(doc);
  });
});
