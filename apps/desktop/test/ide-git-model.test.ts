import { describe, expect, it } from 'vitest';
import {
  buildGitFileTree,
  buildHunkPatch,
  buildResolvedConflictText,
  buildSelectedLinesPatch,
  buildSideBySideRows,
  groupBranchesByFolder,
  layoutCommitGraphLanes,
  parseMergeConflicts,
  splitGitFilePath,
} from '../src/terminal/ide/git/ide-git-model';
import type { IdeGitDiffHunk } from '../src/terminal/ide/ide-types';

describe('Gitilla-aligned IDE Git model', () => {
  it('compresses single-child folder chains cleanly and preserves descendant paths', () => {
    const tree = buildGitFileTree([
      {
        relativePath: 'backend/src/hft_modeling/features/research/a.py',
        status: 'M',
        staged: false,
      },
      {
        relativePath: 'backend/src/hft_modeling/features/research/b.py',
        status: 'U',
        staged: false,
      },
      { relativePath: '.gitignore', status: 'M', staged: false },
    ]);

    expect(tree).toHaveLength(2);
    expect(tree[0].isDir).toBe(true);
    expect(tree[0].name).toBe('backend/src/hft_modeling/features/research');
    expect(tree[0].allPaths).toEqual([
      'backend/src/hft_modeling/features/research/a.py',
      'backend/src/hft_modeling/features/research/b.py',
    ]);
    expect(tree[1].name).toBe('.gitignore');
    expect(splitGitFilePath('frontend/src/pages/index.js')).toEqual({
      fileName: 'index.js',
      parentDir: 'frontend/src/pages',
    });
  });

  it('builds exact hunk and line-level unified patches for forward and reverse apply', () => {
    const hunk: IdeGitDiffHunk = {
      header: '@@ -10,4 +10,5 @@ def train():',
      oldStart: 10,
      oldLines: 4,
      newStart: 10,
      newLines: 5,
      lines: [
        { kind: 'context', oldLine: 10, newLine: 10, text: 'lr = 1e-4' },
        { kind: 'del', oldLine: 11, newLine: null, text: 'bs = 16' },
        { kind: 'add', oldLine: null, newLine: 11, text: 'bs = 32' },
        { kind: 'add', oldLine: null, newLine: 12, text: 'warmup = 100' },
        { kind: 'context', oldLine: 12, newLine: 13, text: 'return lr' },
      ],
    };

    const fullHunk = buildHunkPatch('src/train.py', hunk);
    expect(fullHunk).toContain('@@ -10,4 +10,5 @@');
    expect(fullHunk).toContain('-bs = 16');
    expect(fullHunk).toContain('+warmup = 100');

    // Stage ONLY line index 3 (`+warmup = 100`) -> unselected `-bs = 16` turns into context, unselected `+bs = 32` omitted!
    const singleLineStage = buildSelectedLinesPatch(
      'src/train.py',
      hunk,
      new Set([3]),
      false,
    );
    expect(singleLineStage).not.toBeNull();
    expect(singleLineStage).toContain('@@ -10,3 +10,4 @@');
    expect(singleLineStage).toContain(' bs = 16');
    expect(singleLineStage).not.toContain('+bs = 32');
    expect(singleLineStage).toContain('+warmup = 100');

    // Reverse unstage ONLY `+warmup = 100`
    const singleLineUnstage = buildSelectedLinesPatch(
      'src/train.py',
      hunk,
      new Set([3]),
      true,
    );
    expect(singleLineUnstage).toContain('@@ -10,3 +10,4 @@');
    expect(singleLineUnstage).toContain(' bs = 32');
    expect(singleLineUnstage).toContain('+warmup = 100');

    // Side-by-side pairs del/add rows cleanly
    const sbs = buildSideBySideRows(hunk);
    expect(sbs).toHaveLength(4);
    expect(sbs[1].left?.line.text).toBe('bs = 16');
    expect(sbs[1].right?.line.text).toBe('bs = 32');
    expect(sbs[2].left).toBeUndefined();
    expect(sbs[2].right?.line.text).toBe('warmup = 100');
  });

  it('computes deterministic multi-lane commit graph lanes and groups slash branches', () => {
    const graph = layoutCommitGraphLanes([
      { hash: 'c4', parents: ['c3', 'c2'] },
      { hash: 'c3', parents: ['c1'] },
      { hash: 'c2', parents: ['c1'] },
      { hash: 'c1', parents: [] },
    ]);
    expect(graph.columns).toBeGreaterThanOrEqual(2);
    expect(graph.rows).toHaveLength(4);
    expect(graph.rows[0].parents).toHaveLength(2);
    expect(graph.rows[0].parents[0].lane).not.toBe(
      graph.rows[0].parents[1].lane,
    );

    const grouped = groupBranchesByFolder([
      {
        name: 'main',
        isCurrent: true,
        isRemote: false,
        shortHash: 'abc1234',
        subject: 'init',
      },
      {
        name: 'feature/onchain-p1',
        isCurrent: false,
        isRemote: false,
        shortHash: 'def5678',
        subject: 'feat',
      },
      {
        name: 'feature/vol-surface',
        isCurrent: false,
        isRemote: false,
        shortHash: '1112222',
        subject: 'vol',
      },
    ]);
    expect(grouped.topLevel).toHaveLength(1);
    expect(grouped.folders).toHaveLength(1);
    expect(grouped.folders[0].folder).toBe('feature');
    expect(grouped.folders[0].branches).toHaveLength(2);
  });

  it('parses Git merge conflict markers and applies A/B/Both resolutions', () => {
    const conflicted = [
      'header = 1',
      '<<<<<<< HEAD',
      'lr = 3e-4',
      '=======',
      'lr = 1e-4',
      '>>>>>>> feature/tuning',
      'footer = 2',
    ].join('\n');

    const segments = parseMergeConflicts(conflicted);
    expect(segments).toHaveLength(3);
    expect(segments[1].kind).toBe('conflict');

    const chooseTheirs = buildResolvedConflictText(segments, { 1: 'theirs' });
    expect(chooseTheirs).toBe('header = 1\nlr = 1e-4\nfooter = 2');

    const chooseBoth = buildResolvedConflictText(segments, { 1: 'both' });
    expect(chooseBoth).toBe('header = 1\nlr = 3e-4\nlr = 1e-4\nfooter = 2');
  });
});
