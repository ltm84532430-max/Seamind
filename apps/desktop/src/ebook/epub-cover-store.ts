/* ==========================================================================
   EPUB Cover IndexedDB Store
   --------------------------------------------------------------------------
   Migrates Base64 EPUB cover thumbnails (`coverDataUrl`) out of the 5 MB
   localStorage quota into IndexedDB (`seamind_epub_book_covers`), mirroring
   the PDF cover cache (`pdf-book-cover.ts`).

   Provides synchronous reads via an in-memory map hydrated at startup so
   `loadEpubBookMetadata()` and `findStoredCoverByBookKey()` stay synchronous
   and zero-flicker. Falls back transparently to localStorage when IndexedDB
   is unavailable (e.g. Node/Vitest unit tests).
   ========================================================================== */

import { WeightedLru } from '../performance/memory/weighted-lru.ts';
import { budget, stringBytes } from '../performance/memory/cache-budget.ts';

export const EPUB_COVER_DB_NAME = 'seamind_epub_book_covers';
export const EPUB_COVER_STORE_NAME = 'covers';
export const EPUB_COVER_DB_VERSION = 1;
export const EPUB_METADATA_STORAGE_PREFIX = 'seamind:epub-metadata:v1:';
const MAX_MEMORY_EPUB_COVERS = 128;

interface StoredEpubCoverRecord {
  key: string;
  coverDataUrl: string;
  updatedAt: number;
}

export interface EpubCoverHydrationResult {
  backend: 'indexeddb' | 'localStorage';
  migratedCovers: number;
  reclaimedBytes: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let hydrationPromise: Promise<EpubCoverHydrationResult> | null = null;
let coverIdbActive = false;
const memoryCovers = new WeightedLru<string, string>(
  budget.covers,
  stringBytes,
  MAX_MEMORY_EPUB_COVERS,
);
const hydrationListeners = new Set<() => void>();

export function subscribeEpubCoverHydration(listener: () => void): () => void {
  hydrationListeners.add(listener);
  return () => {
    hydrationListeners.delete(listener);
  };
}

function notifyEpubCoverHydrated(): void {
  for (const listener of hydrationListeners) {
    try {
      listener();
    } catch {
      // ignore subscriber errors
    }
  }
}

export function getEpubCoverCacheStats(): { entries: number; bytes: number } {
  return { entries: memoryCovers.size, bytes: memoryCovers.bytes };
}

export function isEpubCoverIdbActive(): boolean {
  return coverIdbActive;
}

function openEpubCoverDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable'));
  }
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(EPUB_COVER_DB_NAME, EPUB_COVER_DB_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(EPUB_COVER_STORE_NAME)) {
          request.result.createObjectStore(EPUB_COVER_STORE_NAME, {
            keyPath: 'key',
          });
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
      request.onerror = () =>
        reject(request.error ?? new Error('Failed to open EPUB cover DB'));
    }).catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

function isValidImageDataUrl(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('data:image/');
}

/**
 * Loads cached EPUB covers from IndexedDB and losslessly migrates any legacy
 * `coverDataUrl` blobs out of `seamind:epub-metadata:v1:*` localStorage keys,
 * stripping them from localStorage ONLY after IndexedDB commits.
 */
export function hydrateEpubCoverStore(): Promise<EpubCoverHydrationResult> {
  if (hydrationPromise) return hydrationPromise;
  hydrationPromise = (async (): Promise<EpubCoverHydrationResult> => {
    if (typeof indexedDB === 'undefined') {
      return {
        backend: 'localStorage',
        migratedCovers: 0,
        reclaimedBytes: 0,
      };
    }

    try {
      const db = await openEpubCoverDb();
      const existing = await new Promise<StoredEpubCoverRecord[]>(
        (resolve, reject) => {
          const tx = db.transaction(EPUB_COVER_STORE_NAME, 'readonly');
          const req = tx.objectStore(EPUB_COVER_STORE_NAME).getAll();
          req.onsuccess = () =>
            resolve((req.result as StoredEpubCoverRecord[]) ?? []);
          req.onerror = () =>
            reject(req.error ?? new Error('Failed to read EPUB covers'));
        },
      );

      memoryCovers.clear();
      for (const record of existing) {
        if (
          record &&
          typeof record.key === 'string' &&
          isValidImageDataUrl(record.coverDataUrl)
        ) {
          memoryCovers.set(record.key, record.coverDataUrl);
        }
      }

      // Discover legacy covers still stored inside localStorage metadata entries
      const legacyEntries: Array<{
        storageKey: string;
        coverDataUrl: string;
        strippedJson: string;
        savedBytes: number;
      }> = [];

      if (typeof localStorage !== 'undefined') {
        try {
          const metaKeys: string[] = [];
          for (let i = 0; i < localStorage.length; i += 1) {
            const key = localStorage.key(i);
            if (key && key.startsWith(EPUB_METADATA_STORAGE_PREFIX)) {
              metaKeys.push(key);
            }
          }
          for (const storageKey of metaKeys) {
            const raw = localStorage.getItem(storageKey);
            if (!raw || !raw.includes('coverDataUrl')) continue;
            try {
              const parsed = JSON.parse(raw) as Record<string, unknown>;
              if (
                parsed &&
                typeof parsed === 'object' &&
                !Array.isArray(parsed) &&
                isValidImageDataUrl(parsed.coverDataUrl)
              ) {
                const { coverDataUrl, ...rest } = parsed;
                const strippedJson = JSON.stringify(rest);
                legacyEntries.push({
                  storageKey,
                  coverDataUrl,
                  strippedJson,
                  savedBytes: Math.max(
                    0,
                    (raw.length - strippedJson.length) * 2,
                  ),
                });
              }
            } catch {
              // Ignore malformed metadata JSON.
            }
          }
        } catch {
          // Ignore enumeration error.
        }
      }

      if (legacyEntries.length > 0) {
        const now = Date.now();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(EPUB_COVER_STORE_NAME, 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onabort = () =>
            reject(tx.error ?? new Error('EPUB cover migration aborted'));
          tx.onerror = () =>
            reject(tx.error ?? new Error('EPUB cover migration failed'));
          const store = tx.objectStore(EPUB_COVER_STORE_NAME);
          for (const entry of legacyEntries) {
            store.put({
              key: entry.storageKey,
              coverDataUrl: entry.coverDataUrl,
              updatedAt: now,
            } satisfies StoredEpubCoverRecord);
          }
        });

        // Commit succeeded -> update memory map & strip base64 covers from localStorage
        let reclaimedBytes = 0;
        for (const entry of legacyEntries) {
          memoryCovers.set(entry.storageKey, entry.coverDataUrl);
          try {
            localStorage.setItem(entry.storageKey, entry.strippedJson);
            reclaimedBytes += entry.savedBytes;
          } catch {
            // Non-fatal if metadata rewrite fails.
          }
        }

        coverIdbActive = true;
        notifyEpubCoverHydrated();
        return {
          backend: 'indexeddb',
          migratedCovers: legacyEntries.length,
          reclaimedBytes,
        };
      }

      coverIdbActive = true;
      notifyEpubCoverHydrated();
      return {
        backend: 'indexeddb',
        migratedCovers: 0,
        reclaimedBytes: 0,
      };
    } catch {
      coverIdbActive = false;
      return {
        backend: 'localStorage',
        migratedCovers: 0,
        reclaimedBytes: 0,
      };
    }
  })();

  return hydrationPromise;
}

export function getCachedEpubCover(metadataKey: string): string | undefined {
  if (!coverIdbActive) return undefined;
  return memoryCovers.get(metadataKey);
}

export function findCachedEpubCoverByEncodedBookKey(
  encodedTarget: string,
): string | null {
  if (!coverIdbActive || !encodedTarget) return null;
  for (const key of memoryCovers.keys()) {
    if (key.includes(encodedTarget)) {
      const coverDataUrl = memoryCovers.get(key);
      if (isValidImageDataUrl(coverDataUrl)) {
        return coverDataUrl;
      }
    }
  }
  return null;
}

export function saveCachedEpubCover(
  metadataKey: string,
  coverDataUrl: string,
): void {
  if (!coverIdbActive || !isValidImageDataUrl(coverDataUrl)) return;
  memoryCovers.set(metadataKey, coverDataUrl);
  void openEpubCoverDb()
    .then(
      (db) =>
        new Promise<void>((resolve) => {
          const tx = db.transaction(EPUB_COVER_STORE_NAME, 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onabort = () => resolve();
          tx.onerror = () => resolve();
          tx.objectStore(EPUB_COVER_STORE_NAME).put({
            key: metadataKey,
            coverDataUrl,
            updatedAt: Date.now(),
          } satisfies StoredEpubCoverRecord);
        }),
    )
    .catch(() => {
      // Best-effort persistence; cover remains in memory for this session.
    });
}

export function rebindCachedEpubCover(
  oldMetadataKey: string,
  newMetadataKey: string,
): void {
  if (!coverIdbActive || oldMetadataKey === newMetadataKey) return;
  const existing = memoryCovers.get(oldMetadataKey);
  if (!existing) return;
  memoryCovers.set(newMetadataKey, existing);
  memoryCovers.delete(oldMetadataKey);
  void openEpubCoverDb()
    .then(
      (db) =>
        new Promise<void>((resolve) => {
          const tx = db.transaction(EPUB_COVER_STORE_NAME, 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onabort = () => resolve();
          tx.onerror = () => resolve();
          const store = tx.objectStore(EPUB_COVER_STORE_NAME);
          store.put({
            key: newMetadataKey,
            coverDataUrl: existing,
            updatedAt: Date.now(),
          } satisfies StoredEpubCoverRecord);
          store.delete(oldMetadataKey);
        }),
    )
    .catch(() => {
      // Best-effort rebind.
    });
}

export function resetEpubCoverStoreForTests(): void {
  dbPromise = null;
  hydrationPromise = null;
  coverIdbActive = false;
  memoryCovers.clear();
}
