import { epubApi } from './epub-api';

export interface EpubParagraphTranslation {
  id: number;
  translation: string;
}

export interface EpubChapterTranslationRecord {
  schemaVersion: number;
  bookKey: string;
  sectionIndex: number;
  sectionHref?: string;
  chapterTitle?: string;
  translatedAt: number;
  model: string;
  paragraphs: EpubParagraphTranslation[];
}

export interface EpubChapterTranslationSummary {
  sectionIndex: number;
  sectionHref?: string;
  chapterTitle?: string;
  translatedAt: number;
  model: string;
  paragraphCount: number;
}

const LOCAL_STORAGE_PREFIX = 'seamind:epub-trans:v1:';

function getFallbackKey(bookKey: string, sectionIndex: number): string {
  return `${LOCAL_STORAGE_PREFIX}${encodeURIComponent(bookKey)}:${sectionIndex}`;
}

export async function getChapterTranslation(
  bookKey: string,
  sectionIndex: number,
): Promise<EpubChapterTranslationRecord | null> {
  const fallbackKey = getFallbackKey(bookKey, sectionIndex);
  try {
    const remote = await epubApi.getChapterTranslation({
      bookKey,
      sectionIndex,
    });
    if (remote) {
      // Backend already holds the durable copy — drop any redundant localStorage duplicate.
      try {
        localStorage.removeItem(fallbackKey);
      } catch {
        // Ignore cleanup errors.
      }
      return remote;
    }
  } catch {
    // Fall back to local storage if running in browser or backend unavailable
  }

  try {
    const raw = localStorage.getItem(fallbackKey);
    if (raw) {
      return JSON.parse(raw) as EpubChapterTranslationRecord;
    }
  } catch {
    // Ignore parse error
  }
  return null;
}

export async function saveChapterTranslation(input: {
  bookKey: string;
  sectionIndex: number;
  sectionHref?: string;
  chapterTitle?: string;
  model: string;
  paragraphs: EpubParagraphTranslation[];
}): Promise<EpubChapterTranslationRecord> {
  const fallbackKey = getFallbackKey(input.bookKey, input.sectionIndex);
  try {
    const saved = await epubApi.saveChapterTranslation({
      bookKey: input.bookKey,
      sectionIndex: input.sectionIndex,
      sectionHref: input.sectionHref ?? null,
      chapterTitle: input.chapterTitle ?? null,
      model: input.model,
      paragraphs: input.paragraphs,
    });
    // Native disk store succeeded — remove any legacy localStorage copy instead of double-storing.
    try {
      localStorage.removeItem(fallbackKey);
    } catch {
      // Ignore cleanup errors.
    }
    return saved;
  } catch (error) {
    // Fallback to local storage when Tauri backend is unavailable (e.g. browser preview)
    const fallback: EpubChapterTranslationRecord = {
      schemaVersion: 1,
      bookKey: input.bookKey,
      sectionIndex: input.sectionIndex,
      sectionHref: input.sectionHref,
      chapterTitle: input.chapterTitle,
      translatedAt: Date.now(),
      model: input.model,
      paragraphs: input.paragraphs,
    };
    try {
      localStorage.setItem(fallbackKey, JSON.stringify(fallback));
      return fallback;
    } catch {
      throw error instanceof Error ? error : new Error(String(error));
    }
  }
}

export async function deleteChapterTranslation(
  bookKey: string,
  sectionIndex: number,
): Promise<boolean> {
  try {
    localStorage.removeItem(getFallbackKey(bookKey, sectionIndex));
  } catch {
    // Ignore
  }
  try {
    return await epubApi.deleteChapterTranslation({ bookKey, sectionIndex });
  } catch {
    return true;
  }
}

export async function listBookTranslations(
  bookKey: string,
): Promise<EpubChapterTranslationSummary[]> {
  try {
    return await epubApi.listBookTranslations({ bookKey });
  } catch {
    // Search localStorage
    const summaries: EpubChapterTranslationSummary[] = [];
    const prefix = `${LOCAL_STORAGE_PREFIX}${encodeURIComponent(bookKey)}:`;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(prefix)) {
          const raw = localStorage.getItem(key);
          if (raw) {
            const item = JSON.parse(raw) as EpubChapterTranslationRecord;
            summaries.push({
              sectionIndex: item.sectionIndex,
              sectionHref: item.sectionHref,
              chapterTitle: item.chapterTitle,
              translatedAt: item.translatedAt,
              model: item.model,
              paragraphCount: item.paragraphs?.length ?? 0,
            });
          }
        }
      }
    } catch {
      // Ignore
    }
    summaries.sort((a, b) => a.sectionIndex - b.sectionIndex);
    return summaries;
  }
}

/**
 * Losslessly migrates any legacy `seamind:epub-trans:v1:*` chapter translations
 * from localStorage into the native Tauri backend and deletes each localStorage
 * key ONLY after verifying the native copy is durably stored.
 * In pure-browser mode (no Tauri backend), stops safely without deleting data.
 */
export async function migrateAndPurgeRedundantEpubTranslations(): Promise<{
  migrated: number;
  purged: number;
  reclaimedBytes: number;
}> {
  if (typeof localStorage === 'undefined') {
    return { migrated: 0, purged: 0, reclaimedBytes: 0 };
  }
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(LOCAL_STORAGE_PREFIX)) {
        keys.push(key);
      }
    }
  } catch {
    return { migrated: 0, purged: 0, reclaimedBytes: 0 };
  }
  if (keys.length === 0) {
    return { migrated: 0, purged: 0, reclaimedBytes: 0 };
  }

  let migrated = 0;
  let purged = 0;
  let reclaimedBytes = 0;

  for (const key of keys) {
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    let parsed: EpubChapterTranslationRecord | null = null;
    try {
      parsed = JSON.parse(raw) as EpubChapterTranslationRecord;
    } catch {
      // Corrupt entry — safe to drop.
      try {
        localStorage.removeItem(key);
        purged += 1;
        reclaimedBytes += raw.length * 2;
      } catch {
        // Ignore
      }
      continue;
    }
    if (
      !parsed ||
      typeof parsed.bookKey !== 'string' ||
      !Number.isSafeInteger(parsed.sectionIndex) ||
      !Array.isArray(parsed.paragraphs)
    ) {
      continue;
    }

    try {
      const remote = await epubApi.getChapterTranslation({
        bookKey: parsed.bookKey,
        sectionIndex: parsed.sectionIndex,
      });
      if (remote && (remote.translatedAt ?? 0) >= (parsed.translatedAt ?? 0)) {
        localStorage.removeItem(key);
        purged += 1;
        reclaimedBytes += raw.length * 2;
        continue;
      }
      await epubApi.saveChapterTranslation({
        bookKey: parsed.bookKey,
        sectionIndex: parsed.sectionIndex,
        sectionHref: parsed.sectionHref ?? null,
        chapterTitle: parsed.chapterTitle ?? null,
        model: parsed.model || 'migrated',
        paragraphs: parsed.paragraphs,
      });
      localStorage.removeItem(key);
      migrated += 1;
      reclaimedBytes += raw.length * 2;
    } catch {
      // Tauri backend unavailable (e.g. pure browser) — abort immediately, keep all local copies intact.
      break;
    }
  }

  return { migrated, purged, reclaimedBytes };
}
