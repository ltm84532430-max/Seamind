import { useSyncExternalStore } from 'react';
import { normalizeGraphPath } from './knowledge-graph-index';

export const DOCUMENT_MEMOS_STORAGE_KEY = 'seamind.knowledge.doc-memos.v1';
export const SEAMIND_DOC_MEMOS_CHANGED_EVENT =
  'seamind:knowledge-doc-memos-changed';
export const SEAMIND_OPEN_DOC_MEMO_EVENT = 'seamind:knowledge-open-doc-memo';
const DOC_MEMOS_SYNC_CHANNEL = 'seamind.knowledge.doc-memos-sync.v1';

export interface DocumentMemoRecord {
  /** Normalized relativePath of the bound knowledge document */
  docPath: string;
  /** Cached document title for quick display */
  docTitle?: string;
  /** Raw Markdown + KaTeX reflection content */
  content: string;
  /** Non-whitespace character count; strictly > 0 for persisted memos */
  charCount: number;
  updatedAt: number;
}

export type DocumentMemoMap = ReadonlyMap<string, DocumentMemoRecord>;

/** Counts non-whitespace characters so blank/whitespace-only notes never show in the Star Graph. */
export function countMemoChars(content: string): number {
  return content.replace(/\s+/g, '').length;
}

export function normalizeMemoDocPath(
  docPath: string | null | undefined,
): string {
  if (!docPath) return '';
  return normalizeGraphPath(docPath) ?? docPath.replaceAll('\\', '/').trim();
}

let cachedSnapshot: DocumentMemoMap | null = null;
let isSyncingFromPeer = false;
const listeners = new Set<() => void>();
let globalListenersAttached = false;

function readRawFromStorage(): Map<string, DocumentMemoRecord> {
  const result = new Map<string, DocumentMemoRecord>();
  try {
    if (typeof localStorage === 'undefined') return result;
    const raw = localStorage.getItem(DOCUMENT_MEMOS_STORAGE_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return result;

    const entries = Array.isArray(parsed)
      ? parsed
      : Object.values(parsed as Record<string, unknown>);

    for (const item of entries) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Partial<DocumentMemoRecord>;
      const docPath = normalizeMemoDocPath(rec.docPath);
      const content = typeof rec.content === 'string' ? rec.content : '';
      const charCount = countMemoChars(content);
      if (!docPath || charCount <= 0) continue;
      result.set(docPath, {
        docPath,
        docTitle: typeof rec.docTitle === 'string' ? rec.docTitle : undefined,
        content,
        charCount,
        updatedAt:
          typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt)
            ? rec.updatedAt
            : Date.now(),
      });
    }
  } catch {
    // ignore storage errors
  }
  return result;
}

function writeMapToStorage(map: ReadonlyMap<string, DocumentMemoRecord>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const serialized = [...map.values()];
    localStorage.setItem(
      DOCUMENT_MEMOS_STORAGE_KEY,
      JSON.stringify(serialized),
    );
  } catch {
    // ignore storage quota errors
  }
}

function emitChanged(fromPeer = false): void {
  for (const listener of listeners) {
    listener();
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SEAMIND_DOC_MEMOS_CHANGED_EVENT));
    if (!fromPeer && typeof BroadcastChannel !== 'undefined') {
      try {
        const channel = new BroadcastChannel(DOC_MEMOS_SYNC_CHANNEL);
        channel.postMessage({ updatedAt: Date.now() });
        channel.close();
      } catch {
        // ignore broadcast failures
      }
    }
  }
}

function ensureGlobalSyncListeners(): void {
  if (globalListenersAttached || typeof window === 'undefined') return;
  globalListenersAttached = true;

  const reloadFromPeer = () => {
    isSyncingFromPeer = true;
    try {
      cachedSnapshot = readRawFromStorage();
      for (const listener of listeners) {
        listener();
      }
    } finally {
      isSyncingFromPeer = false;
    }
  };

  window.addEventListener('storage', (event) => {
    if (event.key === DOCUMENT_MEMOS_STORAGE_KEY) {
      reloadFromPeer();
    }
  });

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const channel = new BroadcastChannel(DOC_MEMOS_SYNC_CHANNEL);
      channel.onmessage = () => reloadFromPeer();
    } catch {
      // ignore broadcast failures
    }
  }
}

export function loadDocumentMemos(): DocumentMemoMap {
  if (!cachedSnapshot) {
    cachedSnapshot = readRawFromStorage();
  }
  return cachedSnapshot;
}

export function getDocumentMemo(
  docPath: string | null | undefined,
): DocumentMemoRecord | null {
  const key = normalizeMemoDocPath(docPath);
  if (!key) return null;
  return loadDocumentMemos().get(key) ?? null;
}

/**
 * Saves a reflection memo bound to `docPath`.
 * If `content` has zero non-whitespace characters, the memo is deleted so
 * empty memos never persist or appear in the Star Graph.
 */
export function saveDocumentMemo(
  docPath: string,
  content: string,
  docTitle?: string,
): DocumentMemoRecord | null {
  const key = normalizeMemoDocPath(docPath);
  if (!key) return null;

  const next = new Map(loadDocumentMemos());
  const charCount = countMemoChars(content);

  if (charCount <= 0) {
    if (!next.has(key)) return null;
    next.delete(key);
    cachedSnapshot = next;
    writeMapToStorage(next);
    emitChanged(isSyncingFromPeer);
    return null;
  }

  const prev = next.get(key);
  const record: DocumentMemoRecord = {
    docPath: key,
    docTitle: docTitle?.trim() || prev?.docTitle,
    content,
    charCount,
    updatedAt: Date.now(),
  };
  next.set(key, record);
  cachedSnapshot = next;
  writeMapToStorage(next);
  emitChanged(isSyncingFromPeer);
  return record;
}

export function deleteDocumentMemo(docPath: string): boolean {
  const key = normalizeMemoDocPath(docPath);
  if (!key) return false;
  const next = new Map(loadDocumentMemos());
  if (!next.has(key)) return false;
  next.delete(key);
  cachedSnapshot = next;
  writeMapToStorage(next);
  emitChanged(isSyncingFromPeer);
  return true;
}

export function migrateDocumentMemoPath(
  oldPath: string,
  newPath: string,
  newTitle?: string,
): boolean {
  const oldKey = normalizeMemoDocPath(oldPath);
  const newKey = normalizeMemoDocPath(newPath);
  if (!oldKey || !newKey || oldKey === newKey) return false;
  const next = new Map(loadDocumentMemos());
  const existing = next.get(oldKey);
  if (!existing) return false;
  next.delete(oldKey);
  next.set(newKey, {
    ...existing,
    docPath: newKey,
    docTitle: newTitle?.trim() || existing.docTitle,
    updatedAt: Date.now(),
  });
  cachedSnapshot = next;
  writeMapToStorage(next);
  emitChanged(isSyncingFromPeer);
  return true;
}

export function subscribeDocumentMemos(listener: () => void): () => void {
  ensureGlobalSyncListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDocumentMemos(): DocumentMemoMap {
  return useSyncExternalStore(
    subscribeDocumentMemos,
    loadDocumentMemos,
    loadDocumentMemos,
  );
}

export function useDocumentMemo(
  docPath: string | null | undefined,
): DocumentMemoRecord | null {
  const memos = useDocumentMemos();
  const key = normalizeMemoDocPath(docPath);
  return key ? (memos.get(key) ?? null) : null;
}

export function dispatchOpenDocumentMemo(docPath: string): void {
  const key = normalizeMemoDocPath(docPath);
  if (!key || typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(SEAMIND_OPEN_DOC_MEMO_EVENT, {
      detail: { docPath: key },
    }),
  );
}

export function resetDocumentMemosForTest(): void {
  cachedSnapshot = new Map();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(DOCUMENT_MEMOS_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}
