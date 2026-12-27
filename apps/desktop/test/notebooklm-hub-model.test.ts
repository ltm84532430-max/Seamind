import { describe, expect, it } from 'vitest';
import {
  collectAvailableHubCategories,
  filterAndSortHubNotebooks,
  formatNotebookCardDate,
  inferNotebookTopicKind,
  isUntitledNotebookIdTitle,
  resolveNotebookDisplayTitle,
  type NotebookHubMetaMap,
} from '../src/notebooklm/notebooklm-hub-model';
import type { NotebookSummary } from '../src/notebooklm/types';

const SAMPLE_NOTEBOOKS: NotebookSummary[] = [
  {
    id: '7cb0bbd5-4996-4020-81ec-b94b8795fc13',
    title: '7cb0bbd5-4996-4020-81ec-b94b8795fc13',
    sourceCount: 0,
    updatedAt: '2026-12-26T08:00:00Z',
  },
  {
    id: 'nb-ml',
    title: 'Machine Learning Specialization by Andrew Ng',
    sourceCount: 39,
    updatedAt: '2026-06-26T00:00:00Z',
  },
  {
    id: 'nb-cs61c',
    title: '加州大学伯克利分校 CS 61C 课程',
    sourceCount: 173,
    updatedAt: '2026-06-17T00:00:00Z',
  },
  {
    id: 'nb-quant',
    title: '经济市场和交易量化',
    sourceCount: 1,
    updatedAt: '2026-09-06T00:00:00Z',
  },
  {
    id: 'nb-yt',
    title: '油管视频',
    sourceCount: 0,
    updatedAt: '2026-06-23T00:00:00Z',
  },
];

describe('notebooklm-hub-model', () => {
  it('detects UUID fallback titles and resolves friendly display names or aliases', () => {
    const untitled = SAMPLE_NOTEBOOKS[0];
    expect(isUntitledNotebookIdTitle(untitled.title, untitled.id)).toBe(true);
    expect(resolveNotebookDisplayTitle(untitled)).toBe('未命名的笔记本');
    expect(
      resolveNotebookDisplayTitle(untitled, { alias: '线性代数研读' }),
    ).toBe('线性代数研读');
    expect(resolveNotebookDisplayTitle(SAMPLE_NOTEBOOKS[1])).toBe(
      'Machine Learning Specialization by Andrew Ng',
    );
  });

  it('infers visual topic kinds from notebook titles', () => {
    expect(inferNotebookTopicKind('Machine Learning Specialization')).toBe(
      'ai',
    );
    expect(inferNotebookTopicKind('Redis设计与实现')).toBe('code');
    expect(inferNotebookTopicKind('加州大学伯克利分校 CS 61C 课程')).toBe(
      'code',
    );
    expect(inferNotebookTopicKind('高频交易')).toBe('finance');
    expect(inferNotebookTopicKind('油管视频')).toBe('video');
    expect(inferNotebookTopicKind('线性代数数学原理')).toBe('science');
    expect(inferNotebookTopicKind('未命名的笔记本')).toBe('book');
  });

  it('formats ISO timestamps as concise Chinese card dates', () => {
    expect(formatNotebookCardDate('2026-06-26T10:20:00Z')).toBe(
      '2026年6月26日',
    );
    expect(formatNotebookCardDate('2026-12-06')).toBe('2026年12月6日');
    expect(formatNotebookCardDate(null)).toBe('');
  });

  it('filters by category/query and sorts with pinned cards always on top', () => {
    const meta: NotebookHubMetaMap = {
      'nb-quant': { category: '量化金融', pinned: true },
      'nb-ml': { category: '机器学习', lastOpenedAt: 5000 },
      'nb-cs61c': { category: '计算机系统', lastOpenedAt: 2000 },
    };

    const byRecent = filterAndSortHubNotebooks(SAMPLE_NOTEBOOKS, meta, {
      query: '',
      category: '__all__',
      sort: 'recent',
    });
    expect(byRecent[0].id).toBe('nb-quant'); // pinned first
    expect(byRecent[1].id).toBe('nb-ml'); // highest lastOpenedAt
    expect(byRecent[2].id).toBe('nb-cs61c');

    const bySources = filterAndSortHubNotebooks(SAMPLE_NOTEBOOKS, meta, {
      query: '',
      category: '__all__',
      sort: 'sources',
    });
    expect(bySources[0].id).toBe('nb-quant'); // still pinned first
    expect(bySources[1].id).toBe('nb-cs61c'); // 173 sources
    expect(bySources[2].id).toBe('nb-ml'); // 39 sources

    const onlyUncategorized = filterAndSortHubNotebooks(
      SAMPLE_NOTEBOOKS,
      meta,
      {
        query: '',
        category: '__uncategorized__',
        sort: 'recent',
      },
    );
    expect(onlyUncategorized.map((n) => n.id)).toEqual([
      '7cb0bbd5-4996-4020-81ec-b94b8795fc13',
      'nb-yt',
    ]);

    const searched = filterAndSortHubNotebooks(SAMPLE_NOTEBOOKS, meta, {
      query: '量化',
      category: '__all__',
      sort: 'recent',
    });
    expect(searched.map((n) => n.id)).toEqual(['nb-quant']);
  });

  it('collects unique available categories from presets and notebook metadata', () => {
    const cats = collectAvailableHubCategories(['机器学习', '量化金融'], {
      a: { category: '自定义分类' },
      b: { category: '机器学习' },
    });
    expect(cats).toEqual(['机器学习', '量化金融', '自定义分类']);
  });
});
