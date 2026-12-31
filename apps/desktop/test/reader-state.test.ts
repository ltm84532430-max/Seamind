import { describe, expect, it, vi } from 'vitest';
import {
  applyReaderSettings,
  estimateBookWordCount,
  getFolioDeskPaperOverride,
  getReaderTranslationTheme,
  loadReaderSettings,
  normalizeTocLabel,
  resolveTocHierarchy,
  safeEpubDestination,
} from '../src/ebook/reader-state';

describe('reader state', () => {
  it('rejects link targets that leave the book', () => {
    expect(safeEpubDestination('chapters/01.xhtml')).toBe('chapters/01.xhtml');
    expect(safeEpubDestination('https://example.com')).toBe('');
    expect(safeEpubDestination('\\windows\\file')).toBe('');
  });

  it('strips chapter numbering before comparing headings', () => {
    expect(normalizeTocLabel('第 3 章 线性空间')).toBe('线性空间');
    expect(normalizeTocLabel('Chapter 2. Vectors')).toBe('vectors');
  });

  it('returns the heading trail for the current toc item', () => {
    const trail = resolveTocHierarchy(
      [
        {
          href: 'a.xhtml',
          label: '第一部分',
          subitems: [{ href: 'b.xhtml', label: '第 1 章 开篇', id: 4 }],
        },
      ],
      4,
    );
    expect(trail).toEqual(['第一部分', '第 1 章 开篇']);
  });

  it('keeps stored reader settings inside the supported range', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
    const key = `reader-state-test-${Date.now()}`;
    localStorage.setItem(
      `seamind:epub-settings:v1:${encodeURIComponent(key)}`,
      JSON.stringify({
        fontSize: 99,
        lineHeight: 1.8,
        palette: 'sepia',
        flow: 'scrolled',
      }),
    );
    expect(loadReaderSettings(key, 'light')).toEqual({
      fontSize: 30,
      lineHeight: 1.8,
      palette: 'sepia',
      paletteCustom: true,
      flow: 'scrolled',
    });

    // Supports minimum font size down to 10px and clamps values below 10px
    const minKey = `reader-state-min-${Date.now()}`;
    localStorage.setItem(
      `seamind:epub-settings:v1:${encodeURIComponent(minKey)}`,
      JSON.stringify({
        fontSize: 10,
        lineHeight: 1.6,
        palette: 'light',
        flow: 'paginated',
      }),
    );
    expect(loadReaderSettings(minKey, 'light').fontSize).toBe(10);
    localStorage.setItem(
      `seamind:epub-settings:v1:${encodeURIComponent(minKey)}`,
      JSON.stringify({
        fontSize: 7,
        lineHeight: 1.6,
        palette: 'light',
        flow: 'paginated',
      }),
    );
    expect(loadReaderSettings(minKey, 'light').fontSize).toBe(10);

    // Legacy non-custom dark palette aligns back to light when app theme is light
    const legacyKey = `reader-state-legacy-${Date.now()}`;
    localStorage.setItem(
      `seamind:epub-settings:v1:${encodeURIComponent(legacyKey)}`,
      JSON.stringify({
        fontSize: 16,
        lineHeight: 1.6,
        palette: 'dark',
        flow: 'paginated',
      }),
    );
    expect(loadReaderSettings(legacyKey, 'light')).toEqual({
      fontSize: 16,
      lineHeight: 1.6,
      palette: 'light',
      paletteCustom: false,
      flow: 'paginated',
    });
    expect(loadReaderSettings(legacyKey, 'navy')).toEqual({
      fontSize: 16,
      lineHeight: 1.6,
      palette: 'dark',
      paletteCustom: false,
      flow: 'paginated',
    });

    // Explicit user override is preserved across theme changes
    const customKey = `reader-state-custom-${Date.now()}`;
    localStorage.setItem(
      `seamind:epub-settings:v1:${encodeURIComponent(customKey)}`,
      JSON.stringify({
        fontSize: 18,
        lineHeight: 1.6,
        palette: 'dark',
        paletteCustom: true,
        flow: 'paginated',
      }),
    );
    expect(loadReaderSettings(customKey, 'light')).toEqual({
      fontSize: 18,
      lineHeight: 1.6,
      palette: 'dark',
      paletteCustom: true,
      flow: 'paginated',
    });

    localStorage.setItem(
      `seamind:epub-settings:v1:${encodeURIComponent(customKey)}`,
      JSON.stringify({
        fontSize: 18,
        lineHeight: 1.6,
        palette: 'light',
        paletteCustom: true,
        flow: 'paginated',
      }),
    );
    expect(loadReaderSettings(customKey, 'dark')).toEqual({
      fontSize: 18,
      lineHeight: 1.6,
      palette: 'light',
      paletteCustom: true,
      flow: 'paginated',
    });
    vi.unstubAllGlobals();
  });

  it('changes desk lighting without resetting the paginator flow', () => {
    const renderer = {
      getAttribute: () => 'paginated',
      setAttribute: vi.fn(),
      setStyles: vi.fn(),
    };
    const settings = {
      fontSize: 18,
      lineHeight: 1.6,
      palette: 'light',
      flow: 'paginated',
    } as const;
    for (const light of ['lamp', 'night'] as const) {
      const paper = getFolioDeskPaperOverride(light);
      applyReaderSettings({ renderer }, settings, 'light', paper);
      expect(renderer.setStyles).toHaveBeenLastCalledWith(
        expect.stringContaining(paper.background),
      );
    }
    expect(renderer.setAttribute).not.toHaveBeenCalled();
    applyReaderSettings({ renderer }, { ...settings, flow: 'scrolled' });
    expect(renderer.setAttribute).toHaveBeenCalledWith('flow', 'scrolled');
  });

  it('provides distinct high-contrast translation palettes per theme and injects CSS variables into renderer', () => {
    const lightTrans = getReaderTranslationTheme('light', 'light');
    const sepiaTrans = getReaderTranslationTheme('sepia', 'light');
    const darkTrans = getReaderTranslationTheme('dark', 'dark');
    const navyTrans = getReaderTranslationTheme('dark', 'navy');
    const purpleTrans = getReaderTranslationTheme('dark', 'purple');

    expect(lightTrans.accent).toBe('#2f5d62');
    expect(sepiaTrans.accent).toBe('#b45309');
    expect(darkTrans.accent).toBe('#8fd9c4');
    expect(navyTrans.accent).toBe('#2abfd8');
    expect(purpleTrans.accent).toBe('#b49cff');

    let injectedCss = '';
    applyReaderSettings(
      {
        renderer: {
          setAttribute: () => {},
          setStyles: (css: string) => {
            injectedCss = css;
          },
        },
      },
      { fontSize: 18, lineHeight: 1.6, palette: 'dark', flow: 'paginated' },
      'navy',
    );
    expect(injectedCss).toContain('--seamind-trans-accent: #2abfd8;');
    expect(injectedCss).toContain('--seamind-trans-fg: #e0f7ff;');
    expect(injectedCss).toContain(
      '--seamind-trans-bg: rgba(42, 191, 216, 0.14);',
    );
  });

  it('estimates word counts without DOMParser, handles large single-XHTML sections, and respects cancellation', async () => {
    const smallHtml = `
      <html>
        <head><title>Ignored Header Title</title><style>.a { color: red; }</style></head>
        <body>
          <script>const ignored = "should not count";</script>
          <!-- ignored comment -->
          <p>Python 入门 教程 &amp; 实践</p>
        </body>
      </html>
    `;
    const smallCount = await estimateBookWordCount([
      { loadText: async () => smallHtml },
    ]);
    // Python (1) + 入门教程实践 (6 CJK) = 7
    expect(smallCount).toBe(7);

    // Large single-XHTML section (>120k chars) exercises chunked counting path
    const repeatedParagraph = '<p class="body-text">Hello world 测试</p>\n';
    const repeatCount = 3500;
    const largeHtml = `<html><body>${repeatedParagraph.repeat(repeatCount)}</body></html>`;
    expect(largeHtml.length).toBeGreaterThan(120_000);
    const largeCount = await estimateBookWordCount([
      { loadText: async () => largeHtml },
    ]);
    // Each paragraph has 4 readable words: Hello, world, 测, 试
    expect(largeCount).toBe(repeatCount * 4);

    // Cancellation halts remaining sections immediately
    const signal = { cancelled: false };
    let secondLoaded = false;
    const cancelledCount = await estimateBookWordCount(
      [
        {
          loadText: async () => {
            signal.cancelled = true;
            return '<p>Alpha Beta</p>';
          },
        },
        {
          loadText: async () => {
            secondLoaded = true;
            return '<p>Gamma Delta</p>';
          },
        },
      ],
      signal,
    );
    expect(cancelledCount).toBe(0);
    expect(secondLoaded).toBe(false);
  });

  it('matches TOCProgress binary search against linear anchor positions for large TOCs', async () => {
    // @ts-expect-error foliate-js ships as untyped JS
    const { TOCProgress } =
      await import('../../../packages/foliate-js/progress.js');
    const toc = Array.from({ length: 40 }, (_, i) => ({
      href: `part0000.xhtml#h${i}`,
      label: `Chapter ${i}`,
    }));
    const elements = new Map<string, { order: number }>();
    for (let i = 0; i < 40; i += 1) {
      // Simulate chunked document where only a subset of anchors exist in DOM
      if (i % 2 === 0) elements.set(`h${i}`, { order: i });
    }
    const fakeDoc = {};
    const progress = new TOCProgress();
    await progress.init({
      toc,
      ids: ['part0000.xhtml'],
      splitHref: (href: string) => href.split('#'),
      getFragment: (_doc: unknown, id: string) => elements.get(id) ?? null,
    });

    const makeRangeAt = (pos: number) => ({
      startContainer: { getRootNode: () => fakeDoc },
      comparePoint: (el: { order: number }) =>
        el.order > pos ? 1 : el.order < pos ? -1 : 0,
    });

    // At order 0 -> h0 is at range (comparePoint === 0), first strictly after is h2 (index 2) -> items[1]
    expect(progress.getProgress(0, makeRangeAt(0))?.label).toBe('Chapter 1');
    // At order 20 -> first strictly after is h22 (index 22) -> items[21]
    expect(progress.getProgress(0, makeRangeAt(20))?.label).toBe('Chapter 21');
    // Before all elements (order -1) -> first strictly after is h0 (index 0) -> prev (undefined)
    expect(progress.getProgress(0, makeRangeAt(-1))).toBeUndefined();
    // Past all elements (order 100) -> last TOC entry (Chapter 39)
    expect(progress.getProgress(0, makeRangeAt(100))?.label).toBe('Chapter 39');
  });
});
