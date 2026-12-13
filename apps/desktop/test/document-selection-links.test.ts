import { describe, expect, it } from 'vitest';
import { Transformer } from 'markmap-lib';
import type { MapDocument } from '../src/library/library';
import {
  collectKnowledgeWikilinks,
  findWikilinkTarget,
} from '../src/knowledge/knowledge-markdown';
import { collectKnowledgeBlockAnchors } from '../src/knowledge/knowledge-block-anchors';
import { resolveKnowledgeDocumentLocation } from '../src/knowledge/knowledge-document-location';
import {
  resolveDocumentBacklink,
  stripDeletedNoteWikilinks,
} from '../src/knowledge/document-backlinks';
import { buildKnowledgeRelationships } from '../src/knowledge/knowledge-relationship-model';
import { renderMappedMarkdown } from '../src/workbench/markdown-preview-source';
import {
  applySelectionMark,
  linkSelection,
  linkSelectionWithSourceAnchor,
  type MarkdownPreviewSelection,
} from '../src/workbench/markdown-selection';

function note(id: string, relativePath: string, title: string): MapDocument {
  return {
    id,
    relativePath,
    title,
    kind: 'doc',
    category: '',
    mapType: '',
    tags: [],
    createdAt: 0,
    updatedAt: 0,
  };
}

describe('document selection formatting', () => {
  const text = '确认环境';
  const source = '---\r\ntitle: 检查\r\n---\r\n\r\n先确认环境，再确认环境。';
  const from = source.lastIndexOf(text);
  const selection: MarkdownPreviewSelection = {
    source,
    text,
    parts: [{ from, to: from + text.length, active: {}, remove: {} }],
    linkable: true,
  };

  it('wraps only the selected occurrence and preserves metadata and line endings', () => {
    expect(applySelectionMark(selection, 'highlight')).toBe(
      source.replace('再确认环境', '再==确认环境=='),
    );
    expect(applySelectionMark(selection, 'bold')).toBe(
      source.replace('再确认环境', '再**确认环境**'),
    );
    expect(applySelectionMark(selection, 'italic')).toBe(
      source.replace('再确认环境', '再*确认环境*'),
    );
    expect(applySelectionMark(selection, 'strike')).toBe(
      source.replace('再确认环境', '再~~确认环境~~'),
    );
  });

  it('writes the selected text as an alias of the exact target path', () => {
    expect(linkSelection(selection, '环境/配置.md')).toBe(
      source.replace('再确认环境', '再[[环境/配置.md|确认环境]]'),
    );
  });

  it('keeps the text and anchors the full paragraph without altering YAML or CRLF', () => {
    const linked = linkSelectionWithSourceAnchor(
      {
        ...selection,
        anchorBlock: {
          endOffset: source.length,
          endingLine: 4,
          standalone: false,
        },
      },
      '环境/配置.md',
      'sample-source',
    );
    expect(linked).toEqual({
      source:
        source.replace('再确认环境', '再[[环境/配置.md|确认环境]]') +
        ' ^sample-source',
      blockId: 'sample-source',
    });
    expect(
      resolveKnowledgeDocumentLocation(linked!.source, {
        kind: 'anchor',
        anchor: '^sample-source',
      }),
    ).toEqual({ lineIndex: 4, bodyLineIndex: 2, blockId: 'sample-source' });
  });
});

it('protects repeated footnote markers without changing Markdown superscripts and inline code', () => {
  const md = new Transformer([]).md;
  const html = renderMappedMarkdown(
    md,
    '系数[^7]、再引用[^7]、另一项[^note]。H^2^ 与 `[^code]`',
  );
  expect(html.match(/\[\^7\]/g)).toHaveLength(2);
  expect(html).toContain('[^note]');
  expect(html).toContain('H<sup>2</sup>');
  expect(html).toContain('<code>[^code]</code>');
});

describe('document backlinks', () => {
  it('counts links to the exact file, including aliases and headings, and ignores code and comments', () => {
    const base = note('base', '环境/配置.md', '配置');
    const other = note('other', '另一个/配置.md', '配置');
    const referring = note('ref', '检查.md', '检查');
    const sources = [
      '示例在代码中：\x60[[环境/配置.md]]\x60',
      '<!-- [[环境/配置.md]] -->',
      '参阅 [[环境/配置.md#准备|系统配置]] 和 ![[环境/配置.md]]。',
      '别的文档 [[另一个/配置.md]]。',
    ].join('\n');
    const links = collectKnowledgeWikilinks(sources);
    const documents = [other, base, referring];
    expect(
      resolveDocumentBacklink(referring, links, base.relativePath, documents),
    ).toMatchObject({
      document: referring,
      count: 2,
      firstLine: 2,
      occurrences: [
        {
          kind: 'reference',
          targetPath: base.relativePath,
          rawTarget: '环境/配置.md#准备',
          lineIndex: 2,
          occurrence: 0,
        },
        {
          kind: 'reference',
          targetPath: base.relativePath,
          rawTarget: '环境/配置.md',
          lineIndex: 2,
          occurrence: 0,
        },
      ],
    });
    expect(
      resolveDocumentBacklink(base, links, base.relativePath, documents),
    ).toBeNull();
    expect(findWikilinkTarget('配置', documents)).toBeUndefined();
    expect(findWikilinkTarget('另一个\\配置.md', documents)).toBe(other);
  });

  it('locates the intended occurrence after a source paragraph moves', () => {
    const sourceFile = note('source', '矩阵/矩阵知识.md', '矩阵知识');
    const target = note('a', '矩阵/矩阵的本质.md', '矩阵的本质');
    const reference =
      '同时引用 [[矩阵/矩阵的本质.md|第一次]] 和 [[矩阵/矩阵的本质.md|第二次]]。';
    const backlink = resolveDocumentBacklink(
      sourceFile,
      collectKnowledgeWikilinks(reference),
      target.relativePath,
      [target, sourceFile],
    );
    expect(
      backlink?.occurrences.map((occurrence) => occurrence.occurrence),
    ).toEqual([0, 1]);
    expect(
      resolveKnowledgeDocumentLocation(
        '# 标题\n\n' + reference,
        backlink!.occurrences[1],
        [target, sourceFile],
      ),
    ).toMatchObject({
      lineIndex: 2,
      reference: { occurrence: 1 },
    });
    expect(
      resolveKnowledgeDocumentLocation(
        reference.replace(' 和 [[矩阵/矩阵的本质.md|第二次]]', ''),
        backlink!.occurrences[1],
        [target, sourceFile],
      ),
    ).toBeNull();
  });
});

it('preserves heading syntax and hides persisted markers while leaving fenced code visible', () => {
  const md = new Transformer([]).md;
  const source =
    '# 矩阵\n\n正文段落 ^matrix-body\n\n> 矩阵引用\n\n^matrix-quote\n\n\x60\x60\x60txt\n^inside-code\n\x60\x60\x60';
  const html = renderMappedMarkdown(md, source);
  expect(html).toMatch(/<p[^>]*data-seamind-block-anchor="matrix-body"/);
  expect(html).toMatch(
    /<blockquote[^>]*data-seamind-block-anchor="matrix-quote"/,
  );
  expect(html).not.toContain('^matrix-body');
  expect(html).toContain('^inside-code');
  expect(
    collectKnowledgeBlockAnchors(source).map((anchor) => anchor.id),
  ).toEqual(['matrix-body', 'matrix-quote']);
  expect(
    resolveKnowledgeDocumentLocation('# 左\n\n## 定义\n\n# 右\n\n## 定义', {
      kind: 'anchor',
      anchor: '右#定义',
    })?.lineIndex,
  ).toBe(6);
});

describe('knowledge relationships', () => {
  it('groups file pairs, keeps both directions and locations, and reads existing planned file targets', () => {
    const topic = note('a', '数学/矩阵.md', '矩阵');
    const exercise = note('b', '数学/练习.md', '练习');
    const unrelated = note('c', '数学/向量.md', '向量');
    const docs = [topic, exercise, unrelated];
    const source =
      '# 矩阵\n\n## 运算\n\n只作正文提及的向量。\n\n[[数学/练习.md#验证]] 和 [[数学/练习.md#^example]]。';
    const backlink = resolveDocumentBacklink(
      exercise,
      collectKnowledgeWikilinks('相关 [[数学/矩阵.md#运算]]。'),
      topic.relativePath,
      docs,
    )!;
    const empty = buildKnowledgeRelationships(
      topic,
      '# 章节\n\n正文',
      docs,
      [],
    );
    expect(empty.nodes.map(({ title }) => title)).toEqual(['矩阵']);
    const next = buildKnowledgeRelationships(
      topic,
      source,
      docs,
      [backlink],
      [
        {
          id: 'planned:preparation',
          parentId: 'document:数学/矩阵.md/heading:运算:1',
          title: '预习',
          target: { path: unrelated.relativePath },
        },
      ],
    );
    expect(next.nodes).toHaveLength(3);
    expect(next.links.find((edge) => edge.direction === 'both')).toMatchObject({
      backlinks: [
        {
          path: exercise.relativePath,
          location: { kind: 'reference', lineIndex: 0 },
        },
      ],
      outgoing: [
        {
          path: exercise.relativePath,
          location: { kind: 'anchor', anchor: '验证' },
        },
        {
          path: exercise.relativePath,
          location: { kind: 'anchor', anchor: '^example' },
        },
      ],
    });
    expect(next.nodes).toContainEqual(
      expect.objectContaining({
        kind: 'linked',
        title: '练习',
        direction: 'both',
      }),
    );
    expect(next.nodes).toContainEqual(
      expect.objectContaining({
        kind: 'planned',
        title: '向量',
      }),
    );
    expect(
      next.links.find((edge) => edge.direction === 'planned')?.planTitles,
    ).toEqual(['预习']);
    expect(next.nodes.map((node) => node.title)).not.toContain('运算');
  });

  it('restores wikilinks and orphan seamind anchors to plain text when a linked note is deleted', () => {
    const deleted = note('m', '高频交易项目/成熟度矩阵.md', '成熟度矩阵');
    const kept = note('k', '高频交易项目/其他.md', '其他');
    const source = [
      '## 一、总评与 [[高频交易项目/成熟度矩阵.md|成熟度矩阵]] ^seamind-a1b2c3d4e5f6',
      '',
      '正文中也提到 [[成熟度矩阵]]，但不影响 [[高频交易项目/其他.md|其他]] 与 `[[成熟度矩阵]]`。',
    ].join('\n');

    const result = stripDeletedNoteWikilinks(source, deleted, [deleted, kept]);
    expect(result.changed).toBe(true);
    expect(result.source).toBe(
      [
        '## 一、总评与 成熟度矩阵',
        '',
        '正文中也提到 成熟度矩阵，但不影响 [[高频交易项目/其他.md|其他]] 与 `[[成熟度矩阵]]`。',
      ].join('\n'),
    );
  });
});
