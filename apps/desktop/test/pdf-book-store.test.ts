import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearPdfBookData,
  loadPdfBookMetadata,
  savePdfBookMetadata,
} from '../src/ebook/pdf-book-store';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('pdf-book-store metadata categories', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    });
  });

  it('persists, trims, and clears manual categories for imported PDFs', () => {
    const root = 'C:/Users/demo/library';
    const rel = 'books/Order Imbalance Strategy.pdf';

    expect(loadPdfBookMetadata(root, rel).manualCategory).toBeUndefined();

    expect(
      savePdfBookMetadata(root, rel, { manualCategory: '  量化研究  ' }),
    ).toBe(true);
    expect(loadPdfBookMetadata(root, rel).manualCategory).toBe('量化研究');

    expect(savePdfBookMetadata(root, rel, { manualCategory: '' })).toBe(true);
    expect(loadPdfBookMetadata(root, rel).manualCategory).toBe('');

    expect(savePdfBookMetadata(root, rel, { manualCategory: '论文精选' })).toBe(
      true,
    );
    clearPdfBookData(root, rel);
    expect(loadPdfBookMetadata(root, rel).manualCategory).toBeUndefined();
  });
});
