import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  navigationBus,
  registerNavigationHandlers,
} from '../src/stores/navigation-bus';
import {
  NAV_RAIL_EXPANDED_KEY,
  selectEffectiveSecondaryWorkspace,
  useWorkspaceStore,
} from '../src/stores/use-workspace-store';

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));

function listFilesRecursive(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

describe('frontend architecture budgets & boundaries', () => {
  it('keeps App.tsx a lean declarative shell (<= 600 lines)', () => {
    const content = readFileSync(path.join(srcDir, 'App.tsx'), 'utf8');
    const lineCount = content.split(/\r?\n/).length;
    expect(lineCount).toBeLessThanOrEqual(600);
  });

  it('keeps styles.css a thin import orchestrator (<= 100 lines)', () => {
    const content = readFileSync(path.join(srcDir, 'styles.css'), 'utf8');
    const lineCount = content.split(/\r?\n/).length;
    expect(lineCount).toBeLessThanOrEqual(100);
  });

  it('keeps src/ui/** free of business workspace or Tauri API imports', () => {
    const uiFiles = listFilesRecursive(path.join(srcDir, 'ui')).filter((f) =>
      /\.(ts|tsx)$/.test(f),
    );
    const forbidden =
      /from\s+['"][^'"]*(-api|@tauri-apps\/|\.\.\/(ebook|mindmap|knowledge|terminal|player|browser|whiteboard|tasks|feed|literature|exams|agent)\/)/;
    for (const file of uiFiles) {
      const source = readFileSync(file, 'utf8');
      expect(source, `Forbidden import in ${file}`).not.toMatch(forbidden);
    }
  });
});

describe('useWorkspaceStore', () => {
  const originalLocalStorage = globalThis.localStorage;
  const backing = new Map<string, string>();

  beforeAll(() => {
    if (typeof globalThis.localStorage === 'undefined') {
      const storage: Storage = {
        get length() {
          return backing.size;
        },
        clear() {
          backing.clear();
        },
        getItem(key: string) {
          return backing.has(key) ? (backing.get(key) ?? null) : null;
        },
        key(index: number) {
          return Array.from(backing.keys())[index] ?? null;
        },
        removeItem(key: string) {
          backing.delete(key);
        },
        setItem(key: string, value: string) {
          backing.set(key, String(value));
        },
      };
      (globalThis as unknown as { localStorage: Storage }).localStorage =
        storage;
    }
  });

  afterAll(() => {
    if (originalLocalStorage === undefined) {
      delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as unknown as { localStorage: Storage }).localStorage =
        originalLocalStorage;
    }
  });

  beforeEach(() => {
    localStorage.clear();
    useWorkspaceStore.setState({
      activeWorkspace: 'reader',
      opened: { reader: true },
      universalSplitOpen: false,
      secondaryWorkspace: 'knowledge',
      universalSplitRatio: 50,
      focusedSplitSlot: 'primary',
      navRailExpanded: false,
      dueExamCount: 0,
      examBookFilter: '',
    });
  });

  it('switches workspace, marks keep-alive opened, and updates secondary pane when focused', () => {
    const store = useWorkspaceStore.getState();
    store.selectWorkspace('knowledge');
    expect(useWorkspaceStore.getState().activeWorkspace).toBe('knowledge');
    expect(useWorkspaceStore.getState().opened.knowledge).toBe(true);

    store.openSplitPair('reader', 'whiteboard');
    expect(useWorkspaceStore.getState().universalSplitOpen).toBe(true);
    expect(useWorkspaceStore.getState().activeWorkspace).toBe('reader');
    expect(useWorkspaceStore.getState().secondaryWorkspace).toBe('whiteboard');
    expect(useWorkspaceStore.getState().opened.whiteboard).toBe(true);

    useWorkspaceStore.getState().setFocusedSplitSlot('secondary');
    useWorkspaceStore.getState().selectWorkspace('browser');
    expect(useWorkspaceStore.getState().secondaryWorkspace).toBe('browser');
    expect(useWorkspaceStore.getState().activeWorkspace).toBe('reader');
  });

  it('swaps split panes and never lets secondary equal primary', () => {
    useWorkspaceStore.getState().openSplitPair('mindmap', 'tasks');
    useWorkspaceStore.getState().swapUniversalSplitPanes();
    const state = useWorkspaceStore.getState();
    expect(state.activeWorkspace).toBe('tasks');
    expect(state.secondaryWorkspace).toBe('mindmap');

    expect(
      selectEffectiveSecondaryWorkspace({
        universalSplitOpen: true,
        activeWorkspace: 'tasks',
        secondaryWorkspace: 'tasks',
      }),
    ).not.toBe('tasks');
    expect(
      selectEffectiveSecondaryWorkspace({
        universalSplitOpen: false,
        activeWorkspace: 'tasks',
        secondaryWorkspace: 'mindmap',
      }),
    ).toBeNull();
  });

  it('toggles left nav rail expansion and persists preference', () => {
    expect(useWorkspaceStore.getState().navRailExpanded).toBe(false);
    useWorkspaceStore.getState().toggleNavRail();
    expect(useWorkspaceStore.getState().navRailExpanded).toBe(true);
    expect(localStorage.getItem(NAV_RAIL_EXPANDED_KEY)).toBe('1');

    useWorkspaceStore.getState().toggleNavRail();
    expect(useWorkspaceStore.getState().navRailExpanded).toBe(false);
    expect(localStorage.getItem(NAV_RAIL_EXPANDED_KEY)).toBe('0');
  });
});

describe('navigationBus', () => {
  it('routes cross-workspace calls to registered handlers and unregisters cleanly', () => {
    const openBacklink = vi.fn();
    const openYouTube = vi.fn();
    const unregister = registerNavigationHandlers({
      openWhiteboardBacklink: openBacklink,
      openYouTubeVideoInPlayer: openYouTube,
    });

    navigationBus.openWhiteboardBacklink('board-1', 'node-9');
    navigationBus.openYouTubeVideoInPlayer('abc123', 42, 'Demo');
    expect(openBacklink).toHaveBeenCalledWith('board-1', 'node-9');
    expect(openYouTube).toHaveBeenCalledWith('abc123', 42, 'Demo');

    unregister();
    openBacklink.mockClear();
    navigationBus.openWhiteboardBacklink('board-2');
    expect(openBacklink).not.toHaveBeenCalled();
  });
});
