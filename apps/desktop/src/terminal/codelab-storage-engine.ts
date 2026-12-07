import type { CodeLogicGraphDocument } from './logic-graph/domain/types';
import type { CodeLabSavedFile } from './terminal-codelab-model';

/* ==========================================================================
   CodeLab Persistent Storage Engine (IndexedDB Primary + Multi-Window Sync)
   --------------------------------------------------------------------------
   Replaces the 5 MB WebView2/Chromium localStorage ceiling with IndexedDB
   (gigabyte-scale disk-backed quota), while keeping synchronous in-memory
   reads for React/CodeLab callers and zero-loss migration from legacy
   localStorage keys.

   In environments without IndexedDB (e.g. Node unit tests), `idbActive` stays
   false and callers fall back cleanly to localStorage without stale cache.
   ========================================================================== */

export const CODELAB_IDB_NAME = 'seamind-codelab-storage';
export const CODELAB_IDB_VERSION = 1;
export const CODELAB_DRAFT_STORAGE_PREFIX = 'seamind:codelab-draft:v1:';

const LEGACY_COLLECTION_KEY = 'seamind:codelab-collection-files:v1';
const LEGACY_FOLDERS_KEY = 'seamind:codelab-folders:v1';
const LEGACY_LOGIC_GRAPHS_KEY = 'seamind:codelab-logic-graphs:v1';

const COLLECTION_EVENT = 'seamind:codelab-collection-changed';
const LOGIC_GRAPH_EVENT = 'seamind:codelab-logic-graph-changed';
const BROADCAST_CHANNEL_NAME = 'seamind:codelab-storage:v1';

const STORE_FILES = 'files';
const STORE_DRAFTS = 'drafts';
const STORE_META = 'meta';

const META_KEY_FOLDERS = 'folders';
const META_KEY_LOGIC_GRAPHS = 'logic-graphs';
const META_KEY_MIGRATION = 'migration';

const MAX_RETAINED_DRAFTS = 48;
const MAX_DRAFT_AGE_MS = 30 * 24 * 60 * 60 * 1000;

interface StoredDraftEntry {
  key: string;
  updatedAt: number;
  draft: unknown;
}

interface StoredMetaEntry {
  key: string;
  value: unknown;
  updatedAt: number;
}

type BroadcastPayload =
  | {
      senderId: string;
      kind: 'files';
      files: CodeLabSavedFile[];
    }
  | {
      senderId: string;
      kind: 'folders';
      folders: string[];
    }
  | {
      senderId: string;
      kind: 'logic-graphs';
      logicGraphs: Record<string, CodeLogicGraphDocument>;
    }
  | {
      senderId: string;
      kind: 'draft-put';
      key: string;
      draft: unknown;
      updatedAt: number;
    }
  | {
      senderId: string;
      kind: 'draft-delete';
      key: string;
    };

export interface CodeLabHydrationResult {
  backend: 'indexeddb' | 'localStorage';
  migratedFiles: number;
  migratedDrafts: number;
  migratedLogicGraphs: number;
  reclaimedLocalStorageBytes: number;
}

const INSTANCE_ID = `cl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

let dbPromise: Promise<IDBDatabase> | null = null;
let hydrationPromise: Promise<CodeLabHydrationResult> | null = null;
let idbActive = false;
let writeQueue: Promise<void> = Promise.resolve();
let lastWriteError: string | null = null;
let channel: BroadcastChannel | null = null;

// Authoritative in-memory mirrors (ONLY read/written when `idbActive === true`)
let cachedFiles: CodeLabSavedFile[] | null = null;
let cachedFolders: string[] | null = null;
let cachedLogicGraphs: Record<string, CodeLogicGraphDocument> | null = null;
const cachedDrafts = new Map<string, StoredDraftEntry>();

export function isCodeLabDraftStorageKey(key: string): boolean {
  return (
    key.startsWith(CODELAB_DRAFT_STORAGE_PREFIX) &&
    !key.endsWith(':vars') &&
    !key.endsWith(':console') &&
    !key.endsWith(':scroll')
  );
}

export function isCodeLabIdbActive(): boolean {
  return idbActive;
}

export function getCodeLabStorageBackend(): 'indexeddb' | 'localStorage' {
  return idbActive ? 'indexeddb' : 'localStorage';
}

export function getLastCodeLabIdbError(): string | null {
  return lastWriteError;
}

function cloneJsonSafe<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Fall back to JSON clone for non-cloneable proxies/functions if any.
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function emitWindowEvent(eventName: string, detail?: unknown): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    detail !== undefined
      ? new CustomEvent(eventName, { detail })
      : new CustomEvent(eventName),
  );
}

function openCodeLabDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable'));
  }
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(CODELAB_IDB_NAME, CODELAB_IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_FILES)) {
          db.createObjectStore(STORE_FILES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
          db.createObjectStore(STORE_DRAFTS, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        reject(request.error ?? new Error('Failed to open CodeLab IndexedDB'));
      };
      request.onblocked = () => {
        reject(
          new Error('CodeLab IndexedDB upgrade blocked by another window'),
        );
      };
    }).catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

function idbGetAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise<T[]>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () =>
      reject(req.error ?? new Error(`IDB getAll failed: ${storeName}`));
  });
}

function idbGet<T>(
  db: IDBDatabase,
  storeName: string,
  key: string,
): Promise<T | undefined> {
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () =>
      reject(req.error ?? new Error(`IDB get failed: ${storeName}`));
  });
}

function runIdbWriteTransaction(
  db: IDBDatabase,
  storeNames: string[],
  work: (tx: IDBTransaction) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeNames, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(tx.error ?? new Error('CodeLab IndexedDB transaction aborted'));
    tx.onerror = () =>
      reject(tx.error ?? new Error('CodeLab IndexedDB transaction error'));
    try {
      work(tx);
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // Ignore secondary abort failure.
      }
      reject(error);
    }
  });
}

function enqueueIdbWrite(task: () => Promise<void>): void {
  writeQueue = writeQueue
    .then(async () => {
      await task();
      lastWriteError = null;
    })
    .catch((error: unknown) => {
      lastWriteError =
        error instanceof Error ? error.message : String(error ?? '写入失败');
    });
}

export async function flushCodeLabStorage(): Promise<{
  ok: boolean;
  error?: string;
}> {
  await writeQueue;
  if (lastWriteError) {
    return { ok: false, error: lastWriteError };
  }
  return { ok: true };
}

function ensureBroadcastChannel(): void {
  if (channel || typeof BroadcastChannel === 'undefined') return;
  try {
    channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<BroadcastPayload>) => {
      const msg = event.data;
      if (!msg || msg.senderId === INSTANCE_ID || !idbActive) return;
      if (msg.kind === 'files' && Array.isArray(msg.files)) {
        cachedFiles = cloneJsonSafe(msg.files);
        emitWindowEvent(COLLECTION_EVENT);
      } else if (msg.kind === 'folders' && Array.isArray(msg.folders)) {
        cachedFolders = [...msg.folders];
        emitWindowEvent(COLLECTION_EVENT);
      } else if (
        msg.kind === 'logic-graphs' &&
        msg.logicGraphs &&
        typeof msg.logicGraphs === 'object'
      ) {
        cachedLogicGraphs = cloneJsonSafe(msg.logicGraphs);
        emitWindowEvent(LOGIC_GRAPH_EVENT, { action: 'reconcile' });
      } else if (msg.kind === 'draft-put' && typeof msg.key === 'string') {
        cachedDrafts.set(msg.key, {
          key: msg.key,
          draft: cloneJsonSafe(msg.draft),
          updatedAt: msg.updatedAt,
        });
      } else if (msg.kind === 'draft-delete' && typeof msg.key === 'string') {
        cachedDrafts.delete(msg.key);
      }
    };
  } catch {
    channel = null;
  }
}

function broadcastUpdate(payload: BroadcastPayload): void {
  if (!channel) return;
  try {
    channel.postMessage(payload);
  } catch {
    // Multi-window notification is best-effort.
  }
}

function parseLegacyFilesFromLocalStorage(): {
  files: CodeLabSavedFile[];
  rawBytes: number;
} {
  if (typeof localStorage === 'undefined') return { files: [], rawBytes: 0 };
  try {
    const raw = localStorage.getItem(LEGACY_COLLECTION_KEY);
    if (!raw) return { files: [], rawBytes: 0 };
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { files: [], rawBytes: 0 };
    const valid = parsed.filter(
      (item): item is CodeLabSavedFile =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as CodeLabSavedFile).id === 'string' &&
        Array.isArray((item as CodeLabSavedFile).cells),
    );
    return { files: valid, rawBytes: raw.length * 2 };
  } catch {
    return { files: [], rawBytes: 0 };
  }
}

function parseLegacyFoldersFromLocalStorage(): string[] | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LEGACY_FOLDERS_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(
      (item): item is string =>
        typeof item === 'string' && item.trim().length > 0,
    );
  } catch {
    return null;
  }
}

function parseLegacyLogicGraphsFromLocalStorage(): {
  map: Record<string, CodeLogicGraphDocument>;
  rawBytes: number;
} {
  if (typeof localStorage === 'undefined') return { map: {}, rawBytes: 0 };
  try {
    const raw = localStorage.getItem(LEGACY_LOGIC_GRAPHS_KEY);
    if (!raw) return { map: {}, rawBytes: 0 };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { map: {}, rawBytes: 0 };
    }
    return {
      map: parsed as Record<string, CodeLogicGraphDocument>,
      rawBytes: raw.length * 2,
    };
  } catch {
    return { map: {}, rawBytes: 0 };
  }
}

function parseLegacyDraftsFromLocalStorage(): Array<{
  key: string;
  draft: unknown;
  rawBytes: number;
}> {
  if (typeof localStorage === 'undefined') return [];
  const results: Array<{ key: string; draft: unknown; rawBytes: number }> = [];
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && isCodeLabDraftStorageKey(key)) {
        keys.push(key);
      }
    }
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as { cells?: unknown };
        if (
          parsed &&
          typeof parsed === 'object' &&
          Array.isArray(parsed.cells)
        ) {
          results.push({ key, draft: parsed, rawBytes: raw.length * 2 });
        }
      } catch {
        // Ignore malformed legacy draft entry.
      }
    }
  } catch {
    // Ignore enumeration error.
  }
  return results;
}

function mergeFileCollections(
  idbFiles: CodeLabSavedFile[],
  legacyFiles: CodeLabSavedFile[],
): { merged: CodeLabSavedFile[]; addedOrUpdated: CodeLabSavedFile[] } {
  const byId = new Map<string, CodeLabSavedFile>();
  for (const file of idbFiles) {
    byId.set(file.id, file);
  }
  const addedOrUpdated: CodeLabSavedFile[] = [];
  for (const legacy of legacyFiles) {
    const existing = byId.get(legacy.id);
    if (!existing || (legacy.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
      byId.set(legacy.id, legacy);
      addedOrUpdated.push(legacy);
    }
  }
  const merged = Array.from(byId.values()).sort(
    (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
  );
  return { merged, addedOrUpdated };
}

function pruneDraftEntries(entries: StoredDraftEntry[]): {
  kept: StoredDraftEntry[];
  evictedKeys: string[];
} {
  const now = Date.now();
  const sorted = [...entries].sort((a, b) => b.updatedAt - a.updatedAt);
  const kept: StoredDraftEntry[] = [];
  const evictedKeys: string[] = [];
  for (const entry of sorted) {
    const isStaleWindowDraft =
      entry.key.includes(':window-') &&
      now - entry.updatedAt > MAX_DRAFT_AGE_MS;
    if (isStaleWindowDraft || kept.length >= MAX_RETAINED_DRAFTS) {
      evictedKeys.push(entry.key);
    } else {
      kept.push(entry);
    }
  }
  return { kept, evictedKeys };
}

/**
 * Opens IndexedDB, losslessly migrates any legacy localStorage CodeLab
 * notebooks/drafts/folders/logic-graphs into IndexedDB, frees the legacy
 * localStorage keys AFTER the transaction commits, and activates fast
 * synchronous in-memory mirrors backed by IndexedDB.
 */
export function hydrateCodeLabStorage(): Promise<CodeLabHydrationResult> {
  if (hydrationPromise) return hydrationPromise;
  hydrationPromise = (async (): Promise<CodeLabHydrationResult> => {
    if (typeof indexedDB === 'undefined') {
      return {
        backend: 'localStorage',
        migratedFiles: 0,
        migratedDrafts: 0,
        migratedLogicGraphs: 0,
        reclaimedLocalStorageBytes: 0,
      };
    }

    try {
      const db = await openCodeLabDatabase();
      const [idbFiles, idbDrafts, foldersMeta, logicGraphsMeta] =
        await Promise.all([
          idbGetAll<CodeLabSavedFile>(db, STORE_FILES),
          idbGetAll<StoredDraftEntry>(db, STORE_DRAFTS),
          idbGet<StoredMetaEntry>(db, STORE_META, META_KEY_FOLDERS),
          idbGet<StoredMetaEntry>(db, STORE_META, META_KEY_LOGIC_GRAPHS),
        ]);

      const legacyFilesInfo = parseLegacyFilesFromLocalStorage();
      const legacyFolders = parseLegacyFoldersFromLocalStorage();
      const legacyLogicInfo = parseLegacyLogicGraphsFromLocalStorage();
      const legacyDrafts = parseLegacyDraftsFromLocalStorage();

      const { merged: mergedFiles, addedOrUpdated: migratedFilesList } =
        mergeFileCollections(idbFiles, legacyFilesInfo.files);

      // Merge folders
      const idbFolders = Array.isArray(foldersMeta?.value)
        ? (foldersMeta.value as string[])
        : null;
      let mergedFolders: string[] | null = idbFolders;
      let shouldWriteFolders = false;
      if (legacyFolders && legacyFolders.length > 0) {
        if (!idbFolders) {
          mergedFolders = [...legacyFolders];
          shouldWriteFolders = true;
        } else {
          const union = Array.from(new Set([...idbFolders, ...legacyFolders]));
          if (union.length > idbFolders.length) {
            mergedFolders = union;
            shouldWriteFolders = true;
          }
        }
      }

      // Merge logic graphs
      const idbLogicGraphs: Record<string, CodeLogicGraphDocument> =
        logicGraphsMeta?.value &&
        typeof logicGraphsMeta.value === 'object' &&
        !Array.isArray(logicGraphsMeta.value)
          ? (logicGraphsMeta.value as Record<string, CodeLogicGraphDocument>)
          : {};
      const mergedLogicGraphs: Record<string, CodeLogicGraphDocument> = {
        ...idbLogicGraphs,
      };
      let migratedLogicGraphs = 0;
      for (const [k, doc] of Object.entries(legacyLogicInfo.map)) {
        const existing = mergedLogicGraphs[k];
        if (!existing || (doc?.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
          mergedLogicGraphs[k] = doc;
          migratedLogicGraphs += 1;
        }
      }

      // Merge drafts
      const draftMap = new Map<string, StoredDraftEntry>();
      for (const entry of idbDrafts) {
        if (entry && typeof entry.key === 'string') {
          draftMap.set(entry.key, entry);
        }
      }
      const migratedDraftEntries: StoredDraftEntry[] = [];
      const now = Date.now();
      for (const legacyDraft of legacyDrafts) {
        if (!draftMap.has(legacyDraft.key)) {
          const entry: StoredDraftEntry = {
            key: legacyDraft.key,
            draft: legacyDraft.draft,
            updatedAt: now,
          };
          draftMap.set(legacyDraft.key, entry);
          migratedDraftEntries.push(entry);
        }
      }
      const { kept: keptDrafts, evictedKeys } = pruneDraftEntries(
        Array.from(draftMap.values()),
      );

      const needsMigrationWrite =
        migratedFilesList.length > 0 ||
        shouldWriteFolders ||
        migratedLogicGraphs > 0 ||
        migratedDraftEntries.length > 0 ||
        evictedKeys.length > 0;

      if (needsMigrationWrite) {
        await runIdbWriteTransaction(
          db,
          [STORE_FILES, STORE_DRAFTS, STORE_META],
          (tx) => {
            const filesStore = tx.objectStore(STORE_FILES);
            for (const file of migratedFilesList) {
              filesStore.put(file);
            }
            const draftsStore = tx.objectStore(STORE_DRAFTS);
            for (const entry of migratedDraftEntries) {
              if (!evictedKeys.includes(entry.key)) {
                draftsStore.put(entry);
              }
            }
            for (const oldKey of evictedKeys) {
              draftsStore.delete(oldKey);
            }
            const metaStore = tx.objectStore(STORE_META);
            if (shouldWriteFolders && mergedFolders) {
              metaStore.put({
                key: META_KEY_FOLDERS,
                value: mergedFolders,
                updatedAt: now,
              } satisfies StoredMetaEntry);
            }
            if (migratedLogicGraphs > 0) {
              metaStore.put({
                key: META_KEY_LOGIC_GRAPHS,
                value: mergedLogicGraphs,
                updatedAt: now,
              } satisfies StoredMetaEntry);
            }
            metaStore.put({
              key: META_KEY_MIGRATION,
              value: { version: CODELAB_IDB_VERSION },
              updatedAt: now,
            } satisfies StoredMetaEntry);
          },
        );
      }

      // ONLY after IndexedDB transaction has durably committed do we free legacy localStorage keys!
      let reclaimedLocalStorageBytes = 0;
      if (typeof localStorage !== 'undefined') {
        try {
          if (legacyFilesInfo.rawBytes > 0) {
            localStorage.removeItem(LEGACY_COLLECTION_KEY);
            reclaimedLocalStorageBytes += legacyFilesInfo.rawBytes;
          }
          if (legacyLogicInfo.rawBytes > 0) {
            localStorage.removeItem(LEGACY_LOGIC_GRAPHS_KEY);
            reclaimedLocalStorageBytes += legacyLogicInfo.rawBytes;
          }
          for (const draft of legacyDrafts) {
            localStorage.removeItem(draft.key);
            reclaimedLocalStorageBytes += draft.rawBytes;
          }
        } catch {
          // Non-fatal if legacy cleanup fails.
        }
      }

      // Populate authoritative in-memory mirrors
      cachedFiles = mergedFiles.length > 0 ? cloneJsonSafe(mergedFiles) : null;
      cachedFolders = mergedFolders ? [...mergedFolders] : null;
      cachedLogicGraphs = cloneJsonSafe(mergedLogicGraphs);
      cachedDrafts.clear();
      for (const entry of keptDrafts) {
        cachedDrafts.set(entry.key, cloneJsonSafe(entry));
      }

      idbActive = true;
      lastWriteError = null;
      ensureBroadcastChannel();

      // Notify any mounted listeners that hydrated data is now authoritative
      emitWindowEvent(COLLECTION_EVENT);
      if (Object.keys(mergedLogicGraphs).length > 0) {
        emitWindowEvent(LOGIC_GRAPH_EVENT, { action: 'reconcile' });
      }

      return {
        backend: 'indexeddb',
        migratedFiles: migratedFilesList.length,
        migratedDrafts: migratedDraftEntries.length,
        migratedLogicGraphs,
        reclaimedLocalStorageBytes,
      };
    } catch (error) {
      idbActive = false;
      lastWriteError =
        error instanceof Error
          ? error.message
          : String(error ?? 'IDB open failed');
      return {
        backend: 'localStorage',
        migratedFiles: 0,
        migratedDrafts: 0,
        migratedLogicGraphs: 0,
        reclaimedLocalStorageBytes: 0,
      };
    }
  })();

  return hydrationPromise;
}

/* ---------- Collection Files API ---------- */

export function getCachedCodeLabFiles(): CodeLabSavedFile[] | null {
  if (!idbActive || !cachedFiles) return null;
  return cloneJsonSafe(cachedFiles);
}

export function setCachedCodeLabFiles(files: CodeLabSavedFile[]): boolean {
  if (!idbActive) return false;
  const snapshot = cloneJsonSafe(files);
  cachedFiles = snapshot;

  enqueueIdbWrite(async () => {
    const db = await openCodeLabDatabase();
    const existingKeys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readonly');
      const req = tx.objectStore(STORE_FILES).getAllKeys();
      req.onsuccess = () => resolve(req.result ?? []);
      req.onerror = () => reject(req.error ?? new Error('getAllKeys failed'));
    });
    const nextIds = new Set(snapshot.map((file) => file.id));
    await runIdbWriteTransaction(db, [STORE_FILES], (tx) => {
      const store = tx.objectStore(STORE_FILES);
      for (const file of snapshot) {
        store.put(file);
      }
      for (const key of existingKeys) {
        if (typeof key === 'string' && !nextIds.has(key)) {
          store.delete(key);
        }
      }
    });
  });

  broadcastUpdate({
    senderId: INSTANCE_ID,
    kind: 'files',
    files: snapshot,
  });
  return true;
}

/* ---------- Folders API ---------- */

export function getCachedCodeLabFolders(): string[] | null {
  if (!idbActive || !cachedFolders) return null;
  return [...cachedFolders];
}

export function setCachedCodeLabFolders(folders: string[]): boolean {
  if (!idbActive) return false;
  const snapshot = [...folders];
  cachedFolders = snapshot;
  const now = Date.now();

  enqueueIdbWrite(async () => {
    const db = await openCodeLabDatabase();
    await runIdbWriteTransaction(db, [STORE_META], (tx) => {
      tx.objectStore(STORE_META).put({
        key: META_KEY_FOLDERS,
        value: snapshot,
        updatedAt: now,
      } satisfies StoredMetaEntry);
    });
  });

  broadcastUpdate({
    senderId: INSTANCE_ID,
    kind: 'folders',
    folders: snapshot,
  });
  return true;
}

/* ---------- Logic Graphs API ---------- */

export function getCachedCodeLabLogicGraphs(): Record<
  string,
  CodeLogicGraphDocument
> | null {
  if (!idbActive || !cachedLogicGraphs) return null;
  return cloneJsonSafe(cachedLogicGraphs);
}

export function setCachedCodeLabLogicGraphs(
  map: Record<string, CodeLogicGraphDocument>,
): boolean {
  if (!idbActive) return false;
  const snapshot = cloneJsonSafe(map);
  cachedLogicGraphs = snapshot;
  const now = Date.now();

  enqueueIdbWrite(async () => {
    const db = await openCodeLabDatabase();
    await runIdbWriteTransaction(db, [STORE_META], (tx) => {
      tx.objectStore(STORE_META).put({
        key: META_KEY_LOGIC_GRAPHS,
        value: snapshot,
        updatedAt: now,
      } satisfies StoredMetaEntry);
    });
  });

  broadcastUpdate({
    senderId: INSTANCE_ID,
    kind: 'logic-graphs',
    logicGraphs: snapshot,
  });
  return true;
}

/* ---------- Drafts API ---------- */

export function readCodeLabDraftFromEngine<T>(draftKey: string): T | null {
  if (idbActive) {
    const entry = cachedDrafts.get(draftKey);
    if (entry) {
      return cloneJsonSafe(entry.draft as T);
    }
  }
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(draftKey);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeCodeLabDraftToEngine<T>(
  draftKey: string,
  draft: T,
): boolean {
  if (idbActive) {
    const snapshot = cloneJsonSafe(draft);
    const updatedAt = Date.now();
    cachedDrafts.set(draftKey, { key: draftKey, draft: snapshot, updatedAt });

    // Prune excess drafts in memory + IDB
    const { evictedKeys } = pruneDraftEntries(
      Array.from(cachedDrafts.values()),
    );
    for (const evicted of evictedKeys) {
      cachedDrafts.delete(evicted);
    }

    enqueueIdbWrite(async () => {
      const db = await openCodeLabDatabase();
      await runIdbWriteTransaction(db, [STORE_DRAFTS], (tx) => {
        const store = tx.objectStore(STORE_DRAFTS);
        store.put({
          key: draftKey,
          draft: snapshot,
          updatedAt,
        } satisfies StoredDraftEntry);
        for (const evicted of evictedKeys) {
          store.delete(evicted);
        }
      });
    });

    // Ensure no duplicate legacy copy lingers in localStorage
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(draftKey);
      } catch {
        // Ignore cleanup failure.
      }
    }

    broadcastUpdate({
      senderId: INSTANCE_ID,
      kind: 'draft-put',
      key: draftKey,
      draft: snapshot,
      updatedAt,
    });
    return true;
  }

  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(draftKey, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function removeCodeLabDraftFromEngine(draftKey: string): void {
  if (idbActive) {
    cachedDrafts.delete(draftKey);
    enqueueIdbWrite(async () => {
      const db = await openCodeLabDatabase();
      await runIdbWriteTransaction(db, [STORE_DRAFTS], (tx) => {
        tx.objectStore(STORE_DRAFTS).delete(draftKey);
      });
    });
    broadcastUpdate({
      senderId: INSTANCE_ID,
      kind: 'draft-delete',
      key: draftKey,
    });
  }
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(draftKey);
    } catch {
      // Optional draft cleanup.
    }
  }
}

export function listCodeLabDraftsFromEngine<T>(): Array<{
  key: string;
  draft: T;
}> {
  const results: Array<{ key: string; draft: T }> = [];
  const seen = new Set<string>();

  if (idbActive) {
    for (const entry of cachedDrafts.values()) {
      seen.add(entry.key);
      results.push({ key: entry.key, draft: cloneJsonSafe(entry.draft as T) });
    }
  }

  if (typeof localStorage !== 'undefined') {
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key || seen.has(key) || !isCodeLabDraftStorageKey(key)) continue;
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as T;
          results.push({ key, draft: parsed });
          seen.add(key);
        } catch {
          // Ignore malformed entry.
        }
      }
    } catch {
      // Ignore enumeration errors.
    }
  }

  return results;
}

/**
 * Test-only reset helper so unit tests can verify IndexedDB hydration,
 * migration, and localStorage fallback cleanly across cases.
 */
export function resetCodeLabStorageEngineForTests(): void {
  if (channel) {
    try {
      channel.close();
    } catch {
      // Ignore close error.
    }
    channel = null;
  }
  dbPromise = null;
  hydrationPromise = null;
  idbActive = false;
  writeQueue = Promise.resolve();
  lastWriteError = null;
  cachedFiles = null;
  cachedFolders = null;
  cachedLogicGraphs = null;
  cachedDrafts.clear();
}
