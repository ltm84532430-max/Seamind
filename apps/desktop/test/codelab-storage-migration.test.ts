import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import {
  measureLocalStorageUsage,
  reclaimRebuildableLocalStorage,
} from '../src/app/storage-hygiene';
import {
  hydrateEpubCoverStore,
  isEpubCoverIdbActive,
  resetEpubCoverStoreForTests,
} from '../src/ebook/epub-cover-store';
import {
  findStoredCoverByBookKey,
  loadEpubBookMetadata,
  saveEpubBookMetadata,
} from '../src/ebook/ebook-storage';
import {
  migrateAndPurgeRedundantEpubTranslations,
  saveChapterTranslation,
} from '../src/ebook/epub-translation-store';
import {
  pruneLocalSelectionTranslationCache,
  setCachedSelectionTranslation,
} from '../src/literature/paper-translation-store';
import {
  CODELAB_DRAFT_STORAGE_PREFIX,
  flushCodeLabStorage,
  hydrateCodeLabStorage,
  isCodeLabDiskVaultActive,
  isCodeLabIdbActive,
  readCodeLabDraftFromEngine,
  removeCodeLabDraftFromEngine,
  resetCodeLabStorageEngineForTests,
  writeCodeLabDraftToEngine,
} from '../src/terminal/codelab-storage-engine';
import {
  CODELAB_LOGIC_GRAPH_STORAGE_KEY,
  getLogicGraph,
  saveLogicGraph,
} from '../src/terminal/logic-graph/persistence/logic-graph-store';
import {
  CODELAB_COLLECTION_STORAGE_KEY,
  CODELAB_FOLDERS_STORAGE_KEY,
  createDefaultCodeLabCollection,
  createStarterCodeLabCells,
  deleteCodeLabFile,
  getLastCodeLabSaveDiagnostic,
  getLastCodeLabSaveMode,
  loadCodeLabCollection,
  loadCodeLabFolders,
  readCodeLabNotebookSnapshot,
  upsertCodeLabFile,
  type CodeLabSavedFile,
} from '../src/terminal/terminal-codelab-model';

/* ---------- Minimal Faithful In-Memory IndexedDB Mock ---------- */

interface MockStoreData {
  keyPath: string;
  records: Map<string, unknown>;
}

class MockIDBEnvironment {
  private databases = new Map<string, Map<string, MockStoreData>>();

  createFactory(): IDBFactory {
    const databases = this.databases;

    const makeRequest = <T>(executor: () => T) => {
      const req: Record<string, unknown> = {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        try {
          req.result = executor();
          if (typeof req.onsuccess === 'function') {
            (req.onsuccess as (e: unknown) => void)({ target: req });
          }
        } catch (err) {
          req.error = err;
          if (typeof req.onerror === 'function') {
            (req.onerror as (e: unknown) => void)({ target: req });
          }
        }
      });
      return req;
    };

    const createDbHandle = (name: string) => {
      const stores = databases.get(name)!;
      const dbHandle = {
        name,
        onversionchange: null as (() => void) | null,
        close: () => undefined,
        objectStoreNames: {
          contains: (storeName: string) => stores.has(storeName),
        },
        createObjectStore: (storeName: string, opts?: { keyPath?: string }) => {
          stores.set(storeName, {
            keyPath: opts?.keyPath ?? 'id',
            records: new Map<string, unknown>(),
          });
          return {};
        },
        transaction: (storeNames: string | string[]) => {
          const names = Array.isArray(storeNames) ? storeNames : [storeNames];
          const tx: Record<string, unknown> = {
            error: null,
            oncomplete: null,
            onabort: null,
            onerror: null,
            abort: () => {
              if (typeof tx.onabort === 'function') {
                (tx.onabort as () => void)();
              }
            },
            objectStore: (storeName: string) => {
              if (!names.includes(storeName) || !stores.has(storeName)) {
                throw new Error(`Missing object store: ${storeName}`);
              }
              const store = stores.get(storeName)!;
              return {
                get: (key: string) =>
                  makeRequest(() => {
                    const val = store.records.get(key);
                    return val === undefined ? undefined : structuredClone(val);
                  }),
                getAll: () =>
                  makeRequest(() =>
                    Array.from(store.records.values()).map((v) =>
                      structuredClone(v),
                    ),
                  ),
                getAllKeys: () =>
                  makeRequest(() => Array.from(store.records.keys())),
                put: (value: Record<string, unknown>) =>
                  makeRequest(() => {
                    const key = String(value[store.keyPath]);
                    store.records.set(key, structuredClone(value));
                    return key;
                  }),
                delete: (key: string) =>
                  makeRequest(() => {
                    store.records.delete(String(key));
                    return undefined;
                  }),
              };
            },
          };
          // Fire tx.oncomplete on a later microtask tick after operations settle
          queueMicrotask(() => {
            queueMicrotask(() => {
              if (typeof tx.oncomplete === 'function') {
                (tx.oncomplete as () => void)();
              }
            });
          });
          return tx;
        },
      };
      return dbHandle;
    };

    return {
      open: (name: string) => {
        const isNew = !databases.has(name);
        if (isNew) {
          databases.set(name, new Map());
        }
        const req: Record<string, unknown> = {
          result: null,
          error: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => {
          const handle = createDbHandle(name);
          req.result = handle;
          if (isNew && typeof req.onupgradeneeded === 'function') {
            (req.onupgradeneeded as (e: unknown) => void)({
              oldVersion: 0,
              target: req,
            });
          }
          if (typeof req.onsuccess === 'function') {
            (req.onsuccess as (e: unknown) => void)({ target: req });
          }
        });
        return req as unknown as IDBOpenDBRequest;
      },
    } as unknown as IDBFactory;
  }
}

function createQuotaLocalStorage(maxChars = Number.POSITIVE_INFINITY) {
  const backing = new Map<string, string>();
  const totalChars = () => {
    let sum = 0;
    for (const [k, v] of backing.entries()) sum += k.length + v.length;
    return sum;
  };
  const storage: Storage = {
    get length() {
      return backing.size;
    },
    clear: () => backing.clear(),
    getItem: (key) => backing.get(key) ?? null,
    key: (index) => Array.from(backing.keys())[index] ?? null,
    removeItem: (key) => {
      backing.delete(key);
    },
    setItem: (key, value) => {
      const nextVal = String(value);
      const prevLen = backing.has(key)
        ? key.length + (backing.get(key)?.length ?? 0)
        : 0;
      const nextTotal = totalChars() - prevLen + key.length + nextVal.length;
      if (nextTotal > maxChars) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      backing.set(key, nextVal);
    },
  };
  return { storage, backing };
}

describe('CodeLab IndexedDB migration & storage hygiene', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    resetCodeLabStorageEngineForTests();
    resetEpubCoverStoreForTests();
  });

  afterEach(() => {
    resetCodeLabStorageEngineForTests();
    resetEpubCoverStoreForTests();
    vi.unstubAllGlobals();
  });

  it('losslessly migrates notebooks, drafts, and logic graphs from localStorage to IndexedDB and frees localStorage', async () => {
    const { storage, backing } = createQuotaLocalStorage();
    const idbEnv = new MockIDBEnvironment();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('indexedDB', idbEnv.createFactory());

    const legacyNotebook: CodeLabSavedFile = {
      id: 'nb-population',
      title: 'Python 笔记.ipynb',
      folder: '数据分析',
      language: 'python',
      cells: createStarterCodeLabCells('python'),
      tags: ['Python', '数据分析'],
      starred: true,
      updatedAt: 1765000000000,
    };
    const draftKey = `${CODELAB_DRAFT_STORAGE_PREFIX}main:tab-1`;
    const legacyDraft = {
      fileId: 'nb-population',
      fileRevision: 1765000000000,
      title: 'Python 笔记.ipynb',
      folder: '数据分析',
      language: 'python',
      starred: true,
      cells: [
        {
          ...createStarterCodeLabCells('python')[0],
          source: 'import pandas as pd\nprint("draft live")',
        },
      ],
      prologueSource: '',
    };
    const legacyLogicGraphs = {
      'file:nb-population': {
        id: 'lg-1',
        ownerKind: 'file',
        ownerId: 'nb-population',
        scope: 'file',
        title: 'Population Analysis Flow',
        nodes: [],
        edges: [],
        updatedAt: 1765000001000,
      },
    };

    localStorage.setItem(
      CODELAB_COLLECTION_STORAGE_KEY,
      JSON.stringify([legacyNotebook]),
    );
    localStorage.setItem(draftKey, JSON.stringify(legacyDraft));
    localStorage.setItem(
      CODELAB_LOGIC_GRAPH_STORAGE_KEY,
      JSON.stringify(legacyLogicGraphs),
    );

    const result = await hydrateCodeLabStorage();
    expect(result.backend).toBe('indexeddb');
    expect(result.migratedFiles).toBe(1);
    expect(result.migratedDrafts).toBe(1);
    expect(result.migratedLogicGraphs).toBe(1);
    expect(result.reclaimedLocalStorageBytes).toBeGreaterThan(0);
    expect(isCodeLabIdbActive()).toBe(true);

    // Legacy heavy keys are removed from localStorage AFTER durable IDB commit
    expect(backing.has(CODELAB_COLLECTION_STORAGE_KEY)).toBe(false);
    expect(backing.has(draftKey)).toBe(false);
    expect(backing.has(CODELAB_LOGIC_GRAPH_STORAGE_KEY)).toBe(false);

    // Data is immediately readable synchronously from IndexedDB mirrors
    const loadedFiles = loadCodeLabCollection();
    expect(loadedFiles.some((f) => f.id === 'nb-population')).toBe(true);
    const loadedDraft =
      readCodeLabDraftFromEngine<typeof legacyDraft>(draftKey);
    expect(loadedDraft?.cells[0].source).toContain('draft live');
    expect(getLogicGraph('file', 'nb-population')?.title).toBe(
      'Population Analysis Flow',
    );

    // Agent snapshot reader sees IndexedDB drafts cleanly
    const snapshot = readCodeLabNotebookSnapshot({ fileId: 'nb-population' });
    expect(snapshot?.source).toBe('draft');
    expect(snapshot?.cells[0].source).toContain('draft live');
  });

  it('persists multi-megabyte notebooks past the 5 MB localStorage cap and survives reload', async () => {
    // Tiny 2 KB localStorage quota would immediately reject any real notebook
    const { storage, backing } = createQuotaLocalStorage(2_048);
    const idbEnv = new MockIDBEnvironment();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('indexedDB', idbEnv.createFactory());

    await hydrateCodeLabStorage();
    expect(isCodeLabIdbActive()).toBe(true);

    // Build a ~6 MB notebook payload (way larger than 5 MB localStorage!)
    const bigCells = Array.from({ length: 12 }, (_, idx) => ({
      ...createStarterCodeLabCells('python')[0],
      id: `big-cell-${idx}`,
      source: `# Section ${idx}\n` + 'x = 1234567890\n'.repeat(35_000),
      outputs: [
        {
          kind: 'image/png' as const,
          dataUrl: `data:image/png;base64,${'A'.repeat(120_000)}`,
        },
      ],
    }));

    upsertCodeLabFile({
      id: 'giant-notebook',
      title: '超大研究实验本.ipynb',
      folder: '数据分析',
      language: 'python',
      cells: bigCells,
      tags: ['Python'],
      starred: false,
      updatedAt: 1765000100000,
    });
    expect(getLastCodeLabSaveMode()).toBe('indexeddb');

    const flushed = await flushCodeLabStorage();
    expect(flushed.ok).toBe(true);
    // Zero bytes spilled into localStorage
    expect(backing.has(CODELAB_COLLECTION_STORAGE_KEY)).toBe(false);

    // Simulate full app reload against the same IndexedDB database
    resetCodeLabStorageEngineForTests();
    await hydrateCodeLabStorage();

    const restored = loadCodeLabCollection().find(
      (f) => f.id === 'giant-notebook',
    );
    expect(restored).toBeDefined();
    expect(restored?.cells.length).toBe(12);
    // Charts under 260 KB survive IndexedDB persistence!
    expect(restored?.cells[0].outputs[0].kind).toBe('image/png');

    // Verify atomic deletion also persists across reload
    deleteCodeLabFile('giant-notebook');
    await flushCodeLabStorage();
    resetCodeLabStorageEngineForTests();
    await hydrateCodeLabStorage();
    expect(loadCodeLabCollection().some((f) => f.id === 'giant-notebook')).toBe(
      false,
    );

    // Verify drafts & logic graph writes go cleanly to IDB
    const draftKey = `${CODELAB_DRAFT_STORAGE_PREFIX}main:tab-9`;
    writeCodeLabDraftToEngine(draftKey, {
      fileId: null,
      cells: createStarterCodeLabCells('python'),
    });
    expect(backing.has(draftKey)).toBe(false);
    removeCodeLabDraftFromEngine(draftKey);
    expect(readCodeLabDraftFromEngine(draftKey)).toBeNull();

    saveLogicGraph({
      id: 'g-2',
      ownerKind: 'file',
      ownerId: 'nb-2',
      scope: 'file',
      title: 'IDB Graph',
      nodes: [],
      edges: [],
      updatedAt: Date.now(),
    } as never);
    await flushCodeLabStorage();
    expect(backing.has(CODELAB_LOGIC_GRAPH_STORAGE_KEY)).toBe(false);
  });

  it('recovers from localStorage quota exhaustion via cache reclamation and code-only fallback when IndexedDB is unavailable', () => {
    // No indexedDB global -> pure localStorage fallback mode
    const { storage, backing } = createQuotaLocalStorage(18_000);
    vi.stubGlobal('localStorage', storage);

    // Fill localStorage with rebuildable paper selection cache entries (~10 KB)
    for (let i = 0; i < 20; i += 1) {
      backing.set(
        `seamind:paper-sel-trans:v1:sha:${i}`,
        JSON.stringify({
          mode: 'passage',
          original: 'x'.repeat(200),
          translation: '译'.repeat(200),
        }),
      );
    }

    const cellsWithHeavyOutput = [
      {
        ...createStarterCodeLabCells('python')[0],
        id: 'cell-code-save',
        source: 'import pandas as pd\ndf = pd.DataFrame({"a": [1, 2, 3]})',
        outputs: [
          {
            kind: 'stream' as const,
            name: 'stdout' as const,
            text: 'log-line\n'.repeat(800),
          },
          {
            kind: 'image/png' as const,
            dataUrl: `data:image/png;base64,${'B'.repeat(12_000)}`,
          },
        ],
      },
    ];

    upsertCodeLabFile({
      id: 'rescue-notebook',
      title: 'quota-rescue.ipynb',
      folder: '数据分析',
      language: 'python',
      cells: cellsWithHeavyOutput,
      tags: ['Python'],
      starred: false,
      updatedAt: 1765000200000,
    });

    // Source code is preserved even under extreme localStorage quota pressure!
    const saved = loadCodeLabCollection().find(
      (f) => f.id === 'rescue-notebook',
    );
    expect(saved?.cells[0].source).toContain('pd.DataFrame');
    expect(['localStorage', 'code-only']).toContain(getLastCodeLabSaveMode());

    // Usage diagnostics work accurately
    const usage = measureLocalStorageUsage();
    expect(usage.estimatedBytes).toBeGreaterThan(0);

    // When storage completely refuses writes, diagnostic explains the reason
    vi.stubGlobal('localStorage', {
      length: 1,
      key: () => 'seamind:big',
      getItem: (k: string) => (k === 'seamind:big' ? 'a'.repeat(5000) : null),
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    });
    expect(() =>
      upsertCodeLabFile({
        id: 'fail-nb',
        title: 'fail.ipynb',
        folder: '测试',
        language: 'python',
        cells: createStarterCodeLabCells('python'),
        tags: ['Python'],
        starred: false,
      }),
    ).toThrow('CODELAB_SAVE_FAILED');
    expect(getLastCodeLabSaveDiagnostic()).toContain('localStorage');
  });

  it('migrates EPUB coverDataUrl thumbnails out of localStorage into IndexedDB with synchronous reads intact', async () => {
    const { storage, backing } = createQuotaLocalStorage();
    const idbEnv = new MockIDBEnvironment();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('indexedDB', idbEnv.createFactory());

    const progressKey = 'library:Books/Quant.epub:102400:1700000000';
    const fakeCover = `data:image/jpeg;base64,${'C'.repeat(20_000)}`;
    saveEpubBookMetadata(progressKey, {
      title: 'Quantitative Trading',
      author: 'Ernest Chan',
      progress: 0.42,
      coverDataUrl: fakeCover,
    });

    // Before migration, cover lived inside localStorage metadata
    const metaKey = Array.from(backing.keys()).find((k) =>
      k.startsWith('seamind:epub-metadata:v1:'),
    )!;
    expect(backing.get(metaKey)).toContain('coverDataUrl');

    const migrated = await hydrateEpubCoverStore();
    expect(migrated.backend).toBe('indexeddb');
    expect(migrated.migratedCovers).toBe(1);
    expect(migrated.reclaimedBytes).toBeGreaterThan(30_000);
    expect(isEpubCoverIdbActive()).toBe(true);

    // localStorage entry is now lightweight (no base64 cover), yet metadata & cover read synchronously!
    expect(backing.get(metaKey)).not.toContain('coverDataUrl');
    const loaded = loadEpubBookMetadata(progressKey);
    expect(loaded?.title).toBe('Quantitative Trading');
    expect(loaded?.progress).toBe(0.42);
    expect(loaded?.coverDataUrl).toBe(fakeCover);
    expect(findStoredCoverByBookKey('Books/Quant.epub')).toBe(fakeCover);

    // Saving a new cover while IDB is active keeps localStorage lightweight
    const nextCover = `data:image/jpeg;base64,${'D'.repeat(15_000)}`;
    saveEpubBookMetadata(progressKey, { coverDataUrl: nextCover });
    expect(backing.get(metaKey)).not.toContain('coverDataUrl');
    expect(loadEpubBookMetadata(progressKey)?.coverDataUrl).toBe(nextCover);
  });

  it('stops double-writing EPUB chapter translations to localStorage and caps paper selection cache', async () => {
    const { storage, backing } = createQuotaLocalStorage();
    vi.stubGlobal('localStorage', storage);

    const nativeChapters = new Map<string, Record<string, unknown>>();
    invokeMock.mockImplementation(
      async (cmd: string, args?: Record<string, unknown>) => {
        const k = `${args?.bookKey}:${args?.sectionIndex}`;
        if (cmd === 'save_epub_chapter_translation') {
          const rec = {
            schemaVersion: 1,
            bookKey: args?.bookKey,
            sectionIndex: args?.sectionIndex,
            translatedAt: Date.now(),
            model: args?.model,
            paragraphs: args?.paragraphs,
          };
          nativeChapters.set(k, rec);
          return rec;
        }
        if (cmd === 'get_epub_chapter_translation') {
          return nativeChapters.get(k) ?? null;
        }
        return null;
      },
    );

    // Pre-existing stale localStorage copy gets cleaned on native save
    const legacyKey = 'seamind:epub-trans:v1:book-a:0';
    backing.set(
      legacyKey,
      JSON.stringify({
        schemaVersion: 1,
        bookKey: 'book-a',
        sectionIndex: 0,
        translatedAt: 100,
        model: 'old',
        paragraphs: [{ id: 0, translation: '旧译文' }],
      }),
    );

    await saveChapterTranslation({
      bookKey: 'book-a',
      sectionIndex: 0,
      model: 'new-model',
      paragraphs: [{ id: 0, translation: '新译文' }],
    });
    expect(backing.has(legacyKey)).toBe(false);

    // Background migration moves local-only chapters up to native store then deletes local copy
    const localOnlyKey = 'seamind:epub-trans:v1:book-b:2';
    backing.set(
      localOnlyKey,
      JSON.stringify({
        schemaVersion: 1,
        bookKey: 'book-b',
        sectionIndex: 2,
        translatedAt: 500,
        model: 'gpt-4o',
        paragraphs: [{ id: 0, translation: '仅本地译文' }],
      }),
    );
    const sweep = await migrateAndPurgeRedundantEpubTranslations();
    expect(sweep.migrated).toBe(1);
    expect(backing.has(localOnlyKey)).toBe(false);
    expect(nativeChapters.has('book-b:2')).toBe(true);

    // Paper selection translation cache stays bounded in localStorage
    for (let i = 0; i < 105; i += 1) {
      setCachedSelectionTranslation('sha1', 'word', `term-${i}`, {
        mode: 'word',
        original: `term-${i}`,
        translation: `术语-${i}`,
      });
    }
    const selKeys = Array.from(backing.keys()).filter((k) =>
      k.startsWith('seamind:paper-sel-trans:v1:'),
    );
    expect(selKeys.length).toBeLessThanOrEqual(80);

    const pruned = pruneLocalSelectionTranslationCache(10);
    expect(pruned.removedKeys).toBeGreaterThan(0);

    const reclaimed = reclaimRebuildableLocalStorage({ keepSelectionCache: 5 });
    expect(reclaimed.removedKeys).toBeGreaterThan(0);
  });

  it('recovers user notebooks from Rust disk vault after IndexedDB eviction and unifies seamind.codelab.folders.v1', async () => {
    const { storage } = createQuotaLocalStorage();
    const idbEnv = new MockIDBEnvironment();
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('indexedDB', idbEnv.createFactory());

    // Simulate the exact eviction scenario:
    // 1. LocalStorage still has seamind.codelab.folders.v1 with user folders.
    localStorage.setItem(
      CODELAB_FOLDERS_STORAGE_KEY,
      JSON.stringify(['书籍伴读验证', 'Python', '数据分析', '未归类代码']),
    );

    // 2. IndexedDB was wiped and re-seeded with only the 3 starter defaults.
    let vaultSnapshot: Record<string, unknown> | null = null;
    const savedCalls: Array<{
      allowShrink: boolean | null;
      fileIds: string[];
    }> = [];
    invokeMock.mockImplementation(
      async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === 'codelab_vault_load') {
          return vaultSnapshot;
        }
        if (cmd === 'codelab_vault_save') {
          const snap = args?.snapshot as Record<string, unknown>;
          const files = (snap?.files as Array<{ id: string }>) ?? [];
          savedCalls.push({
            allowShrink: (args?.allowShrink as boolean | null) ?? null,
            fileIds: files.map((f) => f.id),
          });
          vaultSnapshot = structuredClone(snap);
          return {
            ok: true,
            blockedWipe: false,
            fileCount: files.length,
            backupCreated: true,
            vaultPath: 'C:/mock/codelab-vault/collection.json',
            message: null,
          };
        }
        return undefined;
      },
    );

    // Seed IndexedDB with starter defaults only (simulating post-eviction boot)
    const evictedStarterOnly = createDefaultCodeLabCollection();
    const firstBoot = await hydrateCodeLabStorage();
    expect(firstBoot.diskVaultActive).toBe(true);
    expect(isCodeLabDiskVaultActive()).toBe(true);
    // Write starter defaults into IDB
    for (const def of evictedStarterOnly) {
      upsertCodeLabFile(def);
    }
    await flushCodeLabStorage();

    // Now place real user notebooks in the authoritative Rust disk vault and simulate reload
    const recoveredNb: CodeLabSavedFile = {
      id: 'codelab-my4dlh3n-2buj',
      title: '变量和数据类型.ipynb',
      folder: 'Python',
      language: 'python',
      cells: createStarterCodeLabCells('python'),
      tags: ['python', 'Python'],
      starred: false,
      updatedAt: 1798385021489,
    };
    vaultSnapshot = {
      schemaVersion: 1,
      updatedAt: 1798385022000,
      files: [recoveredNb, ...evictedStarterOnly],
      folders: [
        '书籍伴读验证',
        'Python',
        'Math-for-Programmers-zh-master',
        '未归类代码',
      ],
      logicGraphs: {},
      drafts: [],
    };

    resetCodeLabStorageEngineForTests();
    const restored = await hydrateCodeLabStorage();
    expect(restored.backend).toBe('indexeddb');
    expect(restored.diskVaultActive).toBe(true);
    expect(restored.recoveredFromVault).toBeGreaterThanOrEqual(1);

    // Real user notebook is immediately restored & folders unified from BOTH vault and seamind.codelab.folders.v1
    const files = loadCodeLabCollection();
    expect(files.some((f) => f.id === 'codelab-my4dlh3n-2buj')).toBe(true);
    const folders = loadCodeLabFolders(files);
    expect(folders).toContain('Python');
    expect(folders).toContain('数据分析');
    expect(folders).toContain('Math-for-Programmers-zh-master');

    // Intentional deletion passes allowShrink: true so Rust vault allows shrinking after taking a backup
    savedCalls.length = 0;
    deleteCodeLabFile('codelab-my4dlh3n-2buj');
    await flushCodeLabStorage();
    expect(savedCalls.some((c) => c.allowShrink === true)).toBe(true);
  });

  it('operates seamlessly on Rust disk vault even when IndexedDB is completely unavailable', async () => {
    const { storage } = createQuotaLocalStorage();
    vi.stubGlobal('localStorage', storage);
    // Deliberately leave indexedDB undefined

    let vaultSnapshot: Record<string, unknown> | null = {
      schemaVersion: 1,
      updatedAt: 1798385022000,
      files: [
        {
          id: 'codelab-disk-only',
          title: '磁盘优先实验本.ipynb',
          folder: 'Python',
          language: 'python',
          cells: createStarterCodeLabCells('python'),
          tags: ['python'],
          starred: true,
          updatedAt: 1798385022000,
        },
      ],
      folders: ['Python', '未归类代码'],
      logicGraphs: {},
      drafts: [],
    };
    invokeMock.mockImplementation(
      async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === 'codelab_vault_load') return vaultSnapshot;
        if (cmd === 'codelab_vault_save') {
          vaultSnapshot = structuredClone(
            args?.snapshot as Record<string, unknown>,
          );
          return {
            ok: true,
            blockedWipe: false,
            fileCount: ((args?.snapshot as { files?: unknown[] })?.files ?? [])
              .length,
            backupCreated: true,
            vaultPath: 'C:/mock/codelab-vault/collection.json',
            message: null,
          };
        }
        return undefined;
      },
    );

    const res = await hydrateCodeLabStorage();
    expect(res.backend).toBe('disk-vault');
    expect(res.diskVaultActive).toBe(true);
    expect(isCodeLabIdbActive()).toBe(true);
    expect(
      loadCodeLabCollection().some((f) => f.id === 'codelab-disk-only'),
    ).toBe(true);

    upsertCodeLabFile({
      id: 'codelab-disk-added',
      title: '新增实验本.ipynb',
      folder: 'Python',
      language: 'python',
      cells: createStarterCodeLabCells('python'),
      tags: ['python'],
      starred: false,
      updatedAt: 1798390000000,
    });
    await flushCodeLabStorage();
    const persistedIds = (
      (vaultSnapshot as { files: Array<{ id: string }> }).files ?? []
    ).map((f) => f.id);
    expect(persistedIds).toContain('codelab-disk-added');
  });
});
