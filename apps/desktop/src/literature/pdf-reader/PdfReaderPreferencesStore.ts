/**
 * OOP Persistence Repository for PDF Reader Preferences & Bookmarks.
 *
 * Encapsulates storage key derivation, defensive JSON parsing, and clean
 * mutation semantics behind a cohesive class boundary with injectable storage (DIP).
 */

import {
  bookmarkKey,
  preferenceKey,
  readBookmarks,
  readPreferences,
  type PaperBookmark,
  type ReaderPreferences,
} from '../paper-pdf-layout';

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export class PdfReaderPreferencesStore {
  private readonly storage: KeyValueStorage | null;

  constructor(
    private readonly readerId: string,
    private readonly pdfSha256: string,
    storage?: KeyValueStorage | null,
  ) {
    this.storage =
      storage !== undefined
        ? storage
        : typeof localStorage !== 'undefined'
          ? localStorage
          : null;
  }

  loadPreferences(): ReaderPreferences {
    if (!this.storage) {
      return readPreferences(this.readerId, this.pdfSha256);
    }
    try {
      const raw = this.storage.getItem(
        preferenceKey(this.readerId, this.pdfSha256),
      );
      if (!raw) return readPreferences(this.readerId, this.pdfSha256);
      const parsed = JSON.parse(raw) as Partial<ReaderPreferences>;
      const defaults = readPreferences(this.readerId, this.pdfSha256);
      return {
        mode: parsed.mode ?? defaults.mode,
        zoomMode: parsed.zoomMode ?? defaults.zoomMode,
        sidebarOpen:
          typeof parsed.sidebarOpen === 'boolean'
            ? parsed.sidebarOpen
            : defaults.sidebarOpen,
        sidebarTab: parsed.sidebarTab ?? defaults.sidebarTab,
      };
    } catch {
      return readPreferences(this.readerId, this.pdfSha256);
    }
  }

  savePreferences(prefs: ReaderPreferences): void {
    try {
      this.storage?.setItem(
        preferenceKey(this.readerId, this.pdfSha256),
        JSON.stringify(prefs),
      );
    } catch {
      // Ignore quota / private-mode storage errors
    }
  }

  loadBookmarks(): PaperBookmark[] {
    if (!this.storage) {
      return readBookmarks(this.readerId, this.pdfSha256);
    }
    try {
      const raw = this.storage.getItem(
        bookmarkKey(this.readerId, this.pdfSha256),
      );
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as PaperBookmark[]) : [];
    } catch {
      return [];
    }
  }

  saveBookmarks(bookmarks: readonly PaperBookmark[]): void {
    try {
      this.storage?.setItem(
        bookmarkKey(this.readerId, this.pdfSha256),
        JSON.stringify(bookmarks),
      );
    } catch {
      // Ignore storage errors
    }
  }

  toggleBookmark(
    current: readonly PaperBookmark[],
    pageNumber: number,
  ): PaperBookmark[] {
    const exists = current.some((b) => b.pageNumber === pageNumber);
    const next = exists
      ? current.filter((b) => b.pageNumber !== pageNumber)
      : [
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            pageNumber,
            label: `第 ${pageNumber} 页`,
            createdAt: Date.now(),
          },
          ...current,
        ];
    this.saveBookmarks(next);
    return next;
  }
}
