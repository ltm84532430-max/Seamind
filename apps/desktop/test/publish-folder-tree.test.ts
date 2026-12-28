import { describe, expect, it } from 'vitest';
import {
  addPublishFolderPath,
  buildPublishFolderTree,
  computeFallbackPublishTargetPath,
  createDefaultSiteConfig,
  deletePublishFolderPaths,
  flattenPublishFolderTree,
  formatPublishFolderOptionLabel,
  movePublishManifestItem,
  normalizePublishFolderPath,
  renamePublishFolderPaths,
  resolveNewPublishFolderPath,
} from '../src/publish/publish-model';
import type { PublishManifestItem } from '../src/publish/publish-types';

function makeItem(
  id: string,
  folder: string,
  title: string,
): PublishManifestItem {
  return {
    id,
    sourceKind: 'custom',
    folder,
    title,
    slug: title.replace(/\.md$/, ''),
    addedAt: 1,
  };
}

describe('publish nested subfolder helpers', () => {
  it('normalizes and resolves new subfolder paths matching Knowledge Base behavior', () => {
    expect(normalizePublishFolderPath(' 第一周 \\ 线性代数 / / 矩阵 ')).toBe(
      '第一周/线性代数/矩阵',
    );
    expect(resolveNewPublishFolderPath('线性代数', '第一周基本数学知识')).toBe(
      '第一周基本数学知识/线性代数',
    );
    expect(
      resolveNewPublishFolderPath('线性代数/矩阵乘法', '第一周基本数学知识'),
    ).toBe('第一周基本数学知识/线性代数/矩阵乘法');
    expect(
      resolveNewPublishFolderPath(
        '第一周基本数学知识/线性代数',
        '第一周基本数学知识',
      ),
    ).toBe('第一周基本数学知识/线性代数');
    expect(resolveNewPublishFolderPath('第二周概率论', null)).toBe(
      '第二周概率论',
    );
  });

  it('builds a hierarchical tree with recursive item counts and indented options', () => {
    const folders = addPublishFolderPath(
      ['第一周基本数学知识', '第二周统计基础'],
      '第一周基本数学知识/线性代数/矩阵',
    );
    const itemsMap = new Map<string, PublishManifestItem[]>([
      ['第一周基本数学知识', [makeItem('a', '第一周基本数学知识', '导学.md')]],
      [
        '第一周基本数学知识/线性代数/矩阵',
        [
          makeItem('b', '第一周基本数学知识/线性代数/矩阵', '矩阵乘法.md'),
          makeItem('c', '第一周基本数学知识/线性代数/矩阵', '逆矩阵.md'),
        ],
      ],
    ]);

    const tree = buildPublishFolderTree(folders, itemsMap);
    expect(tree).toHaveLength(2);
    expect(tree[0].name).toBe('第一周基本数学知识');
    expect(tree[0].totalItemsCount).toBe(3);
    expect(tree[0].children).toHaveLength(1);
    expect(tree[0].children[0].path).toBe('第一周基本数学知识/线性代数');
    expect(tree[0].children[0].totalItemsCount).toBe(2);
    expect(tree[0].children[0].children[0].path).toBe(
      '第一周基本数学知识/线性代数/矩阵',
    );
    expect(tree[0].children[0].children[0].depth).toBe(2);

    const flat = flattenPublishFolderTree(tree);
    expect(flat.map(formatPublishFolderOptionLabel)).toEqual([
      '第一周基本数学知识',
      '\u3000└ 线性代数',
      '\u3000\u3000└ 矩阵',
      '第二周统计基础',
    ]);
  });

  it('cascades folder rename to all nested subfolders and items', () => {
    const folders = [
      '第一周基本数学知识',
      '第一周基本数学知识/线性代数',
      '第一周基本数学知识/线性代数/矩阵',
      '第二周',
    ];
    const items = [
      makeItem('1', '第一周基本数学知识/线性代数', '向量.md'),
      makeItem('2', '第一周基本数学知识/线性代数/矩阵', '特征值.md'),
      makeItem('3', '第二周', '分布.md'),
    ];

    const renamed = renamePublishFolderPaths(
      folders,
      items,
      '第一周基本数学知识/线性代数',
      '线代核心',
    );
    expect(renamed.nextPath).toBe('第一周基本数学知识/线代核心');
    expect(renamed.folders).toEqual([
      '第一周基本数学知识',
      '第一周基本数学知识/线代核心',
      '第一周基本数学知识/线代核心/矩阵',
      '第二周',
    ]);
    expect(renamed.items.map((i) => i.folder)).toEqual([
      '第一周基本数学知识/线代核心',
      '第一周基本数学知识/线代核心/矩阵',
      '第二周',
    ]);
  });

  it('deletes a subfolder subtree and lifts its items safely to the parent folder', () => {
    const folders = [
      '第一周基本数学知识',
      '第一周基本数学知识/线性代数',
      '第一周基本数学知识/线性代数/矩阵',
    ];
    const items = [
      makeItem('1', '第一周基本数学知识/线性代数/矩阵', '特征值.md'),
    ];

    const deleted = deletePublishFolderPaths(
      folders,
      items,
      '第一周基本数学知识/线性代数',
    );
    expect(deleted.fallbackFolder).toBe('第一周基本数学知识');
    expect(deleted.folders).toEqual(['第一周基本数学知识']);
    expect(deleted.items[0].folder).toBe('第一周基本数学知识');
  });

  it('defaults new projects to clean 1:1 repository mode and maps direct target paths', () => {
    expect(createDefaultSiteConfig().enableSite).toBe(false);
    expect(
      computeFallbackPublishTargetPath(
        {
          id: 'nb-1',
          sourceKind: 'jupyter',
          folder: 'Python基本知识',
          title: '变量和数据类型.ipynb',
          slug: '变量和数据类型',
          addedAt: 1,
        },
        false,
      ),
    ).toBe('Python基本知识/变量和数据类型.ipynb');
    expect(
      computeFallbackPublishTargetPath(
        {
          id: 'readme-1',
          sourceKind: 'custom',
          folder: 'Python基本知识',
          title: 'README.md',
          slug: 'README',
          customTargetPath: 'README.md',
          addedAt: 1,
        },
        false,
      ),
    ).toBe('README.md');
    expect(
      computeFallbackPublishTargetPath(
        {
          id: 'nb-1',
          sourceKind: 'jupyter',
          folder: 'Python基本知识',
          title: '变量和数据类型.ipynb',
          slug: '变量和数据类型',
          addedAt: 1,
        },
        true,
      ),
    ).toBe('docs/Python基本知识/变量和数据类型.md');
  });

  it('moves files into nested subfolders and reorders items accurately', () => {
    const baseItems: PublishManifestItem[] = [
      {
        ...makeItem('readme', 'Python基本知识', 'README.md'),
        customTargetPath: 'README.md',
      },
      makeItem('vars', 'Python基本知识', '变量和数据类型.ipynb'),
      makeItem('list', 'Python基本知识', '列表的基本使用.ipynb'),
      makeItem('set', 'Python基本知识', '集合的基本使用.ipynb'),
    ];

    // 1) Move file into empty subfolder
    const intoSub = movePublishManifestItem(baseItems, 'vars', {
      kind: 'into-folder',
      folderPath: 'Python基本知识/第一周变量和数据类型',
    });
    expect(intoSub.changed).toBe(true);
    expect(intoSub.targetFolder).toBe('Python基本知识/第一周变量和数据类型');
    expect(intoSub.items.find((i) => i.id === 'vars')?.folder).toBe(
      'Python基本知识/第一周变量和数据类型',
    );

    // 2) Reorder within same folder: move 'set' before 'list'
    const reordered = movePublishManifestItem(intoSub.items, 'set', {
      kind: 'before-item',
      targetItemId: 'list',
      folderPath: 'Python基本知识',
    });
    expect(reordered.changed).toBe(true);
    expect(
      reordered.items
        .filter((i) => i.folder === 'Python基本知识')
        .map((i) => i.id),
    ).toEqual(['readme', 'set', 'list']);

    // 3) Move across folders directly after another item
    const movedAfter = movePublishManifestItem(reordered.items, 'list', {
      kind: 'after-item',
      targetItemId: 'vars',
      folderPath: 'Python基本知识/第一周变量和数据类型',
    });
    expect(movedAfter.changed).toBe(true);
    expect(
      movedAfter.items
        .filter((i) => i.folder === 'Python基本知识/第一周变量和数据类型')
        .map((i) => i.id),
    ).toEqual(['vars', 'list']);

    // 4) Dropping onto own folder or onto itself is a clean no-op
    expect(
      movePublishManifestItem(baseItems, 'vars', {
        kind: 'into-folder',
        folderPath: 'Python基本知识',
      }).changed,
    ).toBe(false);
    expect(
      movePublishManifestItem(baseItems, 'vars', {
        kind: 'before-item',
        targetItemId: 'vars',
        folderPath: 'Python基本知识',
      }).changed,
    ).toBe(false);

    // 5) Moving root README.md keeps explicit repo-root customTargetPath intact
    const movedReadme = movePublishManifestItem(baseItems, 'readme', {
      kind: 'into-folder',
      folderPath: 'Python基本知识/第一周变量和数据类型',
    });
    expect(movedReadme.changed).toBe(true);
    expect(
      movedReadme.items.find((i) => i.id === 'readme')?.customTargetPath,
    ).toBe('README.md');
  });
});
