import { describe, expect, it, vi } from 'vitest';
import {
  WORKSPACE_LOADING_DESCRIPTORS,
  computeAsymptoticProgress,
  getWorkspaceProgressSnapshot,
  mapActiveWorkspaceToChunkId,
  registerWorkspaceSuspenseFallback,
  resolveWorkspaceStageText,
  subscribeWorkspaceProgress,
  type WorkspaceChunkId,
} from '../src/app/workspace-preloader';

describe('workspace transition preloader & progress model', () => {
  it('computes a monotonic asymptotic progress curve capped below 100 until settled', () => {
    const p0 = computeAsymptoticProgress(0, false);
    const p120 = computeAsymptoticProgress(120, false);
    const p300 = computeAsymptoticProgress(300, false);
    const p900 = computeAsymptoticProgress(900, false);
    const p2500 = computeAsymptoticProgress(2500, false);
    const p10000 = computeAsymptoticProgress(10000, false);
    const pDone = computeAsymptoticProgress(150, true);

    expect(p0).toBeGreaterThanOrEqual(10);
    expect(p120).toBeGreaterThan(p0);
    expect(p300).toBeGreaterThan(p120);
    expect(p900).toBeGreaterThan(p300);
    expect(p2500).toBeGreaterThanOrEqual(p900);
    expect(p10000).toBeLessThan(96);
    expect(pDone).toBe(100);
  });

  it('advances workspace loading stage captions across time thresholds', () => {
    const desc = WORKSPACE_LOADING_DESCRIPTORS.reader;
    expect(resolveWorkspaceStageText(desc, 0)).toBe(desc.stages[0]);
    expect(resolveWorkspaceStageText(desc, 500)).toBe(desc.stages[1]);
    expect(resolveWorkspaceStageText(desc, 1500)).toBe(desc.stages[2]);
  });

  it('tracks concurrent suspense boundaries cleanly and notifies subscribers', () => {
    const listener = vi.fn();
    const unsub = subscribeWorkspaceProgress(listener);
    const beforeBurst = getWorkspaceProgressSnapshot().burstId;

    const releaseFirst = registerWorkspaceSuspenseFallback('tok-a', '电子书');
    expect(getWorkspaceProgressSnapshot().activeSuspenses).toBe(1);
    expect(getWorkspaceProgressSnapshot().activeLabel).toBe('电子书');
    expect(getWorkspaceProgressSnapshot().burstId).toBe(beforeBurst + 1);

    const releaseSecond = registerWorkspaceSuspenseFallback(
      'tok-b',
      'Jupyter 实验本',
    );
    expect(getWorkspaceProgressSnapshot().activeSuspenses).toBe(2);
    expect(getWorkspaceProgressSnapshot().activeLabel).toBe('Jupyter 实验本');
    expect(getWorkspaceProgressSnapshot().burstId).toBe(beforeBurst + 1);

    releaseSecond();
    expect(getWorkspaceProgressSnapshot().activeSuspenses).toBe(1);
    expect(getWorkspaceProgressSnapshot().activeLabel).toBe('电子书');

    releaseFirst();
    expect(getWorkspaceProgressSnapshot().activeSuspenses).toBe(0);
    expect(getWorkspaceProgressSnapshot().activeLabel).toBe('');
    expect(listener).toHaveBeenCalledTimes(4);

    unsub();
  });

  it('maps every lazy workspace to a valid loading descriptor with skeleton layout', () => {
    const expectedLazyWorkspaces: WorkspaceChunkId[] = [
      'reader',
      'epub',
      'pdf',
      'exams',
      'knowledge',
      'player',
      'tasks',
      'literature',
      'feed',
      'browser',
      'development',
      'whiteboard',
      'math',
      'editor',
      'lab',
      'agent',
      'terminal',
    ];
    for (const id of expectedLazyWorkspaces) {
      const desc = WORKSPACE_LOADING_DESCRIPTORS[id];
      expect(desc).toBeDefined();
      expect(desc.title.length).toBeGreaterThan(0);
      expect(desc.stages).toHaveLength(3);
      expect(['shelf', 'split-ide', 'canvas']).toContain(desc.skeleton);
    }

    expect(mapActiveWorkspaceToChunkId('reader')).toBe('reader');
    expect(mapActiveWorkspaceToChunkId('lab')).toBe('lab');
    expect(mapActiveWorkspaceToChunkId('knowledge')).toBe('knowledge');
    expect(mapActiveWorkspaceToChunkId('exams')).toBe('exams');
    expect(mapActiveWorkspaceToChunkId('mindmap')).toBeNull();
  });

  it('keeps React.lazy and memo(lazy) out of WorkspaceStagesSection & BookReaderSection to prevent React 19 RetryLane starvation', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const stagesSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/app/WorkspaceStagesSection.tsx'),
      'utf8',
    );
    const bookSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/ebook/BookReaderSection.tsx'),
      'utf8',
    );
    const loadingSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/app/WorkspaceLoadingStage.tsx'),
      'utf8',
    );
    expect(stagesSrc).toContain('WorkspaceModuleHost');
    expect(stagesSrc).not.toMatch(/memo\(\s*lazy\(/);
    expect(bookSrc).toContain('WorkspaceModuleHost');
    expect(loadingSrc).toContain('requestAnimationFrame');
    expect(loadingSrc).not.toContain('setInterval');
  });
});
