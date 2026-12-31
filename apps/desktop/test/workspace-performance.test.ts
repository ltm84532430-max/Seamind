import { describe, expect, it } from 'vitest';
import {
  EVICTABLE_WORKSPACES,
  isEvictableWorkspace,
  shouldMountWorkspaceStage,
} from '../src/app/workspace-stage-policy';
import {
  buildSeamindEpubEntryUrl,
  buildSeamindLibraryMediaUrl,
} from '../src/library/media-protocol';
import { useLibraryStore } from '../src/stores/use-library-store';

describe('workspace performance architecture (P0-P3)', () => {
  it('safely evicts heavy stateless-view workspaces when aged out while preserving live sessions', () => {
    for (const ws of [
      'math',
      'whiteboard',
      'literature',
      'exams',
      'feed',
      'tasks',
      'development',
    ] as const) {
      expect(isEvictableWorkspace(ws)).toBe(true);
      expect(
        shouldMountWorkspaceStage({
          workspace: ws,
          opened: true,
          visible: false,
          phase: 'evicted',
        }),
      ).toBe(false);
      // Visible workspace is never unmounted even if phase briefly reports evicted
      expect(
        shouldMountWorkspaceStage({
          workspace: ws,
          opened: true,
          visible: true,
          phase: 'evicted',
        }),
      ).toBe(true);
    }

    // Live stateful workspaces must never be evicted while opened
    for (const ws of [
      'terminal',
      'agent',
      'lab',
      'editor',
      'browser',
      'player',
      'knowledge',
      'mindmap',
      'reader',
    ] as const) {
      expect(EVICTABLE_WORKSPACES.has(ws)).toBe(false);
      expect(
        shouldMountWorkspaceStage({
          workspace: ws,
          opened: true,
          visible: false,
          phase: 'evicted',
        }),
      ).toBe(true);
    }

    // Unopened workspaces remain unmounted
    expect(
      shouldMountWorkspaceStage({
        workspace: 'math',
        opened: false,
        visible: false,
        phase: 'active',
      }),
    ).toBe(false);
  });

  it('stores saveMessage inside Zustand store for leaf-only updates', () => {
    const prev = useLibraryStore.getState().saveMessage;
    useLibraryStore.getState().setSaveMessage('已自动保存');
    expect(useLibraryStore.getState().saveMessage).toBe('已自动保存');
    useLibraryStore.getState().setSaveMessage(prev);
  });

  it('builds properly encoded seamind-media zero-copy streaming URLs', () => {
    const mediaUrl = buildSeamindLibraryMediaUrl('数学/线性代数.md', 'abc123');
    expect(mediaUrl).toContain('/library-media?');
    expect(mediaUrl).toContain('id=abc123');
    expect(decodeURIComponent(mediaUrl)).toContain('数学/线性代数.md');

    const epubUrl = buildSeamindEpubEntryUrl(
      'books/python.epub',
      'OEBPS/Images/cover.jpg',
    );
    expect(epubUrl).toContain('/epub-entry?');
    expect(epubUrl).toContain('book=books%2Fpython.epub');
    expect(epubUrl).toContain('entry=OEBPS%2FImages%2Fcover.jpg');
  });
});
