import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Transformer } from 'markmap-lib';
import markdownItKatex from '@vscode/markdown-it-katex';
import katex from 'katex';
import { parseGraphDocument } from '../src/knowledge/graph-link-parser';
import {
  attachDocumentMemosToIndex,
  matchesGraphQuery,
  queryGraph,
} from '../src/knowledge/knowledge-graph-index';
import {
  countMemoChars,
  deleteDocumentMemo,
  getDocumentMemo,
  loadDocumentMemos,
  migrateDocumentMemoPath,
  resetDocumentMemosForTest,
  saveDocumentMemo,
} from '../src/knowledge/document-memo-store';
import {
  findIncomingUnlinkedMentions,
  linkIncomingMentionInMarkdown,
} from '../src/knowledge/document-backlinks';
import { KnowledgeGraphIndexer } from '../src/knowledge/knowledge-graph-indexer';
import type { GraphLibraryFile, MapDocument } from '../src/library/library';
import { parseInlineGraphConfig } from '../src/knowledge/inline-graph-config';
import { renderMappedMarkdown } from '../src/workbench/markdown-preview-source';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'seamind-graph-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function fixtureCatalog() {
  const documents: MapDocument[] = [];
  const files: Record<string, GraphLibraryFile> = {};
  for (const entry of await readdir(root, {
    withFileTypes: true,
    recursive: true,
  })) {
    if (!entry.isFile()) continue;
    const folder = entry.parentPath
      .slice(root.length)
      .replaceAll('\\', '/')
      .replace(/^\//, '');
    const relativePath = folder ? `${folder}/${entry.name}` : entry.name;
    const isNote = entry.name.endsWith('.md');
    const contentRevision = isNote
      ? createHash('sha256')
          .update(await readFile(join(root, relativePath)))
          .digest('hex')
      : undefined;
    files[relativePath] = { modifiedAt: 1, contentRevision };
    if (isNote)
      documents.push({
        id: relativePath,
        relativePath,
        title: entry.name.slice(0, -3),
        category: folder,
        kind: 'doc',
        tags: [],
        mapType: '',
        createdAt: 1,
        updatedAt: 1,
      });
  }
  return { documents, files };
}

async function readMarkdownFiles(
  paths: string[],
): Promise<Record<string, string>> {
  return Object.fromEntries(
    await Promise.all(
      paths.map(async (path) => [
        path,
        await readFile(join(root, path), 'utf8'),
      ]),
    ),
  );
}

describe('vault graph over Markdown files', () => {
  it('builds directed edges, includes orphan files, and derives local graphs from adjacency', async () => {
    await Promise.all(
      Object.entries({
        A: '[[B]]\n[[C]]',
        B: '[[C]]',
        C: 'No outgoing',
        D: '## Isolated\n\n[Local navigation](#isolated)',
        E: '[[A]]',
      }).map(([name, source]) => writeFile(join(root, `${name}.md`), source)),
    );
    const indexer = new KnowledgeGraphIndexer(readMarkdownFiles);
    const { index } = (await indexer.update(await fixtureCatalog()))!;
    expect(index.nodes.size).toBe(5);
    expect(index.edges.map((edge) => [edge.sourceId, edge.targetId])).toEqual([
      ['A.md', 'B.md'],
      ['A.md', 'C.md'],
      ['B.md', 'C.md'],
      ['E.md', 'A.md'],
    ]);
    expect(index.nodes.get('D.md')?.isOrphan).toBe(true);
    expect(index.nodes.get('C.md')).toMatchObject({
      isOrphan: false,
      inDegree: 2,
      outDegree: 0,
    });
    expect(
      index.incomingIndex.get('A.md')?.map((edge) => edge.sourceId),
    ).toEqual(['E.md']);
    expect(
      index.incomingIndex.get('C.md')?.map((edge) => edge.sourceId),
    ).toEqual(['A.md', 'B.md']);
    expect(queryGraph(index, { direction: 'all' }).nodes).toHaveLength(5);
    expect(
      queryGraph(index, { direction: 'incoming' }, 'C.md', 1).nodes.map(
        (node) => node.id,
      ),
    ).toEqual(['C.md', 'A.md', 'B.md']);
    expect(
      queryGraph(index, { direction: 'incoming' }, 'C.md', 2).nodes.map(
        (node) => node.id,
      ),
    ).toEqual(['C.md', 'A.md', 'B.md', 'E.md']);
    expect(
      queryGraph(index, { direction: 'outgoing' }, 'C.md', 3).nodes,
    ).toHaveLength(1);
  });

  it('refreshes changed paths, preserves renamed targets, heals unresolved links, and removes deleted edges', async () => {
    await writeFile(join(root, 'A.md'), '[[B]] [[Missing]]');
    await writeFile(join(root, 'B.md'), 'Target');
    const reads: string[] = [];
    const indexer = new KnowledgeGraphIndexer((paths) => {
      reads.push(...paths);
      return readMarkdownFiles(paths);
    });
    expect(
      (await indexer.update(await fixtureCatalog()))?.index.unresolvedLinks,
    ).toHaveLength(1);
    reads.length = 0;
    await rename(join(root, 'B.md'), join(root, 'Renamed.md'));
    await writeFile(join(root, 'Missing.md'), 'New target');
    const renamed = (await indexer.update(await fixtureCatalog()))!.index;
    expect(renamed.nodes.get('B.md')?.path).toBe('Renamed.md');
    expect(renamed.edges).toHaveLength(2);
    expect(renamed.unresolvedLinks).toEqual([]);
    expect(reads).toEqual(['Missing.md']);
    const restarted = new KnowledgeGraphIndexer(
      readMarkdownFiles,
      indexer.identityHistory(),
    );
    const afterRestart = (await restarted.update(await fixtureCatalog()))!
      .index;
    expect(afterRestart.nodes.get('B.md')?.path).toBe('Renamed.md');
    expect(afterRestart.edges).toHaveLength(2);
    reads.length = 0;
    await writeFile(join(root, 'A.md'), '[[Renamed]]');
    expect(
      (await indexer.update(await fixtureCatalog()))?.index.edges,
    ).toHaveLength(1);
    expect(reads).toEqual(['A.md']);
    await rm(join(root, 'Renamed.md'));
    expect((await indexer.update(await fixtureCatalog()))?.index.edges).toEqual(
      [],
    );
  });

  it('resolves aliases, relative paths, encoded names, anchors and attachments without collapsing duplicate filenames', async () => {
    await mkdir(join(root, '外部'));
    await mkdir(join(root, '资料'));
    await writeFile(
      join(root, '入口.md'),
      '[[同名]]\n[[资料/同名#标题|名称]]\n[编码名](资料/数%20学.md#%5Epoint)\n![[代称]]\n![](资料/示意图.png)',
    );
    await writeFile(join(root, '资料', '同名.md'), '内容');
    await writeFile(join(root, '外部', '同名.md'), '其他内容');
    await writeFile(
      join(root, '资料', '数 学.md'),
      '---\naliases: [代称]\ntags: [数学]\n---\n正文 ^point',
    );
    await writeFile(join(root, '资料', '示意图.png'), 'fixture');
    const indexer = new KnowledgeGraphIndexer(readMarkdownFiles);
    const { index } = (await indexer.update(await fixtureCatalog()))!;
    expect(index.unresolvedLinks).toMatchObject([
      { reason: 'ambiguous', target: '同名' },
    ]);
    expect(index.outgoingIndex.get('入口.md')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          targetId: '资料/同名.md',
          occurrences: [
            expect.objectContaining({ heading: '标题', displayText: '名称' }),
          ],
        }),
        expect.objectContaining({
          targetId: '资料/数 学.md',
          weight: 2,
          occurrences: [
            expect.objectContaining({ blockId: 'point' }),
            expect.objectContaining({ type: 'embed' }),
          ],
        }),
      ]),
    );
    expect(queryGraph(index, { direction: 'all' }).nodes).toHaveLength(4);
    expect(
      queryGraph(index, { direction: 'all', attachments: true }).nodes,
    ).toHaveLength(5);
    expect(
      queryGraph(index, { direction: 'all', tag: '数学' }).nodes[0].title,
    ).toBe('数 学');
    const excluded = (await indexer.update({
      ...(await fixtureCatalog()),
      exclusions: { folders: ['外部'], files: ['资料/同名.md'] },
    }))!.index;
    expect(excluded.byPath.has('外部/同名.md')).toBe(false);
    expect(excluded.byPath.has('资料/同名.md')).toBe(false);
  });

  it('ignores pseudo-links in frontmatter, inline code, comments, and fenced or indented code', () => {
    const source = [
      '---',
      'title: "[[YAML]]"',
      '---',
      '# Title',
      '`[[Inline]]` <!-- [[Comment]] -->',
      '',
      '    [[Indented]]',
      '```md',
      '[[Fence]]',
      '```',
      '',
      '[[Real|ref]]',
      '[other](real.md)',
      '<!--',
      '[[Block comment]]',
      '-->',
      'Begin %% [[Obsidian inline comment]] %% end.',
      '',
      '%%',
      '[[Obsidian block comment]]',
      '',
      '[comment](ignored.md)',
      '%%',
    ].join('\n');
    expect(
      parseGraphDocument(source).links.map(({ target, line }) => [
        target,
        line,
      ]),
    ).toEqual([
      ['Real', 11],
      ['real.md', 12],
    ]);
  });

  it('disambiguates vault paths and explicit relative paths without changing the disk spelling', async () => {
    const unicodeName = 'Cafe\u0301.md';
    await mkdir(join(root, 'notes', 'chapter'), { recursive: true });
    await mkdir(join(root, 'chapter'));
    await writeFile(
      join(root, 'notes', 'A.md'),
      '[[chapter/B]]\n[[./chapter/B]]\n[[Café]]',
    );
    await writeFile(join(root, 'notes', 'chapter', 'B.md'), 'local');
    await writeFile(join(root, 'chapter', 'B.md'), 'global');
    await writeFile(join(root, unicodeName), '[src](notes/A.md)');
    const indexer = new KnowledgeGraphIndexer(readMarkdownFiles);
    const { index, failedPaths } = (await indexer.update(
      await fixtureCatalog(),
    ))!;
    expect(failedPaths).toEqual([]);
    expect(
      index.outgoingIndex.get('notes/A.md')?.map((edge) => edge.targetId),
    ).toEqual(['chapter/B.md', 'notes/chapter/B.md', unicodeName]);
    expect(index.outgoingIndex.get(unicodeName)?.[0].targetId).toBe(
      'notes/A.md',
    );
  });

  it('renders a sized graph placeholder in flow between ordinary Markdown blocks', () => {
    const config =
      'scope: local\ncenter: 资料/数 学.md\ndepth: 2\nheight: 420\nshowIncoming: false';
    const markdown = [
      '# Introduction',
      '',
      '```knowledge-graph',
      config,
      '```',
      '',
      'Tail paragraph.',
    ].join('\n');
    const html = renderMappedMarkdown(new Transformer([]).md, markdown);
    expect(html).toMatch(
      /<h1[^>]*>Introduction<\/h1>\s*<div class="seamind-inline-graph-host"[^>]*><\/div>\s*<p[^>]*>Tail paragraph\.<\/p>/,
    );
    expect(parseInlineGraphConfig(config)).toMatchObject({
      center: '资料/数 学.md',
      depth: 2,
      height: 420,
      showIncoming: false,
      showOutgoing: true,
    });
    expect(parseInlineGraphConfig('height: 999999')?.height).toBe(720);
    expect(parseInlineGraphConfig('scope: [')).toBeNull();
  });

  it('builds unresolved ghost nodes, inline #tag nodes, and supports Obsidian search query syntax', async () => {
    await mkdir(join(root, 'quant'));
    await writeFile(
      join(root, 'quant', 'Strategy.md'),
      '# 策略\n\n讨论 [[成熟度矩阵]] 以及 #量化交易 标签。\n',
    );
    await writeFile(
      join(root, 'Overview.md'),
      '# 总览\n\n这里提到了 策略 的概念，但还没有加双链。\n',
    );
    const catalog = await fixtureCatalog();
    const indexer = new KnowledgeGraphIndexer(readMarkdownFiles);
    const { index, sources } = (await indexer.update(catalog))!;

    expect(index.unresolvedNodes.size).toBe(1);
    expect(index.tagNodes.has('tag:量化交易')).toBe(true);

    const withGhostsAndTags = queryGraph(index, {
      direction: 'all',
      includeUnresolved: true,
      includeTags: true,
    });
    expect(withGhostsAndTags.nodes.some((n) => n.type === 'unresolved')).toBe(
      true,
    );
    expect(withGhostsAndTags.nodes.some((n) => n.type === 'tag')).toBe(true);
    expect(withGhostsAndTags.edges.length).toBeGreaterThanOrEqual(2);

    const strategyNode = index.byPath.get('quant/Strategy.md')!;
    expect(matchesGraphQuery(strategyNode, 'path:quant tag:#量化交易')).toBe(
      true,
    );
    expect(matchesGraphQuery(strategyNode, '-path:quant')).toBe(false);

    const unlinked = findIncomingUnlinkedMentions(
      'quant/Strategy.md',
      ['策略'],
      sources,
      catalog.documents,
    );
    expect(unlinked).toHaveLength(1);
    expect(unlinked[0].document.relativePath).toBe('Overview.md');

    const rewritten = linkIncomingMentionInMarkdown(
      sources.get('Overview.md')!,
      unlinked[0].occurrences[0],
      'Strategy',
      'quant/Strategy.md',
    );
    expect(rewritten).toContain('[[Strategy|策略]]');
  });

  it('binds non-empty reflection memos to documents, displays only memos with text in Star Graph, migrates on rename, and renders KaTeX math', async () => {
    resetDocumentMemosForTest();
    await writeFile(join(root, 'Alpha.md'), '# Alpha 线性代数\n');
    await writeFile(join(root, 'Beta.md'), '# Beta 矩阵分解\n');

    const indexer = new KnowledgeGraphIndexer(readMarkdownFiles);
    const { index } = (await indexer.update(await fixtureCatalog()))!;

    // Whitespace-only memos have 0 chars and must NOT be stored or shown in Star Graph
    expect(countMemoChars('   \n\t  ')).toBe(0);
    expect(saveDocumentMemo('Alpha.md', '   \n\t  ', 'Alpha')).toBeNull();
    expect(getDocumentMemo('Alpha.md')).toBeNull();
    expect(loadDocumentMemos().size).toBe(0);

    // Non-empty memo with math & wikilink attaches cleanly to Alpha.md and connects to Beta.md
    const memoMarkdown =
      '核心体会：对称矩阵满足 $A = A^T$，特征分解写作\n\n$$A = Q \\Lambda Q^T$$\n\n延伸阅读 [[Beta]] #线代心得';
    const saved = saveDocumentMemo('Alpha.md', memoMarkdown, 'Alpha');
    expect(saved).not.toBeNull();
    expect(saved!.charCount).toBe(countMemoChars(memoMarkdown));
    expect(saved!.charCount).toBeGreaterThan(0);

    const enriched = attachDocumentMemosToIndex(index, loadDocumentMemos());
    expect(enriched.memoNodes?.size).toBe(1);

    // Global graph with includeMemos=true shows the bound memo node and edges
    const globalWithMemos = queryGraph(enriched, {
      direction: 'all',
      includeMemos: true,
    });
    const memoNode = globalWithMemos.nodes.find((n) => n.type === 'memo');
    expect(memoNode).toBeDefined();
    expect(memoNode!.title).toBe('小记 · Alpha');
    expect(memoNode!.memoDocPath).toBe('Alpha.md');
    expect(memoNode!.memoCharCount).toBe(saved!.charCount);
    expect(memoNode!.tags).toContain('线代心得');
    // Binding edge Alpha -> memo + wikilink edge memo -> Beta
    expect(
      globalWithMemos.edges.some(
        (e) => e.sourceId === 'Alpha.md' && e.targetId === memoNode!.id,
      ),
    ).toBe(true);
    expect(
      globalWithMemos.edges.some(
        (e) => e.sourceId === memoNode!.id && e.targetId === 'Beta.md',
      ),
    ).toBe(true);

    // Local graph centered on Alpha.md (depth 1) also shows its bound memo node
    const localWithMemo = queryGraph(
      enriched,
      { direction: 'all', includeMemos: true },
      'Alpha.md',
      1,
    );
    expect(localWithMemo.nodes.some((n) => n.id === memoNode!.id)).toBe(true);

    // Turning includeMemos off hides memo nodes
    const hiddenMemos = queryGraph(enriched, {
      direction: 'all',
      includeMemos: false,
    });
    expect(hiddenMemos.nodes.some((n) => n.type === 'memo')).toBe(false);

    // KaTeX math in memo renders cleanly through the exact same Markdown + KaTeX renderer as Knowledge docs
    const transformer = new Transformer();
    transformer.md.use(markdownItKatex, { katex, throwOnError: false });
    const html = renderMappedMarkdown(transformer.md, memoMarkdown);
    expect(html).toContain('katex');
    expect(html).toContain('katex-display');

    // Migrating document path carries its memo cleanly
    expect(
      migrateDocumentMemoPath('Alpha.md', 'Archive/Alpha2.md', 'Alpha2'),
    ).toBe(true);
    expect(getDocumentMemo('Alpha.md')).toBeNull();
    expect(getDocumentMemo('Archive/Alpha2.md')?.charCount).toBe(
      saved!.charCount,
    );

    // Clearing memo removes it from storage and Star Graph
    expect(deleteDocumentMemo('Archive/Alpha2.md')).toBe(true);
    expect(loadDocumentMemos().size).toBe(0);
    const afterClear = attachDocumentMemosToIndex(index, loadDocumentMemos());
    expect(afterClear.memoNodes?.size ?? 0).toBe(0);
  });
});
