import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  collectExpandableTocKeys,
  filterTocTree,
  findActiveTocPath,
} from '../src/ebook/EpubTocPanel';
import type { FoliateTocItem } from '../src/ebook/reader-state';

const sampleToc: FoliateTocItem[] = [
  {
    id: 1,
    label: 'Chapter 11: Introduction to Shell Scripts',
    href: 'ch11.xhtml',
  },
  {
    id: 2,
    label: 'Chapter 12: Network File Transfer and Sharing',
    href: 'ch12.xhtml',
    subitems: [
      { id: 3, label: '12.1 Quick Copy', href: 'ch12.xhtml#quick-copy' },
      {
        id: 4,
        label: '12.2 rsync',
        href: 'ch12.xhtml#rsync',
        subitems: [
          {
            id: 5,
            label: '12.2.1 Getting Started with rsync',
            href: 'ch12.xhtml#rsync-start',
          },
          {
            id: 6,
            label: '12.2.2 Making Exact Copies',
            href: 'ch12.xhtml#rsync-exact',
          },
        ],
      },
    ],
  },
];

describe('EpubTocPanel tree helpers & ebook interaction cleanup', () => {
  it('collects every expandable branch key recursively', () => {
    expect(collectExpandableTocKeys(sampleToc)).toEqual(['1', '1.1']);
  });

  it('resolves the active chapter path by id and by normalized href fallback', () => {
    expect(findActiveTocPath(sampleToc, 5, '')).toEqual(['1', '1.1', '1.1.0']);
    expect(
      findActiveTocPath(sampleToc, null, 'ch12.xhtml#rsync-exact'),
    ).toEqual(['1', '1.1', '1.1.1']);
    expect(findActiveTocPath(sampleToc, 999, '')).toEqual([]);
  });

  it('filters chapters case-insensitively while preserving ancestor chains', () => {
    const filtered = filterTocTree(sampleToc, 'exact');
    expect(filtered).toHaveLength(1);
    expect(filtered[0].key).toBe('1');
    expect(filtered[0].matched).toBe(false);
    expect(filtered[0].children).toHaveLength(1);
    expect(filtered[0].children[0].key).toBe('1.1');
    expect(filtered[0].children[0].children).toHaveLength(1);
    expect(filtered[0].children[0].children[0].key).toBe('1.1.1');
    expect(filtered[0].children[0].children[0].matched).toBe(true);
  });

  it('removes the redundant current-location TOC sub-row and folder action button', () => {
    const tocSource = readFileSync(
      new URL('../src/ebook/EpubTocPanel.tsx', import.meta.url),
      'utf8',
    );
    const readerSource = readFileSync(
      new URL('../src/ebook/EpubReader.tsx', import.meta.url),
      'utf8',
    );
    const shelfSource = readFileSync(
      new URL('../src/ebook/EbookWorkspace.tsx', import.meta.url),
      'utf8',
    );

    expect(tocSource).not.toContain('epub-reader-current-location');
    expect(readerSource).not.toContain('epub-reader-current-location');
    expect(shelfSource).not.toContain('ebook-category-folder-action');
    expect(shelfSource).not.toContain('ebook-book-card-footer');
    expect(shelfSource).toContain('EbookContextMenu');
  });
});
