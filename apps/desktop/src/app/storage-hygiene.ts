import { migrateAndPurgeRedundantEpubTranslations } from '../ebook/epub-translation-store';
import { pruneLocalSelectionTranslationCache } from '../literature/paper-translation-store';
import {
  isCodeLabDraftStorageKey,
  isCodeLabIdbActive,
} from '../terminal/codelab-storage-engine';

/* ==========================================================================
   LocalStorage Usage Diagnostics & Zero-Loss Quota Reclamation
   --------------------------------------------------------------------------
   Measures per-module localStorage consumption and reclaims ONLY strictly
   rebuildable caches or data already durably persisted to IndexedDB / Tauri
   native disk storage. Never deletes user notes, annotations, or unsaved code.
   ========================================================================== */

export interface LocalStorageCategoryBreakdown {
  codelabBytes: number;
  epubMetadataBytes: number;
  epubTranslationsBytes: number;
  paperTranslationsBytes: number;
  otherBytes: number;
}

export interface LocalStorageUsageSnapshot {
  keyCount: number;
  totalChars: number;
  estimatedBytes: number;
  byCategory: LocalStorageCategoryBreakdown;
}

const LEGACY_CODELAB_COLLECTION_KEY = 'seamind:codelab-collection-files:v1';
const LEGACY_CODELAB_LOGIC_GRAPH_KEY = 'seamind:codelab-logic-graphs:v1';

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function measureLocalStorageUsage(): LocalStorageUsageSnapshot {
  const empty: LocalStorageUsageSnapshot = {
    keyCount: 0,
    totalChars: 0,
    estimatedBytes: 0,
    byCategory: {
      codelabBytes: 0,
      epubMetadataBytes: 0,
      epubTranslationsBytes: 0,
      paperTranslationsBytes: 0,
      otherBytes: 0,
    },
  };
  if (typeof localStorage === 'undefined') return empty;
  try {
    const count =
      typeof localStorage.length === 'number' ? localStorage.length : 0;
    let totalChars = 0;
    const byCategory = empty.byCategory;
    for (let i = 0; i < count; i += 1) {
      const key =
        typeof localStorage.key === 'function' ? localStorage.key(i) : null;
      if (!key) continue;
      const val = localStorage.getItem(key) ?? '';
      const chars = key.length + val.length;
      const bytes = chars * 2;
      totalChars += chars;
      if (key.includes('codelab') || key.includes('datalab')) {
        byCategory.codelabBytes += bytes;
      } else if (key.startsWith('seamind:epub-metadata:v1:')) {
        byCategory.epubMetadataBytes += bytes;
      } else if (key.startsWith('seamind:epub-trans:v1:')) {
        byCategory.epubTranslationsBytes += bytes;
      } else if (
        key.startsWith('seamind:paper-trans:v1:') ||
        key.startsWith('seamind:paper-sel-trans:v1:')
      ) {
        byCategory.paperTranslationsBytes += bytes;
      } else {
        byCategory.otherBytes += bytes;
      }
    }
    return {
      keyCount: count,
      totalChars,
      estimatedBytes: totalChars * 2,
      byCategory,
    };
  } catch {
    return empty;
  }
}

export interface ReclaimLocalStorageOptions {
  /** Number of recent paper selection AI translation cache entries to retain. */
  keepSelectionCache?: number;
  /** Whether to purge orphaned standalone-window CodeLab drafts not owned by this session. */
  pruneOrphanedWindowDrafts?: boolean;
  /** Whether to drop legacy CodeLab collection/logic-graph keys when IndexedDB is confirmed active. */
  purgeLegacyCodeLabIfIdb?: boolean;
}

export function reclaimRebuildableLocalStorage(
  options: ReclaimLocalStorageOptions = {},
): { removedKeys: number; reclaimedBytes: number } {
  if (typeof localStorage === 'undefined') {
    return { removedKeys: 0, reclaimedBytes: 0 };
  }
  const {
    keepSelectionCache = 60,
    pruneOrphanedWindowDrafts = false,
    purgeLegacyCodeLabIfIdb = true,
  } = options;

  let removedKeys = 0;
  let reclaimedBytes = 0;

  // 1. Prune rebuildable AI paper selection translation cache
  const prunedPaper = pruneLocalSelectionTranslationCache(keepSelectionCache);
  removedKeys += prunedPaper.removedKeys;
  reclaimedBytes += prunedPaper.reclaimedBytes;

  try {
    // 2. If IndexedDB is confirmed active, drop any stale legacy CodeLab giant keys
    if (purgeLegacyCodeLabIfIdb && isCodeLabIdbActive()) {
      for (const legacyKey of [
        LEGACY_CODELAB_COLLECTION_KEY,
        LEGACY_CODELAB_LOGIC_GRAPH_KEY,
      ]) {
        const raw = localStorage.getItem(legacyKey);
        if (raw !== null) {
          localStorage.removeItem(legacyKey);
          removedKeys += 1;
          reclaimedBytes += (raw.length + legacyKey.length) * 2;
        }
      }
    }

    // 3. Optionally prune orphaned standalone-window CodeLab drafts (never current window's)
    if (pruneOrphanedWindowDrafts && typeof localStorage.length === 'number') {
      let currentWindowId = '';
      try {
        currentWindowId =
          typeof sessionStorage !== 'undefined'
            ? (sessionStorage.getItem('seamind:codelab-window-id:v1') ?? '')
            : '';
      } catch {
        currentWindowId = '';
      }
      const orphanDraftKeys: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key =
          typeof localStorage.key === 'function' ? localStorage.key(i) : null;
        if (!key || !isCodeLabDraftStorageKey(key)) continue;
        if (
          key.includes(':window-') &&
          (!currentWindowId || !key.includes(`:${currentWindowId}:`))
        ) {
          orphanDraftKeys.push(key);
        }
      }
      for (const key of orphanDraftKeys) {
        const raw = localStorage.getItem(key);
        localStorage.removeItem(key);
        removedKeys += 1;
        reclaimedBytes += ((raw?.length ?? 0) + key.length) * 2;
      }
    }
  } catch {
    // Non-fatal cleanup failure.
  }

  return { removedKeys, reclaimedBytes };
}

/**
 * Non-blocking startup hygiene: prunes bounded selection caches and migrates
 * any previously double-written EPUB chapter translations out of localStorage
 * once verified in the native Tauri backend.
 */
export async function runBackgroundStorageHygiene(): Promise<void> {
  try {
    reclaimRebuildableLocalStorage({
      keepSelectionCache: 80,
      pruneOrphanedWindowDrafts: true,
      purgeLegacyCodeLabIfIdb: true,
    });
    await migrateAndPurgeRedundantEpubTranslations();
  } catch {
    // Background hygiene must never disrupt startup.
  }
}
