import { describe, expect, it } from 'vitest';
import {
  computeFolderChildCounts,
  groupFilteredExplorerPaths,
  matchesIdeExplorerFilter,
} from '../src/terminal/ide/IdeExplorerTree';
import type { IdeDirEntry } from '../src/terminal/ide/ide-types';

describe('IdeExplorerTree helpers', () => {
  it('matches language, data, and git-changed filters accurately', () => {
    const gitChanges = new Map<string, string>([
      ['src/train.py', 'M'],
      ['native/kernel.cu', 'U'],
    ]);

    expect(matchesIdeExplorerFilter('src/train.py', 'all', gitChanges)).toBe(
      true,
    );
    expect(matchesIdeExplorerFilter('src/train.py', 'python', gitChanges)).toBe(
      true,
    );
    expect(
      matchesIdeExplorerFilter('notebooks/exp.ipynb', 'python', gitChanges),
    ).toBe(true);
    expect(matchesIdeExplorerFilter('src/main.c', 'c_cpp', gitChanges)).toBe(
      true,
    );
    expect(
      matchesIdeExplorerFilter('native/kernel.cu', 'c_cpp', gitChanges),
    ).toBe(true);
    expect(matchesIdeExplorerFilter('web/App.tsx', 'ts_js', gitChanges)).toBe(
      true,
    );
    expect(
      matchesIdeExplorerFilter('crates/core/lib.rs', 'rust', gitChanges),
    ).toBe(true);
    expect(
      matchesIdeExplorerFilter('data/prices.csv', 'sql_data', gitChanges),
    ).toBe(true);
    expect(
      matchesIdeExplorerFilter('queries/init.sql', 'sql_data', gitChanges),
    ).toBe(true);
    expect(
      matchesIdeExplorerFilter('src/train.py', 'changed', gitChanges),
    ).toBe(true);
    expect(
      matchesIdeExplorerFilter('src/clean.py', 'changed', gitChanges),
    ).toBe(false);
  });

  it('computes folder child counts from indexedFiles and prefers loaded dirEntries', () => {
    const indexedFiles = [
      'README.md',
      'src/app.py',
      'src/utils/math.py',
      'src/utils/io.py',
      'tests/test_app.py',
    ];
    const loadedDirEntries: Record<string, IdeDirEntry[]> = {
      'src/utils': [
        {
          name: 'math.py',
          relativePath: 'src/utils/math.py',
          isDir: false,
          size: 120,
          isHidden: false,
        },
        {
          name: 'io.py',
          relativePath: 'src/utils/io.py',
          isDir: false,
          size: 80,
          isHidden: false,
        },
        {
          name: '.cache',
          relativePath: 'src/utils/.cache',
          isDir: true,
          size: 0,
          isHidden: true,
        },
      ],
    };

    const counts = computeFolderChildCounts(indexedFiles, loadedDirEntries);
    expect(counts.get('')).toBe(3); // README.md, src, tests
    expect(counts.get('src')).toBe(2); // app.py, utils
    expect(counts.get('tests')).toBe(1); // test_app.py
    expect(counts.get('src/utils')).toBe(3); // loaded dirEntries wins over indexedFiles
  });

  it('groups filtered paths with root files first and sorted subfolders', () => {
    const groups = groupFilteredExplorerPaths([
      'src/b.py',
      'root.py',
      'src/a.py',
      'alpha.py',
      'docs/guide.md',
    ]);
    expect(groups).toEqual([
      { folder: '', files: ['alpha.py', 'root.py'] },
      { folder: 'docs', files: ['docs/guide.md'] },
      { folder: 'src', files: ['src/a.py', 'src/b.py'] },
    ]);
  });
});
