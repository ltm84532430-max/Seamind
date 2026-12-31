import { describe, expect, it } from 'vitest';
import type { LibrarySnapshot, MapDocument } from '../src/library/library';
import {
  buildIdeKnowledgePartitions,
  countKnowledgeByKind,
  flattenVisibleKnowledgeItems,
} from '../src/terminal/ide/knowledge-split/ide-knowledge-split-model';

function makeDoc(
  overrides: Partial<MapDocument> &
    Pick<MapDocument, 'id' | 'relativePath' | 'title' | 'category' | 'kind'>,
): MapDocument {
  return {
    mapType: overrides.kind === 'mindmap' ? 'knowledge' : 'doc',
    tags: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

const SAMPLE_SNAPSHOT: LibrarySnapshot = {
  rootPath: 'C:/vault',
  categories: [
    '机器学习/01. 线性代数',
    '机器学习/02. 概率统计',
    '408/数据结构',
  ],
  documentCategories: ['机器学习/01. 线性代数', '机器学习/02. 概率统计'],
  mindmapCategories: ['408/数据结构'],
  books: [],
  pdfBooks: [],
  plantumlFiles: [],
  textDocuments: [],
  documents: [
    makeDoc({
      id: 'd10',
      relativePath: '机器学习/01. 线性代数/10. 特征值分解.md',
      title: '10. 特征值分解',
      category: '机器学习/01. 线性代数',
      kind: 'doc',
      tags: ['矩阵', 'SVD'],
      updatedAt: 300,
    }),
    makeDoc({
      id: 'd2',
      relativePath: '机器学习/01. 线性代数/02. 矩阵乘法.md',
      title: '02. 矩阵乘法',
      category: '机器学习/01. 线性代数',
      kind: 'doc',
      tags: ['矩阵'],
      updatedAt: 500,
    }),
    makeDoc({
      id: 'd1',
      relativePath: '机器学习/01. 线性代数/01. 向量空间.md',
      title: '01. 向量空间',
      category: '机器学习/01. 线性代数',
      kind: 'doc',
      tags: ['基础'],
      updatedAt: 100,
    }),
    makeDoc({
      id: 'd-prob',
      relativePath: '机器学习/02. 概率统计/01. 贝叶斯定理.md',
      title: '01. 贝叶斯定理',
      category: '机器学习/02. 概率统计',
      kind: 'doc',
      updatedAt: 200,
    }),
    makeDoc({
      id: 'd-unfiled',
      relativePath: '随手笔记.md',
      title: '随手笔记',
      category: '',
      kind: 'doc',
      updatedAt: 900,
    }),
    makeDoc({
      id: 'd-asset',
      relativePath: 'assets/abc/ignored.md',
      title: '内部资源',
      category: 'assets/abc',
      kind: 'doc',
      updatedAt: 999,
    }),
    makeDoc({
      id: 'm1',
      relativePath: '408/数据结构/01. 栈与队列导图.md',
      title: '01. 栈与队列导图',
      category: '408/数据结构',
      kind: 'mindmap',
      tags: ['408'],
      updatedAt: 400,
    }),
    makeDoc({
      id: 'm2',
      relativePath: '408/数据结构/02. 二叉树导图.md',
      title: '02. 二叉树导图',
      category: '408/数据结构',
      kind: 'mindmap',
      tags: ['408', '树'],
      updatedAt: 800,
    }),
  ],
};

describe('IDE Knowledge Split Partition & Search Model', () => {
  it('counts documents and mindmaps accurately while filtering internal assets', () => {
    const counts = countKnowledgeByKind(SAMPLE_SNAPSHOT);
    expect(counts.docCount).toBe(5);
    expect(counts.mindmapCount).toBe(2);
    expect(countKnowledgeByKind(null)).toEqual({
      docCount: 0,
      mindmapCount: 0,
    });
  });

  it('organizes documents into nested partitions in natural numeric chapter order with unfiled last', () => {
    const roots = buildIdeKnowledgePartitions(
      SAMPLE_SNAPSHOT,
      'doc',
      '',
      'order',
    );
    expect(roots.map((r) => r.name)).toEqual(['机器学习', '未分类']);
    const ml = roots[0];
    expect(ml.totalCount).toBe(4);
    expect(ml.children.map((c) => c.name)).toEqual([
      '01. 线性代数',
      '02. 概率统计',
    ]);
    // Natural numeric sorting: 01 -> 02 -> 10 (NOT lexical 01 -> 10 -> 02!)
    expect(ml.children[0].items.map((i) => i.title)).toEqual([
      '01. 向量空间',
      '02. 矩阵乘法',
      '10. 特征值分解',
    ]);
  });

  it('supports switching to recent-updated ordering and filtering mindmaps separately', () => {
    const docRecent = buildIdeKnowledgePartitions(
      SAMPLE_SNAPSHOT,
      'doc',
      '',
      'recent',
    );
    expect(docRecent[0].children[0].items.map((i) => i.title)).toEqual([
      '02. 矩阵乘法',
      '10. 特征值分解',
      '01. 向量空间',
    ]);

    const maps = buildIdeKnowledgePartitions(
      SAMPLE_SNAPSHOT,
      'mindmap',
      '',
      'order',
    );
    expect(maps.length).toBe(1);
    expect(maps[0].name).toBe('408');
    expect(maps[0].children[0].name).toBe('数据结构');
    expect(maps[0].children[0].items.map((i) => i.title)).toEqual([
      '01. 栈与队列导图',
      '02. 二叉树导图',
    ]);
  });

  it('supports multi-token search across title, partition, and tags, and respects collapse state', () => {
    const hits = buildIdeKnowledgePartitions(
      SAMPLE_SNAPSHOT,
      'doc',
      '线性 矩阵',
      'order',
    );
    const flatHits = flattenVisibleKnowledgeItems(
      hits,
      new Set(['机器学习']),
      true,
    );
    expect(flatHits.map((d) => d.title)).toEqual([
      '02. 矩阵乘法',
      '10. 特征值分解',
    ]);

    const tagHits = buildIdeKnowledgePartitions(
      SAMPLE_SNAPSHOT,
      'mindmap',
      '#408 树',
      'order',
    );
    expect(
      flattenVisibleKnowledgeItems(tagHits, new Set(), true).map(
        (d) => d.title,
      ),
    ).toEqual(['02. 二叉树导图']);

    // When not searching, collapsing a partition hides its descendants from keyboard stepping
    const allDocs = buildIdeKnowledgePartitions(
      SAMPLE_SNAPSHOT,
      'doc',
      '',
      'order',
    );
    const collapsedVisible = flattenVisibleKnowledgeItems(
      allDocs,
      new Set(['机器学习']),
      false,
    );
    expect(collapsedVisible.map((d) => d.title)).toEqual(['随手笔记']);
  });
});
