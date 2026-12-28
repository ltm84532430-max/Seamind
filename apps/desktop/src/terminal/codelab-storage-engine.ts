import type { CodeLogicGraphDocument } from './logic-graph/domain/types';
import {
  terminalApi,
  type CodeLabVaultDraftEntry,
  type CodeLabVaultSnapshot,
} from './terminal-api';
import type { CodeLabSavedFile } from './terminal-codelab-model';

/* ==========================================================================
   CodeLab Persistent Storage Engine
   (Rust Local-Disk Vault + IndexedDB Mirror + Multi-Window Sync)
   --------------------------------------------------------------------------
   Persists CodeLab/Jupyter notebooks, folders, drafts, and logic graphs to:
     1. Authoritative Rust Disk Vault (%APPDATA%/com.markmap.desktop/codelab-vault/)
        with atomic writes, rolling backups, and anti-wipe protection — completely
        immune to WebView2/Chromium QuotaManager cache eviction under disk pressure.
     2. WebView IndexedDB mirror for fast browser-side caching & compatibility.
     3. Synchronous in-memory mirrors for React/CodeLab callers.

   In environments without Tauri IPC or IndexedDB (e.g. Node unit tests),
   disk-vault / IDB flags stay false and callers fall back cleanly to
   localStorage without stale cache.
   ========================================================================== */

export const CODELAB_IDB_NAME = 'seamind-codelab-storage';
export const CODELAB_IDB_VERSION = 1;
export const CODELAB_DRAFT_STORAGE_PREFIX = 'seamind:codelab-draft:v1:';

const VAULT_SCHEMA_VERSION = 1;
const STARTER_ID_PREFIX = 'codelab-default-';

const LEGACY_COLLECTION_KEY = 'seamind:codelab-collection-files:v1';
const LEGACY_FOLDERS_KEYS = [
  'seamind.codelab.folders.v1',
  'seamind:codelab-folders:v1',
] as const;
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
const DISK_DEBOUNCE_MS = 180;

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
  backend: 'indexeddb' | 'disk-vault' | 'localStorage';
  diskVaultActive: boolean;
  recoveredFromVault: number;
  migratedFiles: number;
  migratedDrafts: number;
  migratedLogicGraphs: number;
  reclaimedLocalStorageBytes: number;
}

const INSTANCE_ID = `cl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

let dbPromise: Promise<IDBDatabase> | null = null;
let hydrationPromise: Promise<CodeLabHydrationResult> | null = null;
let hydrationState: 'idle' | 'hydrating' | 'ready' = 'idle';
let idbActive = false;
let vaultActive = false;
let writeQueue: Promise<void> = Promise.resolve();
let diskWriteQueue: Promise<void> = Promise.resolve();
let diskFlushTimer: ReturnType<typeof setTimeout> | null = null;
let pendingDiskAllowShrink = false;
let lastWriteError: string | null = null;
let channel: BroadcastChannel | null = null;
let unloadListenerInstalled = false;

// Authoritative in-memory mirrors (ONLY read/written when `idbActive || vaultActive`)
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

/**
 * Returns true when an authoritative durable backend (IndexedDB and/or Rust
 * local disk vault) has hydrated and in-memory mirrors are live.
 */
export function isCodeLabIdbActive(): boolean {
  return idbActive || vaultActive;
}

export function isCodeLabDiskVaultActive(): boolean {
  return vaultActive;
}

export function isCodeLabHydrating(): boolean {
  return hydrationState === 'hydrating';
}

export function getCodeLabStorageBackend():
  'indexeddb' | 'disk-vault' | 'localStorage' {
  if (idbActive) return 'indexeddb';
  if (vaultActive) return 'disk-vault';
  return 'localStorage';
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

function isValidSavedFile(item: unknown): item is CodeLabSavedFile {
  return (
    Boolean(item) &&
    typeof item === 'object' &&
    typeof (item as CodeLabSavedFile).id === 'string' &&
    Array.isArray((item as CodeLabSavedFile).cells)
  );
}

function hasUserNotebooks(files: readonly CodeLabSavedFile[]): boolean {
  return files.some(
    (file) =>
      typeof file.id === 'string' &&
      file.id.trim().length > 0 &&
      !file.id.startsWith(STARTER_ID_PREFIX),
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

async function tryLoadDiskVault(): Promise<{
  available: boolean;
  snapshot: CodeLabVaultSnapshot | null;
}> {
  try {
    const response = await terminalApi.loadCodeLabVault();
    if (response === null) {
      return { available: true, snapshot: null };
    }
    if (
      response &&
      typeof response === 'object' &&
      Array.isArray(response.files)
    ) {
      return { available: true, snapshot: response };
    }
    return { available: false, snapshot: null };
  } catch {
    return { available: false, snapshot: null };
  }
}

function buildCurrentVaultSnapshot(): CodeLabVaultSnapshot {
  const drafts: CodeLabVaultDraftEntry[] = Array.from(
    cachedDrafts.values(),
  ).map((entry) => ({
    key: entry.key,
    updatedAt: entry.updatedAt,
    draft: cloneJsonSafe(entry.draft),
  }));
  return {
    schemaVersion: VAULT_SCHEMA_VERSION,
    updatedAt: Date.now(),
    files: cachedFiles ? cloneJsonSafe(cachedFiles) : [],
    folders: cachedFolders ? [...cachedFolders] : null,
    logicGraphs: cachedLogicGraphs
      ? (cloneJsonSafe(cachedLogicGraphs) as Record<string, unknown>)
      : {},
    drafts,
  };
}

function enqueueDiskVaultWrite(allowShrink: boolean): void {
  if (!vaultActive) return;
  const snapshot = buildCurrentVaultSnapshot();
  diskWriteQueue = diskWriteQueue
    .then(async () => {
      const result = await terminalApi.saveCodeLabVault({
        snapshot,
        allowShrink,
      });
      if (result && result.ok) {
        lastWriteError = null;
      } else if (result && result.blockedWipe && result.message) {
        // Guard protected disk data; do not treat as fatal write crash, keep diagnostic.
        lastWriteError = result.message;
      }
    })
    .catch((error: unknown) => {
      lastWriteError =
        error instanceof Error
          ? error.message
          : String(error ?? '本地磁盘库写入失败');
    });
}

function scheduleDiskVaultSave(options?: {
  immediate?: boolean;
  allowShrink?: boolean;
}): void {
  if (!vaultActive) return;
  if (options?.allowShrink) {
    pendingDiskAllowShrink = true;
  }
  if (options?.immediate) {
    if (diskFlushTimer !== null) {
      clearTimeout(diskFlushTimer);
      diskFlushTimer = null;
    }
    const allow = pendingDiskAllowShrink;
    pendingDiskAllowShrink = false;
    enqueueDiskVaultWrite(allow);
    return;
  }
  if (diskFlushTimer !== null) {
    clearTimeout(diskFlushTimer);
  }
  diskFlushTimer = setTimeout(() => {
    diskFlushTimer = null;
    const allow = pendingDiskAllowShrink;
    pendingDiskAllowShrink = false;
    enqueueDiskVaultWrite(allow);
  }, DISK_DEBOUNCE_MS);
}

function handleWindowUnloadFlush(): void {
  if (!vaultActive || diskFlushTimer === null) return;
  clearTimeout(diskFlushTimer);
  diskFlushTimer = null;
  const allow = pendingDiskAllowShrink;
  pendingDiskAllowShrink = false;
  enqueueDiskVaultWrite(allow);
}

function ensureUnloadFlushListener(): void {
  if (unloadListenerInstalled || typeof window === 'undefined') return;
  unloadListenerInstalled = true;
  window.addEventListener('pagehide', handleWindowUnloadFlush);
  window.addEventListener('beforeunload', handleWindowUnloadFlush);
}

export async function flushCodeLabStorage(): Promise<{
  ok: boolean;
  error?: string;
}> {
  if (vaultActive && diskFlushTimer !== null) {
    clearTimeout(diskFlushTimer);
    diskFlushTimer = null;
    const allow = pendingDiskAllowShrink;
    pendingDiskAllowShrink = false;
    enqueueDiskVaultWrite(allow);
  }
  await Promise.all([writeQueue, diskWriteQueue]);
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
      if (!msg || msg.senderId === INSTANCE_ID || !isCodeLabIdbActive()) return;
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
    const valid = parsed.filter(isValidSavedFile);
    return { files: valid, rawBytes: raw.length * 2 };
  } catch {
    return { files: [], rawBytes: 0 };
  }
}

function parseLegacyFoldersFromLocalStorage(): string[] | null {
  if (typeof localStorage === 'undefined') return null;
  const collected: string[] = [];
  for (const key of LEGACY_FOLDERS_KEYS) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (typeof item === 'string' && item.trim().length > 0) {
          collected.push(item.trim());
        }
      }
    } catch {
      // Ignore malformed entry.
    }
  }
  return collected.length > 0 ? Array.from(new Set(collected)) : null;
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

function mergeThreeWayFiles(
  vaultFiles: CodeLabSavedFile[],
  idbFiles: CodeLabSavedFile[],
  legacyFiles: CodeLabSavedFile[],
): {
  merged: CodeLabSavedFile[];
  toWriteIdb: CodeLabSavedFile[];
  migratedFromLegacy: number;
  recoveredFromVault: number;
  vaultNeedsSync: boolean;
} {
  const vaultHasReal = hasUserNotebooks(vaultFiles);
  const idbOnlyStarters = idbFiles.length > 0 && !hasUserNotebooks(idbFiles);

  const byId = new Map<string, CodeLabSavedFile>();
  const idbById = new Map<string, CodeLabSavedFile>();
  const vaultById = new Map<string, CodeLabSavedFile>();

  for (const file of idbFiles) {
    idbById.set(file.id, file);
  }
  for (const file of vaultFiles) {
    vaultById.set(file.id, file);
  }

  // If IndexedDB was evicted and re-seeded with only starter defaults while Disk Vault
  // holds real user notebooks, trust Disk Vault as the authoritative base.
  if (vaultHasReal && idbOnlyStarters) {
    for (const file of vaultFiles) {
      byId.set(file.id, file);
    }
  } else {
    for (const file of idbFiles) {
      byId.set(file.id, file);
    }
    for (const file of vaultFiles) {
      const existing = byId.get(file.id);
      if (!existing || (file.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
        byId.set(file.id, file);
      }
    }
  }

  let migratedFromLegacy = 0;
  for (const legacy of legacyFiles) {
    const existing = byId.get(legacy.id);
    if (!existing || (legacy.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
      byId.set(legacy.id, legacy);
      migratedFromLegacy += 1;
    }
  }

  const merged = Array.from(byId.values()).sort(
    (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
  );

  const toWriteIdb: CodeLabSavedFile[] = [];
  let recoveredFromVault = 0;
  for (const file of merged) {
    const existingIdb = idbById.get(file.id);
    if (!existingIdb || (file.updatedAt ?? 0) > (existingIdb.updatedAt ?? 0)) {
      toWriteIdb.push(file);
      if (vaultById.has(file.id)) {
        recoveredFromVault += 1;
      }
    }
  }

  let vaultNeedsSync = false;
  if (merged.length > 0) {
    if (vaultFiles.length === 0) {
      vaultNeedsSync = true;
    } else {
      for (const file of merged) {
        const existingVault = vaultById.get(file.id);
        if (
          !existingVault ||
          (file.updatedAt ?? 0) > (existingVault.updatedAt ?? 0)
        ) {
          vaultNeedsSync = true;
          break;
        }
      }
    }
  }

  return {
    merged,
    toWriteIdb,
    migratedFromLegacy,
    recoveredFromVault,
    vaultNeedsSync,
  };
}

function mergeFolderLists(
  vaultFolders: string[] | null,
  idbFolders: string[] | null,
  legacyFolders: string[] | null,
): string[] | null {
  const combined: string[] = [];
  const seen = new Set<string>();
  const append = (list: string[] | null) => {
    if (!list) return;
    for (const item of list) {
      const clean = item.trim();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      combined.push(clean);
    }
  };
  append(vaultFolders);
  append(idbFolders);
  append(legacyFolders);
  if (combined.length === 0) return null;
  // Keep 未归类代码 last if present
  const uncat = '未归类代码';
  if (seen.has(uncat)) {
    return [...combined.filter((f) => f !== uncat), uncat];
  }
  return combined;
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
 * Hydrates CodeLab storage from Rust local disk vault + IndexedDB + legacy
 * localStorage, reconciles across all three layers without data loss,
 * automatically repairs an evicted IndexedDB from the disk vault, and
 * activates fast synchronous in-memory mirrors backed by both layers.
 */
export function hydrateCodeLabStorage(): Promise<CodeLabHydrationResult> {
  if (hydrationPromise) return hydrationPromise;
  hydrationState = 'hydrating';

  hydrationPromise = (async (): Promise<CodeLabHydrationResult> => {
    const vaultLoadPromise = tryLoadDiskVault();
    const idbOpenPromise =
      typeof indexedDB !== 'undefined'
        ? openCodeLabDatabase().catch((error: unknown) => {
            lastWriteError =
              error instanceof Error
                ? error.message
                : String(error ?? 'IDB open failed');
            return null;
          })
        : Promise.resolve<IDBDatabase | null>(null);

    const [vaultProbe, db] = await Promise.all([
      vaultLoadPromise,
      idbOpenPromise,
    ]);

    if (!db && !vaultProbe.available) {
      hydrationState = 'ready';
      return {
        backend: 'localStorage',
        diskVaultActive: false,
        recoveredFromVault: 0,
        migratedFiles: 0,
        migratedDrafts: 0,
        migratedLogicGraphs: 0,
        reclaimedLocalStorageBytes: 0,
      };
    }

    try {
      let idbFiles: CodeLabSavedFile[] = [];
      let idbDrafts: StoredDraftEntry[] = [];
      let foldersMeta: StoredMetaEntry | undefined;
      let logicGraphsMeta: StoredMetaEntry | undefined;

      if (db) {
        [idbFiles, idbDrafts, foldersMeta, logicGraphsMeta] = await Promise.all(
          [
            idbGetAll<CodeLabSavedFile>(db, STORE_FILES),
            idbGetAll<StoredDraftEntry>(db, STORE_DRAFTS),
            idbGet<StoredMetaEntry>(db, STORE_META, META_KEY_FOLDERS),
            idbGet<StoredMetaEntry>(db, STORE_META, META_KEY_LOGIC_GRAPHS),
          ],
        );
      }

      const vaultSnapshot = vaultProbe.snapshot;
      const vaultFiles: CodeLabSavedFile[] = Array.isArray(vaultSnapshot?.files)
        ? vaultSnapshot.files.filter(isValidSavedFile)
        : [];
      const vaultFolders: string[] | null =
        Array.isArray(vaultSnapshot?.folders) &&
        vaultSnapshot.folders.length > 0
          ? vaultSnapshot.folders.filter(
              (f): f is string => typeof f === 'string' && f.trim().length > 0,
            )
          : null;
      const vaultLogicGraphs: Record<string, CodeLogicGraphDocument> =
        vaultSnapshot?.logicGraphs &&
        typeof vaultSnapshot.logicGraphs === 'object' &&
        !Array.isArray(vaultSnapshot.logicGraphs)
          ? (vaultSnapshot.logicGraphs as Record<
              string,
              CodeLogicGraphDocument
            >)
          : {};
      const vaultDrafts: StoredDraftEntry[] = Array.isArray(
        vaultSnapshot?.drafts,
      )
        ? vaultSnapshot.drafts.filter(
            (d): d is StoredDraftEntry =>
              Boolean(d) && typeof d.key === 'string',
          )
        : [];

      const legacyFilesInfo = parseLegacyFilesFromLocalStorage();
      const legacyFolders = parseLegacyFoldersFromLocalStorage();
      const legacyLogicInfo = parseLegacyLogicGraphsFromLocalStorage();
      const legacyDrafts = parseLegacyDraftsFromLocalStorage();

      const {
        merged: mergedFiles,
        toWriteIdb: filesToWriteIdb,
        migratedFromLegacy: migratedFilesCount,
        recoveredFromVault,
        vaultNeedsSync: filesNeedVaultSync,
      } = mergeThreeWayFiles(vaultFiles, idbFiles, legacyFilesInfo.files);

      // Merge folders across Disk Vault, IndexedDB, and LocalStorage
      const idbFolders = Array.isArray(foldersMeta?.value)
        ? (foldersMeta.value as string[])
        : null;
      const mergedFolders = mergeFolderLists(
        vaultFolders,
        idbFolders,
        legacyFolders,
      );
      const shouldWriteIdbFolders =
        Boolean(mergedFolders) &&
        (!idbFolders ||
          mergedFolders!.length !== idbFolders.length ||
          mergedFolders!.some((f, idx) => f !== idbFolders[idx]));
      const foldersNeedVaultSync =
        Boolean(mergedFolders) &&
        (!vaultFolders ||
          mergedFolders!.length !== vaultFolders.length ||
          mergedFolders!.some((f, idx) => f !== vaultFolders[idx]));

      // Merge logic graphs across Disk Vault, IndexedDB, and LocalStorage
      const idbLogicGraphs: Record<string, CodeLogicGraphDocument> =
        logicGraphsMeta?.value &&
        typeof logicGraphsMeta.value === 'object' &&
        !Array.isArray(logicGraphsMeta.value)
          ? (logicGraphsMeta.value as Record<string, CodeLogicGraphDocument>)
          : {};
      const mergedLogicGraphs: Record<string, CodeLogicGraphDocument> = {
        ...idbLogicGraphs,
      };
      let logicGraphsNeedIdbWrite = false;
      for (const [k, doc] of Object.entries(vaultLogicGraphs)) {
        const existing = mergedLogicGraphs[k];
        if (!existing || (doc?.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
          mergedLogicGraphs[k] = doc;
          logicGraphsNeedIdbWrite = true;
        }
      }
      let migratedLogicGraphs = 0;
      for (const [k, doc] of Object.entries(legacyLogicInfo.map)) {
        const existing = mergedLogicGraphs[k];
        if (!existing || (doc?.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
          mergedLogicGraphs[k] = doc;
          migratedLogicGraphs += 1;
          logicGraphsNeedIdbWrite = true;
        }
      }
      const logicGraphsNeedVaultSync = Object.entries(mergedLogicGraphs).some(
        ([k, doc]) => {
          const existing = vaultLogicGraphs[k];
          return !existing || (doc?.updatedAt ?? 0) > (existing.updatedAt ?? 0);
        },
      );

      // Merge drafts across Disk Vault, IndexedDB, and LocalStorage
      const draftMap = new Map<string, StoredDraftEntry>();
      const idbDraftMap = new Map<string, StoredDraftEntry>();
      for (const entry of idbDrafts) {
        if (entry && typeof entry.key === 'string') {
          draftMap.set(entry.key, entry);
          idbDraftMap.set(entry.key, entry);
        }
      }
      for (const entry of vaultDrafts) {
        const existing = draftMap.get(entry.key);
        if (!existing || entry.updatedAt > existing.updatedAt) {
          draftMap.set(entry.key, entry);
        }
      }
      const now = Date.now();
      let migratedDraftsCount = 0;
      for (const legacyDraft of legacyDrafts) {
        if (!draftMap.has(legacyDraft.key)) {
          const entry: StoredDraftEntry = {
            key: legacyDraft.key,
            draft: legacyDraft.draft,
            updatedAt: now,
          };
          draftMap.set(legacyDraft.key, entry);
          migratedDraftsCount += 1;
        }
      }
      const { kept: keptDrafts, evictedKeys } = pruneDraftEntries(
        Array.from(draftMap.values()),
      );
      const draftsToWriteIdb = keptDrafts.filter((entry) => {
        const existing = idbDraftMap.get(entry.key);
        return !existing || entry.updatedAt > existing.updatedAt;
      });

      // Remove evicted-boot starter entries from IDB if vault replaced starter-only IDB
      const mergedIds = new Set(mergedFiles.map((f) => f.id));
      const staleIdbFileIds = idbFiles
        .filter((f) => !mergedIds.has(f.id))
        .map((f) => f.id);

      const needsIdbWrite =
        Boolean(db) &&
        (filesToWriteIdb.length > 0 ||
          staleIdbFileIds.length > 0 ||
          shouldWriteIdbFolders ||
          logicGraphsNeedIdbWrite ||
          draftsToWriteIdb.length > 0 ||
          evictedKeys.length > 0);

      if (db && needsIdbWrite) {
        await runIdbWriteTransaction(
          db,
          [STORE_FILES, STORE_DRAFTS, STORE_META],
          (tx) => {
            const filesStore = tx.objectStore(STORE_FILES);
            for (const file of filesToWriteIdb) {
              filesStore.put(file);
            }
            for (const staleId of staleIdbFileIds) {
              filesStore.delete(staleId);
            }
            const draftsStore = tx.objectStore(STORE_DRAFTS);
            for (const entry of draftsToWriteIdb) {
              draftsStore.put(entry);
            }
            for (const oldKey of evictedKeys) {
              draftsStore.delete(oldKey);
            }
            const metaStore = tx.objectStore(STORE_META);
            if (shouldWriteIdbFolders && mergedFolders) {
              metaStore.put({
                key: META_KEY_FOLDERS,
                value: mergedFolders,
                updatedAt: now,
              } satisfies StoredMetaEntry);
            }
            if (logicGraphsNeedIdbWrite) {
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

      // Populate authoritative in-memory mirrors
      cachedFiles = mergedFiles.length > 0 ? cloneJsonSafe(mergedFiles) : null;
      cachedFolders = mergedFolders ? [...mergedFolders] : null;
      cachedLogicGraphs = cloneJsonSafe(mergedLogicGraphs);
      cachedDrafts.clear();
      for (const entry of keptDrafts) {
        cachedDrafts.set(entry.key, cloneJsonSafe(entry));
      }

      idbActive = Boolean(db);
      vaultActive = vaultProbe.available;
      hydrationState = 'ready';
      lastWriteError = null;

      // Sync reconciled state up to Rust Disk Vault whenever vault was behind or empty
      const needsVaultWrite =
        vaultActive &&
        (filesNeedVaultSync ||
          foldersNeedVaultSync ||
          logicGraphsNeedVaultSync ||
          (vaultSnapshot === null &&
            (mergedFiles.length > 0 ||
              Boolean(mergedFolders?.length) ||
              keptDrafts.length > 0)));
      if (needsVaultWrite) {
        const snapshot = buildCurrentVaultSnapshot();
        try {
          await terminalApi.saveCodeLabVault({
            snapshot,
            allowShrink: false,
          });
        } catch (vaultErr) {
          lastWriteError =
            vaultErr instanceof Error
              ? vaultErr.message
              : String(vaultErr ?? '本地磁盘库同步失败');
        }
      }

      // ONLY after durable storage (IndexedDB / Disk Vault) has committed do we free
      // legacy giant localStorage keys (folders remain lightweight and mirrored safely).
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

      ensureBroadcastChannel();
      if (vaultActive) {
        ensureUnloadFlushListener();
      }

      // Notify any mounted listeners that hydrated data is now authoritative
      emitWindowEvent(COLLECTION_EVENT);
      if (Object.keys(mergedLogicGraphs).length > 0) {
        emitWindowEvent(LOGIC_GRAPH_EVENT, { action: 'reconcile' });
      }

      return {
        backend: idbActive ? 'indexeddb' : 'disk-vault',
        diskVaultActive: vaultActive,
        recoveredFromVault,
        migratedFiles: migratedFilesCount,
        migratedDrafts: migratedDraftsCount,
        migratedLogicGraphs,
        reclaimedLocalStorageBytes,
      };
    } catch (error) {
      idbActive = false;
      vaultActive = false;
      hydrationState = 'ready';
      lastWriteError =
        error instanceof Error
          ? error.message
          : String(error ?? 'Storage hydration failed');
      return {
        backend: 'localStorage',
        diskVaultActive: false,
        recoveredFromVault: 0,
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
  if (!isCodeLabIdbActive() || !cachedFiles) return null;
  return cloneJsonSafe(cachedFiles);
}

export function setCachedCodeLabFiles(
  files: CodeLabSavedFile[],
  options?: { allowShrink?: boolean },
): boolean {
  if (!isCodeLabIdbActive()) return false;
  const snapshot = cloneJsonSafe(files);
  cachedFiles = snapshot;

  if (idbActive) {
    enqueueIdbWrite(async () => {
      const db = await openCodeLabDatabase();
      const existingKeys = await new Promise<IDBValidKey[]>(
        (resolve, reject) => {
          const tx = db.transaction(STORE_FILES, 'readonly');
          const req = tx.objectStore(STORE_FILES).getAllKeys();
          req.onsuccess = () => resolve(req.result ?? []);
          req.onerror = () =>
            reject(req.error ?? new Error('getAllKeys failed'));
        },
      );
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
  }

  if (vaultActive) {
    scheduleDiskVaultSave({
      immediate: true,
      allowShrink: Boolean(options?.allowShrink),
    });
  }

  broadcastUpdate({
    senderId: INSTANCE_ID,
    kind: 'files',
    files: snapshot,
  });
  return true;
}

/* ---------- Folders API ---------- */

export function getCachedCodeLabFolders(): string[] | null {
  if (!isCodeLabIdbActive() || !cachedFolders) return null;
  return [...cachedFolders];
}

export function setCachedCodeLabFolders(folders: string[]): boolean {
  if (!isCodeLabIdbActive()) return false;
  const snapshot = [...folders];
  cachedFolders = snapshot;
  const now = Date.now();

  if (idbActive) {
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
  }

  if (vaultActive) {
    scheduleDiskVaultSave({ immediate: true });
  }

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
  if (!isCodeLabIdbActive() || !cachedLogicGraphs) return null;
  return cloneJsonSafe(cachedLogicGraphs);
}

export function setCachedCodeLabLogicGraphs(
  map: Record<string, CodeLogicGraphDocument>,
): boolean {
  if (!isCodeLabIdbActive()) return false;
  const snapshot = cloneJsonSafe(map);
  cachedLogicGraphs = snapshot;
  const now = Date.now();

  if (idbActive) {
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
  }

  if (vaultActive) {
    scheduleDiskVaultSave({ immediate: false });
  }

  broadcastUpdate({
    senderId: INSTANCE_ID,
    kind: 'logic-graphs',
    logicGraphs: snapshot,
  });
  return true;
}

/* ---------- Drafts API ---------- */

export function readCodeLabDraftFromEngine<T>(draftKey: string): T | null {
  if (isCodeLabIdbActive()) {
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
  if (isCodeLabIdbActive()) {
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

    if (idbActive) {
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
    }

    if (vaultActive) {
      scheduleDiskVaultSave({ immediate: false });
    }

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
  if (isCodeLabIdbActive()) {
    cachedDrafts.delete(draftKey);
    if (idbActive) {
      enqueueIdbWrite(async () => {
        const db = await openCodeLabDatabase();
        await runIdbWriteTransaction(db, [STORE_DRAFTS], (tx) => {
          tx.objectStore(STORE_DRAFTS).delete(draftKey);
        });
      });
    }
    if (vaultActive) {
      scheduleDiskVaultSave({ immediate: false });
    }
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

  if (isCodeLabIdbActive()) {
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
 * Test-only reset helper so unit tests can verify Disk Vault / IndexedDB
 * hydration, migration, and localStorage fallback cleanly across cases.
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
  if (diskFlushTimer !== null) {
    clearTimeout(diskFlushTimer);
    diskFlushTimer = null;
  }
  if (unloadListenerInstalled && typeof window !== 'undefined') {
    window.removeEventListener('pagehide', handleWindowUnloadFlush);
    window.removeEventListener('beforeunload', handleWindowUnloadFlush);
    unloadListenerInstalled = false;
  }
  dbPromise = null;
  hydrationPromise = null;
  hydrationState = 'idle';
  idbActive = false;
  vaultActive = false;
  writeQueue = Promise.resolve();
  diskWriteQueue = Promise.resolve();
  pendingDiskAllowShrink = false;
  lastWriteError = null;
  cachedFiles = null;
  cachedFolders = null;
  cachedLogicGraphs = null;
  cachedDrafts.clear();
}
