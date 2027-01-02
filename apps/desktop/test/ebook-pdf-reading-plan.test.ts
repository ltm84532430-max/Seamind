import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deleteEpubReadingPlan,
  EBOOK_READING_ACTIVITY_EVENT,
  epubProgressKey,
  getEpubReadingPlanCompleted,
  loadEpubReadingPlan,
  pdfProgressKey,
  recordPdfPageProgress,
  sameEpubProgressFile,
  saveEpubReadingPlan,
} from '../src/ebook/ebook-storage';
import {
  getPdfBookSummary,
  savePdfBookProgress,
} from '../src/ebook/pdf-book-store';
import type { EpubBookDocument, PdfBookDocument } from '../src/library/library';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('PDF book reading plans & progress sync', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  const samplePdf: PdfBookDocument = {
    relativePath: 'books/python-handbook.pdf',
    title: 'Python背记手册',
    category: '计算机语言',
    fileSize: 4_820_112,
    updatedAt: 1_767_225_600,
  };

  it('uses isolated progress keys for PDFs and preserves renamed PDF plans without colliding with EPUBs', () => {
    const pdfKey = pdfProgressKey(samplePdf);
    const sameStatsEpub: EpubBookDocument = { ...samplePdf };
    const epubKey = epubProgressKey(sameStatsEpub);
    const renamedPdfKey = pdfProgressKey({
      ...samplePdf,
      relativePath: 'books/python-handbook-v2.pdf',
    });

    expect(pdfKey).not.toBe(epubKey);
    expect(sameEpubProgressFile(pdfKey, epubKey)).toBe(false);
    expect(sameEpubProgressFile(pdfKey, renamedPdfKey)).toBe(true);

    saveEpubReadingPlan(pdfKey, {
      unit: 'page',
      targetChapters: 30,
      dueDate: '2027-02-01',
      startPending: false,
      startChapterIndex: 0,
      startChapterHref: '',
      startChapterLabel: '第 1 页',
      furthestChapterIndex: 9,
      chapterCount: 120,
      reachedBookEnd: false,
      createdAt: 1000,
      updatedAt: 2000,
    });

    const rebound = loadEpubReadingPlan(renamedPdfKey);
    expect(rebound).not.toBeNull();
    expect(rebound?.unit).toBe('page');
    expect(rebound?.targetChapters).toBe(30);
    expect(rebound?.furthestChapterIndex).toBe(9);
  });

  it('tracks PDF page reading progress from any starting page and completes at target or EOF', () => {
    const key = pdfProgressKey(samplePdf);
    const eventSpy = vi.fn();
    if (typeof window !== 'undefined') {
      window.addEventListener(EBOOK_READING_ACTIVITY_EVENT, eventSpy);
    }

    // Create a plan starting from page 10 with a goal of 20 pages
    saveEpubReadingPlan(key, {
      unit: 'page',
      targetChapters: 20,
      dueDate: '2027-02-10',
      startPending: false,
      startChapterIndex: 9,
      startChapterHref: '',
      startChapterLabel: '第 10 页',
      furthestChapterIndex: 9,
      chapterCount: 80,
      reachedBookEnd: false,
      createdAt: 1000,
      updatedAt: 1000,
    });

    expect(getEpubReadingPlanCompleted(loadEpubReadingPlan(key)!)).toBe(0);

    // Advance to page 22 -> 12 pages progressed (22 - 10)
    recordPdfPageProgress(key, 22, 80);
    expect(getEpubReadingPlanCompleted(loadEpubReadingPlan(key)!)).toBe(12);

    // Flipping back to page 15 must never regress completed progress
    recordPdfPageProgress(key, 15, 80);
    expect(getEpubReadingPlanCompleted(loadEpubReadingPlan(key)!)).toBe(12);

    // Reaching page 30 hits target 20 pages
    recordPdfPageProgress(key, 30, 80);
    expect(getEpubReadingPlanCompleted(loadEpubReadingPlan(key)!)).toBe(20);

    // Short PDF finishing on last page counts the final page cleanly
    const shortPdfKey = pdfProgressKey({
      ...samplePdf,
      relativePath: 'books/short-guide.pdf',
      fileSize: 900_000,
    });
    saveEpubReadingPlan(shortPdfKey, {
      unit: 'page',
      targetChapters: 12,
      dueDate: '2027-02-10',
      startPending: false,
      startChapterIndex: 0,
      startChapterHref: '',
      startChapterLabel: '第 1 页',
      furthestChapterIndex: 0,
      chapterCount: 12,
      reachedBookEnd: false,
      createdAt: 1000,
      updatedAt: 1000,
    });
    recordPdfPageProgress(shortPdfKey, 12, 12);
    const completedShort = loadEpubReadingPlan(shortPdfKey)!;
    expect(completedShort.reachedBookEnd).toBe(true);
    expect(getEpubReadingPlanCompleted(completedShort)).toBe(12);

    deleteEpubReadingPlan(key);
    expect(loadEpubReadingPlan(key)).toBeNull();

    if (typeof window !== 'undefined') {
      window.removeEventListener(EBOOK_READING_ACTIVITY_EVENT, eventSpy);
      expect(eventSpy).toHaveBeenCalled();
    }
  });

  it('persists and preserves PDF total pageCount in pdf-book-store summaries', () => {
    const saved = savePdfBookProgress(
      'C:/books',
      samplePdf.relativePath,
      'sha-1',
      5,
      1.2,
      0.3,
      240,
    );
    expect(saved.pageCount).toBe(240);

    // Subsequent save without explicit pageCount retains stored pageCount
    const next = savePdfBookProgress(
      'C:/books',
      samplePdf.relativePath,
      'sha-1',
      12,
      1.2,
      0,
    );
    expect(next.pageCount).toBe(240);

    const summary = getPdfBookSummary('C:/books', samplePdf.relativePath);
    expect(summary?.pageNumber).toBe(12);
    expect(summary?.pageCount).toBe(240);
  });
});
