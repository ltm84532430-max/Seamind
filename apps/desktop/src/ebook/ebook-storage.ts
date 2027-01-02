import type { EpubBookDocument, PdfBookDocument } from '../library/library';
import {
  findCachedEpubCoverByEncodedBookKey,
  getCachedEpubCover,
  isEpubCoverIdbActive,
  rebindCachedEpubCover,
  saveCachedEpubCover,
} from './epub-cover-store.ts';

export interface EpubBookMetadata {
  title: string;
  author: string;
  manualCategory?: string;
  coverDataUrl?: string;
  progress: number;
  lastReadAt: number;
  currentChapterHref?: string;
  currentChapterLabel?: string;
  currentChapterIndex?: number;
  chapterCount?: number;
}

export interface EpubReadingActivity {
  furthestProgress: number;
  estimatedTotalWords: number | null;
  dailyWords: Record<string, number>;
  dailySeconds?: Record<string, number>;
  pendingProgress: Record<string, number>;
  wordCountUnavailable: boolean;
}

export const EBOOK_READING_ACTIVITY_EVENT =
  'seamind:ebook-reading-activity-changed';

export type ReadingPlanUnit = 'chapter' | 'page';

export interface EpubReadingPlan {
  unit?: ReadingPlanUnit;
  targetChapters: number;
  dueDate: string;
  startPending: boolean;
  startChapterIndex: number;
  startChapterHref: string;
  startChapterLabel: string;
  furthestChapterIndex: number;
  chapterCount: number;
  reachedBookEnd: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface EpubBookmark {
  cfi: string;
  label: string;
  fraction: number;
  createdAt: number;
}

export type EpubAnnotationStyle = 'highlight' | 'underline' | 'squiggly';

export interface EpubAnnotation {
  id: string;
  cfi: string;
  sectionIndex: number;
  text: string;
  note: string;
  aiAnalysis?: string;
  color: string;
  style: EpubAnnotationStyle;
  label: string;
  fraction: number;
  createdAt: number;
  updatedAt: number;
}

const PROGRESS_PREFIX = 'seamind:epub-progress:v1:';
const SETTINGS_PREFIX = 'seamind:epub-settings:v1:';
const METADATA_PREFIX = 'seamind:epub-metadata:v1:';
const BOOKMARK_PREFIX = 'seamind:epub-bookmarks:v1:';
const ANNOTATION_PREFIX = 'seamind:epub-annotations:v1:';
const READING_ACTIVITY_PREFIX = 'seamind:epub-reading-activity:v1:';
const READING_PLAN_PREFIX = 'seamind:epub-reading-plan:v1:';
const REBIND_MARKER_PREFIX = 'seamind:epub-rebind:v1:';

/** Records copied when the current filename has no saved value of its own. */
const REBIND_EMPTY_PREFIXES = [
  PROGRESS_PREFIX,
  SETTINGS_PREFIX,
  METADATA_PREFIX,
  BOOKMARK_PREFIX,
  ANNOTATION_PREFIX,
  READING_ACTIVITY_PREFIX,
  READING_PLAN_PREFIX,
];

function suffix(progressKey: string) {
  return encodeURIComponent(progressKey);
}

function parseLibraryProgressIdentity(
  progressKey: string,
): { prefix: string; fileSize: string; updatedAt: string } | null {
  const match = /^(library(?:-pdf)?):.+:(\d+):(\d+)$/.exec(progressKey);
  if (!match) return null;
  return { prefix: match[1], fileSize: match[2], updatedAt: match[3] };
}

/** Same EPUB or PDF bytes. A rename keeps the size and modification time. */
export function sameEpubProgressFile(left: string, right: string): boolean {
  if (left === right) return true;
  const leftIdentity = parseLibraryProgressIdentity(left);
  const rightIdentity = parseLibraryProgressIdentity(right);
  return Boolean(
    leftIdentity &&
    rightIdentity &&
    leftIdentity.prefix === rightIdentity.prefix &&
    leftIdentity.fileSize === rightIdentity.fileSize &&
    leftIdentity.updatedAt === rightIdentity.updatedAt,
  );
}

function progressKeyFromStorageKey(storageKey: string): string | null {
  for (const prefix of REBIND_EMPTY_PREFIXES) {
    if (!storageKey.startsWith(prefix)) continue;
    try {
      return decodeURIComponent(storageKey.slice(prefix.length));
    } catch {
      return null;
    }
  }
  return null;
}

function storedIsEmpty(prefix: string, progressKey: string): boolean {
  const raw = localStorage.getItem(`${prefix}${suffix(progressKey)}`);
  return raw == null || raw === '' || raw === '[]';
}

function metadataProgress(raw: string | null): number {
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(raw) as { progress?: unknown };
    return typeof parsed.progress === 'number' &&
      Number.isFinite(parsed.progress)
      ? parsed.progress
      : 0;
  } catch {
    return 0;
  }
}

/**
 * A renamed EPUB keeps its size and modification time, so notes saved under
 * the old filename still belong to it. Copy those notes onto the current
 * filename once. An empty list written after the rename does not count as
 * saved notes. Existing notes on the current filename stay in place.
 */
export function rebindRenamedEpubProgress(progressKey: string): void {
  if (typeof localStorage === 'undefined') return;
  if (!parseLibraryProgressIdentity(progressKey)) return;
  const marker = `${REBIND_MARKER_PREFIX}${suffix(progressKey)}`;
  try {
    if (localStorage.getItem(marker) === '1') return;
  } catch {
    return;
  }
  const current = parseLibraryProgressIdentity(progressKey);
  if (!current) return;
  const legacyKeys = new Set<string>();
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const storageKey = localStorage.key(index);
      if (!storageKey) continue;
      const storedProgress = progressKeyFromStorageKey(storageKey);
      if (!storedProgress || storedProgress === progressKey) continue;
      if (sameEpubProgressFile(progressKey, storedProgress)) {
        legacyKeys.add(storedProgress);
      }
    }
    const copied = new Map<string, Set<string>>();
    for (const prefix of REBIND_EMPTY_PREFIXES) {
      if (!storedIsEmpty(prefix, progressKey)) continue;
      let best: { key: string; value: string } | null = null;
      for (const legacy of legacyKeys) {
        const value = localStorage.getItem(`${prefix}${suffix(legacy)}`);
        if (value == null || value === '' || value === '[]') continue;
        if (!best || value.length > best.value.length) {
          best = { key: legacy, value };
        }
      }
      if (!best) continue;
      localStorage.setItem(`${prefix}${suffix(progressKey)}`, best.value);
      if (prefix === METADATA_PREFIX) {
        rebindCachedEpubCover(
          `${METADATA_PREFIX}${suffix(best.key)}`,
          `${METADATA_PREFIX}${suffix(progressKey)}`,
        );
      }
      const prefixes = copied.get(best.key) ?? new Set<string>();
      prefixes.add(prefix);
      copied.set(best.key, prefixes);
    }
    const currentMeta = localStorage.getItem(
      `${METADATA_PREFIX}${suffix(progressKey)}`,
    );
    const currentProgress = metadataProgress(currentMeta);
    let richer: { key: string; progress: number; meta: string } | null = null;
    for (const legacy of legacyKeys) {
      const meta = localStorage.getItem(`${METADATA_PREFIX}${suffix(legacy)}`);
      const progress = metadataProgress(meta);
      if (!meta || progress <= currentProgress + 0.01) continue;
      if (!richer || progress > richer.progress) {
        richer = { key: legacy, progress, meta };
      }
    }
    if (richer) {
      localStorage.setItem(
        `${METADATA_PREFIX}${suffix(progressKey)}`,
        richer.meta,
      );
      rebindCachedEpubCover(
        `${METADATA_PREFIX}${suffix(richer.key)}`,
        `${METADATA_PREFIX}${suffix(progressKey)}`,
      );
      const legacyLocation = localStorage.getItem(
        `${PROGRESS_PREFIX}${suffix(richer.key)}`,
      );
      if (legacyLocation) {
        localStorage.setItem(
          `${PROGRESS_PREFIX}${suffix(progressKey)}`,
          legacyLocation,
        );
        const prefixes = copied.get(richer.key) ?? new Set<string>();
        prefixes.add(PROGRESS_PREFIX);
        copied.set(richer.key, prefixes);
      }
      const prefixes = copied.get(richer.key) ?? new Set<string>();
      prefixes.add(METADATA_PREFIX);
      copied.set(richer.key, prefixes);
    }
    for (const [legacy, prefixes] of copied) {
      for (const prefix of prefixes) {
        localStorage.removeItem(`${prefix}${suffix(legacy)}`);
      }
    }
    localStorage.setItem(marker, '1');
  } catch {
    // Leave the marker unset so the next open can retry a partial copy.
  }
}

export function epubProgressKey(book: EpubBookDocument) {
  return `library:${book.relativePath}:${book.fileSize}:${book.updatedAt}`;
}

export function pdfProgressKey(book: PdfBookDocument) {
  return `library-pdf:${book.relativePath}:${book.fileSize}:${book.updatedAt}`;
}

/** Stable within a library when the library root moves; file changes are tracked by epubProgressKey. */
export function epubBookIdentity(relativePath: string) {
  return relativePath
    .normalize('NFC')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .toLocaleLowerCase('en-US');
}

/**
 * The task may still name the file from before a rename. Match the path
 * first, then the one book that still has the same size and modification time.
 */
export function findLibraryEpubForTask<
  T extends Pick<EpubBookDocument, 'relativePath' | 'fileSize' | 'updatedAt'>,
>(
  books: readonly T[],
  resource: {
    bookId?: string | null;
    relativePath?: string | null;
    progressKey?: string | null;
  },
): T | undefined {
  const pathIdentity = resource.relativePath
    ? epubBookIdentity(resource.relativePath)
    : '';
  const byIdentity = books.find(
    (item) =>
      (resource.bookId &&
        epubBookIdentity(item.relativePath) === resource.bookId) ||
      (pathIdentity && epubBookIdentity(item.relativePath) === pathIdentity) ||
      (resource.relativePath != null &&
        item.relativePath === resource.relativePath),
  );
  if (byIdentity) return byIdentity;
  if (!resource.progressKey) return undefined;
  const matches = books.filter((item) =>
    sameEpubProgressFile(
      `library:${item.relativePath}:${item.fileSize}:${item.updatedAt}`,
      resource.progressKey ?? '',
    ),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

export function loadEpubBookMetadata(
  progressKey: string,
): EpubBookMetadata | null {
  rebindRenamedEpubProgress(progressKey);
  try {
    const storageKey = `${METADATA_PREFIX}${suffix(progressKey)}`;
    const parsed: unknown = JSON.parse(
      localStorage.getItem(storageKey) ?? 'null',
    );
    if (!parsed || typeof parsed !== 'object') return null;
    const value = parsed as Partial<EpubBookMetadata>;
    const cachedCover = getCachedEpubCover(storageKey);
    const resolvedCover =
      cachedCover ??
      (typeof value.coverDataUrl === 'string' &&
      value.coverDataUrl.startsWith('data:image/')
        ? value.coverDataUrl
        : undefined);
    return {
      title: typeof value.title === 'string' ? value.title : '',
      author: typeof value.author === 'string' ? value.author : '',
      ...(typeof value.manualCategory === 'string' &&
      value.manualCategory.trim()
        ? { manualCategory: value.manualCategory.trim() }
        : {}),
      ...(resolvedCover ? { coverDataUrl: resolvedCover } : {}),
      progress:
        typeof value.progress === 'number' && Number.isFinite(value.progress)
          ? Math.max(0, Math.min(1, value.progress))
          : 0,
      lastReadAt:
        typeof value.lastReadAt === 'number' &&
        Number.isFinite(value.lastReadAt)
          ? value.lastReadAt
          : 0,
      ...(typeof value.currentChapterHref === 'string'
        ? { currentChapterHref: value.currentChapterHref }
        : {}),
      ...(typeof value.currentChapterLabel === 'string'
        ? { currentChapterLabel: value.currentChapterLabel }
        : {}),
      ...(typeof value.currentChapterIndex === 'number' &&
      Number.isFinite(value.currentChapterIndex)
        ? {
            currentChapterIndex: Math.max(
              0,
              Math.floor(value.currentChapterIndex),
            ),
          }
        : {}),
      ...(typeof value.chapterCount === 'number' &&
      Number.isFinite(value.chapterCount)
        ? { chapterCount: Math.max(0, Math.floor(value.chapterCount)) }
        : {}),
    };
  } catch {
    return null;
  }
}

export function findStoredCoverByBookKey(bookKey: string): string | null {
  if (!bookKey) {
    return null;
  }
  const encodedTarget = encodeURIComponent(`library:${bookKey}:`);
  const cachedCover = findCachedEpubCoverByEncodedBookKey(encodedTarget);
  if (cachedCover) {
    return cachedCover;
  }
  try {
    if (typeof localStorage === 'undefined') {
      return null;
    }
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (
        key &&
        key.startsWith(METADATA_PREFIX) &&
        key.includes(encodedTarget)
      ) {
        const item = localStorage.getItem(key);
        if (item) {
          const parsed = JSON.parse(item) as { coverDataUrl?: unknown };
          if (
            typeof parsed?.coverDataUrl === 'string' &&
            parsed.coverDataUrl.startsWith('data:image/')
          ) {
            return parsed.coverDataUrl;
          }
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function saveEpubBookMetadata(
  progressKey: string,
  update: Partial<EpubBookMetadata>,
) {
  const previous = loadEpubBookMetadata(progressKey);
  const manualCategory = update.manualCategory ?? previous?.manualCategory;
  const next: EpubBookMetadata = {
    title: update.title ?? previous?.title ?? '',
    author: update.author ?? previous?.author ?? '',
    ...(manualCategory?.trim()
      ? { manualCategory: manualCategory.trim() }
      : {}),
    ...((update.coverDataUrl ?? previous?.coverDataUrl)
      ? { coverDataUrl: update.coverDataUrl ?? previous?.coverDataUrl }
      : {}),
    progress: update.progress ?? previous?.progress ?? 0,
    lastReadAt: update.lastReadAt ?? previous?.lastReadAt ?? 0,
    ...((update.currentChapterHref ?? previous?.currentChapterHref)
      ? {
          currentChapterHref:
            update.currentChapterHref ?? previous?.currentChapterHref,
        }
      : {}),
    ...((update.currentChapterLabel ?? previous?.currentChapterLabel)
      ? {
          currentChapterLabel:
            update.currentChapterLabel ?? previous?.currentChapterLabel,
        }
      : {}),
    ...((update.currentChapterIndex ?? previous?.currentChapterIndex) !==
    undefined
      ? {
          currentChapterIndex:
            update.currentChapterIndex ?? previous?.currentChapterIndex,
        }
      : {}),
    ...((update.chapterCount ?? previous?.chapterCount) !== undefined
      ? { chapterCount: update.chapterCount ?? previous?.chapterCount }
      : {}),
  };
  const key = `${METADATA_PREFIX}${suffix(progressKey)}`;
  if (isEpubCoverIdbActive() && next.coverDataUrl) {
    saveCachedEpubCover(key, next.coverDataUrl);
    const lightweight: Partial<EpubBookMetadata> = { ...next };
    delete lightweight.coverDataUrl;
    try {
      localStorage.setItem(key, JSON.stringify(lightweight));
      return true;
    } catch {
      return false;
    }
  }
  try {
    localStorage.setItem(key, JSON.stringify(next));
    return true;
  } catch {
    if (!next.coverDataUrl) return false;
    try {
      const withoutCover: Omit<EpubBookMetadata, 'coverDataUrl'> = {
        title: next.title,
        author: next.author,
        ...(next.manualCategory ? { manualCategory: next.manualCategory } : {}),
        progress: next.progress,
        lastReadAt: next.lastReadAt,
        ...(next.currentChapterHref
          ? { currentChapterHref: next.currentChapterHref }
          : {}),
        ...(next.currentChapterLabel
          ? { currentChapterLabel: next.currentChapterLabel }
          : {}),
        ...(next.currentChapterIndex !== undefined
          ? { currentChapterIndex: next.currentChapterIndex }
          : {}),
        ...(next.chapterCount !== undefined
          ? { chapterCount: next.chapterCount }
          : {}),
      };
      localStorage.setItem(key, JSON.stringify(withoutCover));
      return false;
    } catch {
      return false;
    }
  }
}

export function loadEpubBookmarks(progressKey: string): EpubBookmark[] {
  rebindRenamedEpubProgress(progressKey);
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(`${BOOKMARK_PREFIX}${suffix(progressKey)}`) ?? '[]',
    );
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (value): value is EpubBookmark =>
        Boolean(value) &&
        typeof value === 'object' &&
        typeof value.cfi === 'string' &&
        typeof value.label === 'string' &&
        typeof value.fraction === 'number' &&
        Number.isFinite(value.fraction) &&
        typeof value.createdAt === 'number' &&
        Number.isFinite(value.createdAt),
    );
  } catch {
    return [];
  }
}

export function saveEpubBookmarks(
  progressKey: string,
  bookmarks: EpubBookmark[],
) {
  try {
    localStorage.setItem(
      `${BOOKMARK_PREFIX}${suffix(progressKey)}`,
      JSON.stringify(bookmarks),
    );
  } catch {
    // Keep the current session usable when browser storage is unavailable.
  }
}

export function loadEpubAnnotations(progressKey: string): EpubAnnotation[] {
  rebindRenamedEpubProgress(progressKey);
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(`${ANNOTATION_PREFIX}${suffix(progressKey)}`) ??
        '[]',
    );
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (value): value is EpubAnnotation =>
          Boolean(value) &&
          typeof value === 'object' &&
          typeof value.id === 'string' &&
          typeof value.cfi === 'string' &&
          typeof value.sectionIndex === 'number' &&
          Number.isFinite(value.sectionIndex) &&
          typeof value.text === 'string' &&
          typeof value.note === 'string' &&
          typeof value.color === 'string' &&
          typeof value.label === 'string' &&
          typeof value.fraction === 'number' &&
          Number.isFinite(value.fraction) &&
          typeof value.createdAt === 'number' &&
          Number.isFinite(value.createdAt) &&
          typeof value.updatedAt === 'number' &&
          Number.isFinite(value.updatedAt),
      )
      .map((annotation): EpubAnnotation => {
        const style: EpubAnnotationStyle =
          annotation.style === 'underline' || annotation.style === 'squiggly'
            ? annotation.style
            : 'highlight';
        const aiAnalysis =
          typeof annotation.aiAnalysis === 'string'
            ? annotation.aiAnalysis.trim().slice(0, 800)
            : '';
        return {
          ...annotation,
          style,
          ...(aiAnalysis ? { aiAnalysis } : {}),
        };
      })
      .slice(0, 500);
  } catch {
    return [];
  }
}

export function saveEpubAnnotations(
  progressKey: string,
  annotations: EpubAnnotation[],
) {
  try {
    localStorage.setItem(
      `${ANNOTATION_PREFIX}${suffix(progressKey)}`,
      JSON.stringify(annotations),
    );
  } catch {
    // Keep the current session usable when browser storage is unavailable.
  }
}

export function clearEpubReaderData(progressKey: string) {
  const key = suffix(progressKey);
  try {
    localStorage.removeItem(`${PROGRESS_PREFIX}${key}`);
    localStorage.removeItem(`${SETTINGS_PREFIX}${key}`);
    localStorage.removeItem(`${METADATA_PREFIX}${key}`);
    localStorage.removeItem(`${BOOKMARK_PREFIX}${key}`);
    localStorage.removeItem(`${ANNOTATION_PREFIX}${key}`);
    localStorage.removeItem(`${READING_ACTIVITY_PREFIX}${key}`);
    localStorage.removeItem(`${READING_PLAN_PREFIX}${key}`);
    localStorage.removeItem(`${REBIND_MARKER_PREFIX}${key}`);
  } catch {
    // The EPUB file deletion remains successful if browser storage is unavailable.
  }
}

function clampProgress(progress: number) {
  return Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
}

function localDateKey(timestamp = Date.now()) {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function readActivity(progressKey: string): EpubReadingActivity | null {
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(
        `${READING_ACTIVITY_PREFIX}${suffix(progressKey)}`,
      ) ?? 'null',
    );
    if (!parsed || typeof parsed !== 'object') return null;
    const value = parsed as Partial<EpubReadingActivity>;
    const dailyWords: Record<string, number> = {};
    if (value.dailyWords && typeof value.dailyWords === 'object') {
      for (const [date, words] of Object.entries(value.dailyWords)) {
        if (
          /^\d{4}-\d{2}-\d{2}$/.test(date) &&
          typeof words === 'number' &&
          Number.isFinite(words) &&
          words > 0
        ) {
          dailyWords[date] = Math.round(words);
        }
      }
    }
    const dailySeconds: Record<string, number> = {};
    if (value.dailySeconds && typeof value.dailySeconds === 'object') {
      for (const [date, seconds] of Object.entries(value.dailySeconds)) {
        if (
          /^\d{4}-\d{2}-\d{2}$/.test(date) &&
          typeof seconds === 'number' &&
          Number.isFinite(seconds) &&
          seconds > 0
        ) {
          dailySeconds[date] = Math.round(seconds);
        }
      }
    }
    const pendingProgress: Record<string, number> = {};
    if (value.pendingProgress && typeof value.pendingProgress === 'object') {
      for (const [date, progress] of Object.entries(value.pendingProgress)) {
        if (
          /^\d{4}-\d{2}-\d{2}$/.test(date) &&
          typeof progress === 'number' &&
          Number.isFinite(progress) &&
          progress > 0
        ) {
          pendingProgress[date] = progress;
        }
      }
    }
    return {
      furthestProgress: clampProgress(
        typeof value.furthestProgress === 'number' ? value.furthestProgress : 0,
      ),
      estimatedTotalWords:
        typeof value.estimatedTotalWords === 'number' &&
        Number.isFinite(value.estimatedTotalWords)
          ? Math.max(0, Math.floor(value.estimatedTotalWords))
          : null,
      dailyWords,
      dailySeconds,
      pendingProgress,
      wordCountUnavailable: value.wordCountUnavailable === true,
    };
  } catch {
    return null;
  }
}

function saveActivity(progressKey: string, activity: EpubReadingActivity) {
  try {
    localStorage.setItem(
      `${READING_ACTIVITY_PREFIX}${suffix(progressKey)}`,
      JSON.stringify(activity),
    );
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(EBOOK_READING_ACTIVITY_EVENT));
    }
  } catch {
    // Reading remains available when local storage is full or disabled.
  }
}

export function loadEpubReadingActivity(
  progressKey: string,
): EpubReadingActivity | null {
  rebindRenamedEpubProgress(progressKey);
  return readActivity(progressKey);
}

export function recordEpubReadingDuration(
  progressKey: string,
  deltaSeconds: number,
  dateKey?: string,
): EpubReadingActivity {
  const safeDelta = Math.max(
    0,
    Math.min(600, Math.round(Number.isFinite(deltaSeconds) ? deltaSeconds : 0)),
  );
  const activity = readActivity(progressKey) ?? {
    furthestProgress: 0,
    estimatedTotalWords: null,
    dailyWords: {},
    dailySeconds: {},
    pendingProgress: {},
    wordCountUnavailable: false,
  };
  if (safeDelta <= 0) {
    return activity;
  }
  const date =
    dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : localDateKey();
  const nextDailySeconds = { ...(activity.dailySeconds ?? {}) };
  nextDailySeconds[date] = (nextDailySeconds[date] ?? 0) + safeDelta;
  const next: EpubReadingActivity = {
    ...activity,
    dailySeconds: nextDailySeconds,
  };
  saveActivity(progressKey, next);
  return next;
}

export function recordEpubReadingProgress(
  progressKey: string,
  progress: number,
  baselineProgress: number,
) {
  const current = clampProgress(progress);
  const activity = readActivity(progressKey) ?? {
    furthestProgress: clampProgress(baselineProgress),
    estimatedTotalWords: null,
    dailyWords: {},
    pendingProgress: {},
    wordCountUnavailable: false,
  };
  const delta = current - activity.furthestProgress;
  if (delta <= 0) {
    saveActivity(progressKey, activity);
    return activity;
  }

  activity.furthestProgress = current;
  const date = localDateKey();
  if (activity.estimatedTotalWords === null) {
    activity.pendingProgress[date] =
      (activity.pendingProgress[date] ?? 0) + delta;
  } else if (activity.estimatedTotalWords > 0) {
    activity.dailyWords[date] =
      (activity.dailyWords[date] ?? 0) +
      Math.max(1, Math.round(delta * activity.estimatedTotalWords));
  }
  saveActivity(progressKey, activity);
  return activity;
}

export function saveEpubReadingWordEstimate(
  progressKey: string,
  totalWords: number,
  baselineProgress: number,
) {
  const activity = readActivity(progressKey) ?? {
    furthestProgress: clampProgress(baselineProgress),
    estimatedTotalWords: null,
    dailyWords: {},
    pendingProgress: {},
    wordCountUnavailable: false,
  };
  const estimate = Math.max(0, Math.floor(totalWords));
  activity.estimatedTotalWords = estimate;
  activity.wordCountUnavailable = estimate === 0;
  if (estimate > 0) {
    for (const [date, delta] of Object.entries(activity.pendingProgress)) {
      const words = Math.round(delta * estimate);
      if (words > 0) {
        activity.dailyWords[date] = (activity.dailyWords[date] ?? 0) + words;
      }
    }
  }
  activity.pendingProgress = {};
  saveActivity(progressKey, activity);
  return activity;
}

export function clearReadingActivityForDate(
  date: string,
  progressKeys?: string[],
): number {
  let clearedCount = 0;
  try {
    const keys = new Set<string>();
    if (progressKeys) {
      for (const pk of progressKeys) {
        keys.add(`${READING_ACTIVITY_PREFIX}${suffix(pk)}`);
      }
    }
    for (let i = 0; i < localStorage.length; i++) {
      const storageKey = localStorage.key(i);
      if (storageKey?.startsWith(READING_ACTIVITY_PREFIX)) {
        keys.add(storageKey);
      }
    }

    for (const storageKey of keys) {
      try {
        const raw = localStorage.getItem(storageKey);
        if (!raw) continue;
        const activity = JSON.parse(raw) as Partial<EpubReadingActivity>;
        if (activity && typeof activity === 'object') {
          let modified = false;
          if (activity.dailyWords && date in activity.dailyWords) {
            delete activity.dailyWords[date];
            modified = true;
          }
          if (activity.dailySeconds && date in activity.dailySeconds) {
            delete activity.dailySeconds[date];
            modified = true;
          }
          if (activity.pendingProgress && date in activity.pendingProgress) {
            delete activity.pendingProgress[date];
            modified = true;
          }
          if (modified) {
            localStorage.setItem(storageKey, JSON.stringify(activity));
            clearedCount++;
          }
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
  return clearedCount;
}

export function clearAllReadingActivity(progressKeys?: string[]): number {
  let clearedCount = 0;
  try {
    const keys = new Set<string>();
    if (progressKeys) {
      for (const pk of progressKeys) {
        keys.add(`${READING_ACTIVITY_PREFIX}${suffix(pk)}`);
      }
    }
    for (let i = 0; i < localStorage.length; i++) {
      const storageKey = localStorage.key(i);
      if (storageKey?.startsWith(READING_ACTIVITY_PREFIX)) {
        keys.add(storageKey);
      }
    }

    for (const storageKey of keys) {
      try {
        const raw = localStorage.getItem(storageKey);
        if (!raw) continue;
        const activity = JSON.parse(raw) as Partial<EpubReadingActivity>;
        if (activity && typeof activity === 'object') {
          activity.dailyWords = {};
          activity.dailySeconds = {};
          activity.pendingProgress = {};
          localStorage.setItem(storageKey, JSON.stringify(activity));
          clearedCount++;
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
  return clearedCount;
}

export function loadEpubReadingPlan(
  progressKey: string,
): EpubReadingPlan | null {
  rebindRenamedEpubProgress(progressKey);
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(`${READING_PLAN_PREFIX}${suffix(progressKey)}`) ??
        'null',
    );
    if (!parsed || typeof parsed !== 'object') return null;
    const value = parsed as Partial<EpubReadingPlan>;
    if (
      typeof value.targetChapters !== 'number' ||
      !Number.isFinite(value.targetChapters) ||
      typeof value.dueDate !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.dueDate)
    ) {
      return null;
    }
    return {
      unit: value.unit === 'page' ? 'page' : 'chapter',
      targetChapters: Math.max(1, Math.floor(value.targetChapters)),
      dueDate: value.dueDate,
      startPending: value.startPending === true,
      startChapterIndex:
        typeof value.startChapterIndex === 'number' &&
        Number.isFinite(value.startChapterIndex)
          ? Math.max(0, Math.floor(value.startChapterIndex))
          : 0,
      startChapterHref:
        typeof value.startChapterHref === 'string'
          ? value.startChapterHref
          : '',
      startChapterLabel:
        typeof value.startChapterLabel === 'string'
          ? value.startChapterLabel
          : '',
      furthestChapterIndex:
        typeof value.furthestChapterIndex === 'number' &&
        Number.isFinite(value.furthestChapterIndex)
          ? Math.max(0, Math.floor(value.furthestChapterIndex))
          : 0,
      chapterCount:
        typeof value.chapterCount === 'number' &&
        Number.isFinite(value.chapterCount)
          ? Math.max(0, Math.floor(value.chapterCount))
          : 0,
      reachedBookEnd: value.reachedBookEnd === true,
      createdAt:
        typeof value.createdAt === 'number' && Number.isFinite(value.createdAt)
          ? value.createdAt
          : Date.now(),
      updatedAt:
        typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt)
          ? value.updatedAt
          : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveEpubReadingPlan(
  progressKey: string,
  plan: EpubReadingPlan,
): boolean {
  try {
    localStorage.setItem(
      `${READING_PLAN_PREFIX}${suffix(progressKey)}`,
      JSON.stringify(plan),
    );
    return true;
  } catch {
    return false;
  }
}

export function deleteEpubReadingPlan(progressKey: string) {
  try {
    localStorage.removeItem(`${READING_PLAN_PREFIX}${suffix(progressKey)}`);
  } catch {
    // Ignore unavailable browser storage.
  }
}

export function recordEpubChapterProgress(
  progressKey: string,
  chapterIndex: number,
  chapterCount: number,
  progress: number,
  chapterHref = '',
  chapterLabel = '',
) {
  const plan = loadEpubReadingPlan(progressKey);
  if (!plan) return;
  const index = Math.max(0, Math.floor(chapterIndex));
  if (plan.startPending) {
    plan.startPending = false;
    plan.startChapterIndex = index;
    plan.startChapterHref = chapterHref;
    plan.startChapterLabel = chapterLabel || `第 ${index + 1} 章`;
    plan.furthestChapterIndex = index;
    plan.chapterCount = Math.max(plan.chapterCount, Math.floor(chapterCount));
    plan.updatedAt = Date.now();
    saveEpubReadingPlan(progressKey, plan);
    return;
  }
  plan.furthestChapterIndex = Math.max(plan.furthestChapterIndex, index);
  plan.chapterCount = Math.max(plan.chapterCount, Math.floor(chapterCount));
  plan.reachedBookEnd = plan.reachedBookEnd || progress >= 0.999;
  plan.updatedAt = Date.now();
  saveEpubReadingPlan(progressKey, plan);
}

export function recordPdfPageProgress(
  progressKey: string,
  pageNumber: number,
  pageCount: number,
) {
  const plan = loadEpubReadingPlan(progressKey);
  if (!plan) return;
  const safePageCount = Math.max(0, Math.floor(pageCount));
  const safePage = Math.max(1, Math.floor(pageNumber));
  const index = safePage - 1;
  const reachedEnd = safePageCount > 0 && safePage >= safePageCount;
  if (plan.startPending) {
    plan.unit = 'page';
    plan.startPending = false;
    plan.startChapterIndex = index;
    plan.startChapterHref = '';
    plan.startChapterLabel = `第 ${safePage} 页`;
    plan.furthestChapterIndex = index;
    plan.chapterCount = Math.max(plan.chapterCount, safePageCount);
    plan.reachedBookEnd = reachedEnd;
    plan.updatedAt = Date.now();
    saveEpubReadingPlan(progressKey, plan);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(EBOOK_READING_ACTIVITY_EVENT));
    }
    return;
  }
  const nextFurthest = Math.max(plan.furthestChapterIndex, index);
  const nextCount = Math.max(plan.chapterCount, safePageCount);
  const nextEnd = plan.reachedBookEnd || reachedEnd;
  if (
    plan.unit === 'page' &&
    nextFurthest === plan.furthestChapterIndex &&
    nextCount === plan.chapterCount &&
    nextEnd === plan.reachedBookEnd
  ) {
    return;
  }
  plan.unit = 'page';
  plan.furthestChapterIndex = nextFurthest;
  plan.chapterCount = nextCount;
  plan.reachedBookEnd = nextEnd;
  plan.updatedAt = Date.now();
  saveEpubReadingPlan(progressKey, plan);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EBOOK_READING_ACTIVITY_EVENT));
  }
}

export function getEpubReadingPlanCompleted(plan: EpubReadingPlan) {
  const passed = Math.max(
    0,
    plan.furthestChapterIndex - plan.startChapterIndex,
  );
  const completedAtEnd = plan.reachedBookEnd
    ? Math.max(0, plan.chapterCount - plan.startChapterIndex)
    : 0;
  return Math.min(plan.targetChapters, Math.max(passed, completedAtEnd));
}
