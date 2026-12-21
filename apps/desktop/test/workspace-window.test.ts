import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildStandaloneWorkspaceUrl,
  parseStandaloneWorkspaceFromSearch,
  publishWorkspaceDetachEvent,
  resolveDetachableKey,
  subscribeWorkspaceDetachEvents,
} from '../src/app/workspace-window';
import { useWorkspaceStore } from '../src/stores/use-workspace-store';

describe('detachable workspace window & re-dock state', () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      activeWorkspace: 'lab',
      previousWorkspaceSnapshot: null,
      detachedWorkspaces: {},
      universalSplitOpen: false,
      knowledgeGraphOpen: false,
    });
  });

  afterEach(() => {
    useWorkspaceStore.setState({
      detachedWorkspaces: {},
      previousWorkspaceSnapshot: null,
    });
  });

  it('builds and parses standalone workspace URLs for tabs including relations', () => {
    const mathUrl = buildStandaloneWorkspaceUrl({
      workspace: 'math',
      key: 'math',
      theme: 'dark',
      label: 'Math 工坊',
    });
    const parsedMath = parseStandaloneWorkspaceFromSearch(
      mathUrl.slice(mathUrl.indexOf('?')),
    );
    expect(parsedMath).toEqual({
      workspace: 'math',
      key: 'math',
      knowledgeGraph: false,
      label: 'Math 工坊',
    });

    const relKey = resolveDetachableKey({
      id: 'knowledge',
      knowledgePage: 'relations',
    });
    expect(relKey).toBe('relations');

    const relUrl = buildStandaloneWorkspaceUrl({
      workspace: 'knowledge',
      key: 'relations',
      knowledgeGraph: true,
      label: '关系图谱',
    });
    const parsedRel = parseStandaloneWorkspaceFromSearch(
      relUrl.slice(relUrl.indexOf('?')),
    );
    expect(parsedRel).toEqual({
      workspace: 'knowledge',
      key: 'relations',
      knowledgeGraph: true,
      label: '关系图谱',
    });

    const podcastKey = resolveDetachableKey({
      id: 'feed',
      feedSection: 'podcasts',
    });
    expect(podcastKey).toBe('podcasts');

    const podcastUrl = buildStandaloneWorkspaceUrl({
      workspace: 'feed',
      key: 'podcasts',
      podcastSection: true,
      label: '播客',
    });
    const parsedPodcast = parseStandaloneWorkspaceFromSearch(
      podcastUrl.slice(podcastUrl.indexOf('?')),
    );
    expect(parsedPodcast).toEqual({
      workspace: 'feed',
      key: 'podcasts',
      knowledgeGraph: false,
      podcastSection: true,
      label: '播客',
    });

    expect(parseStandaloneWorkspaceFromSearch('?window=terminal')).toBeNull();
    expect(
      parseStandaloneWorkspaceFromSearch('?window=workspace&ws=invalid'),
    ).toBeNull();
  });

  it('falls back to previous workspace on detach and restores on reattach', () => {
    const store = useWorkspaceStore.getState();
    store.setActiveWorkspace('lab');
    store.setActiveWorkspace('math');
    expect(useWorkspaceStore.getState().activeWorkspace).toBe('math');

    useWorkspaceStore.getState().markWorkspaceDetached({
      key: 'math',
      workspace: 'math',
      knowledgeGraph: false,
      label: 'Math 工坊',
      windowLabel: 'terminal-ws-math-1',
      detachedAt: 1000,
    });

    // Main window falls back to 'lab' so user can split-screen immediately
    expect(useWorkspaceStore.getState().activeWorkspace).toBe('lab');
    expect(useWorkspaceStore.getState().detachedWorkspaces.math).toBeDefined();

    // Closing the standalone window docks back to 'math'
    useWorkspaceStore
      .getState()
      .clearWorkspaceDetached('math', { restoreActive: true });

    expect(
      useWorkspaceStore.getState().detachedWorkspaces.math,
    ).toBeUndefined();
    expect(useWorkspaceStore.getState().activeWorkspace).toBe('math');
  });

  it('delivers reattach events cleanly over storage fallback', () => {
    const received: string[] = [];
    const unsub = subscribeWorkspaceDetachEvents((msg) => {
      received.push(`${msg.type}:${msg.key}`);
    });

    const payload = {
      type: 'reattach' as const,
      key: 'math' as const,
      workspace: 'math' as const,
      knowledgeGraph: false,
      ts: Date.now() + 10,
    };

    // Simulate StorageEvent from child window
    if (typeof window !== 'undefined' && typeof StorageEvent !== 'undefined') {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'seamind:workspace-detach-event:v1',
          newValue: JSON.stringify(payload),
        }),
      );
      expect(received).toContain('reattach:math');
    } else {
      publishWorkspaceDetachEvent(payload);
    }

    unsub();
  });
});
