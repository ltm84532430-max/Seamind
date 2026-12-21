import { describe, expect, it } from 'vitest';
import {
  clampBookFontSize,
  classifyBlockPaginationBehavior,
  computeBookPaginationMetrics,
  computePageIndexForRelativeX,
  computeTotalBookPages,
  DEFAULT_DOC_READING_PREFS,
  DOC_FONT_PRESETS,
  normalizeDocFontFamily,
  SINGLE_COLUMN_GAP,
  SPREAD_COLUMN_GAP,
} from '../src/workbench/markdown-book-pagination';

describe('markdown book pagination geometry & guardrails', () => {
  it('defaults to single-page layout, wheel turn enabled, and theme-following paper', () => {
    expect(DEFAULT_DOC_READING_PREFS.pageLayout).toBe('single');
    expect(DEFAULT_DOC_READING_PREFS.wheelTurn).toBe(true);
    expect(DEFAULT_DOC_READING_PREFS.paper).toBe('theme');
    expect(DEFAULT_DOC_READING_PREFS.flow).toBe('scroll');
  });

  it('produces exact integer widths and strides in single-page mode to prevent subpixel drift', () => {
    const metrics = computeBookPaginationMetrics({
      stageWidth: 813.7,
      stageHeight: 615.4,
      requestedLayout: 'single',
    });
    expect(metrics.effectiveLayout).toBe('single');
    expect(metrics.columnsPerView).toBe(1);
    expect(Number.isInteger(metrics.columnWidth)).toBe(true);
    expect(Number.isInteger(metrics.viewportWidth)).toBe(true);
    expect(Number.isInteger(metrics.viewportHeight)).toBe(true);
    expect(Number.isInteger(metrics.pageStride)).toBe(true);
    expect(metrics.columnWidth).toBe(740);
    expect(metrics.pageStride).toBe(740 + SINGLE_COLUMN_GAP);
  });

  it('switches to two-page spread on wide stages and falls back to single-page when narrow', () => {
    const wide = computeBookPaginationMetrics({
      stageWidth: 1180.9,
      stageHeight: 640,
      requestedLayout: 'spread',
    });
    expect(wide.effectiveLayout).toBe('spread');
    expect(wide.columnsPerView).toBe(2);
    expect(wide.columnGap).toBe(SPREAD_COLUMN_GAP);
    expect(wide.viewportWidth).toBe(wide.columnWidth * 2 + SPREAD_COLUMN_GAP);
    expect(wide.pageStride).toBe((wide.columnWidth + SPREAD_COLUMN_GAP) * 2);

    const narrow = computeBookPaginationMetrics({
      stageWidth: 820,
      stageHeight: 640,
      requestedLayout: 'spread',
    });
    expect(narrow.effectiveLayout).toBe('single');
    expect(narrow.columnsPerView).toBe(1);
  });

  it('computes total page counts accurately without creating ghost blank pages on subpixel jitter', () => {
    const single = computeBookPaginationMetrics({
      stageWidth: 760,
      stageHeight: 600,
      requestedLayout: 'single',
    });
    const stride = single.columnWidth + single.columnGap;

    expect(computeTotalBookPages(single.columnWidth, single)).toBe(1);
    // +2px rounding jitter should NOT create a ghost second page
    expect(computeTotalBookPages(single.columnWidth + 2, single)).toBe(1);
    // 2 full columns
    expect(computeTotalBookPages(stride + single.columnWidth, single)).toBe(2);
    // 5 full columns
    expect(computeTotalBookPages(4 * stride + single.columnWidth, single)).toBe(
      5,
    );

    const spread = computeBookPaginationMetrics({
      stageWidth: 1200,
      stageHeight: 600,
      requestedLayout: 'spread',
    });
    const colStride = spread.columnWidth + spread.columnGap;
    // 3 filled columns => 2 spreads (pages 1-2 on spread 1, page 3 on spread 2)
    expect(
      computeTotalBookPages(2 * colStride + spread.columnWidth, spread),
    ).toBe(2);
  });

  it('maps element horizontal offsets to exact clamped page indices', () => {
    const metrics = computeBookPaginationMetrics({
      stageWidth: 740,
      stageHeight: 600,
      requestedLayout: 'single',
    });
    expect(computePageIndexForRelativeX(0, metrics, 10)).toBe(0);
    expect(computePageIndexForRelativeX(metrics.pageStride, metrics, 10)).toBe(
      1,
    );
    expect(
      computePageIndexForRelativeX(metrics.pageStride * 4 + 12, metrics, 10),
    ).toBe(4);
    expect(
      computePageIndexForRelativeX(metrics.pageStride * 99, metrics, 10),
    ).toBe(9);
  });

  it('classifies short vs tall tables, code blocks, diagrams, and callouts safely', () => {
    // Short table stays whole; tall table splits cleanly by rows
    expect(
      classifyBlockPaginationBehavior({
        tagName: 'TABLE',
        isCodeCard: false,
        isDiagramCard: false,
        isCallout: false,
        blockHeight: 280,
        pageHeight: 600,
      }),
    ).toBe('keep-whole');
    expect(
      classifyBlockPaginationBehavior({
        tagName: 'TABLE',
        isCodeCard: false,
        isDiagramCard: false,
        isCallout: false,
        blockHeight: 720,
        pageHeight: 600,
      }),
    ).toBe('split-table');

    // Short code stays whole; tall code scrolls internally inside page bounds
    expect(
      classifyBlockPaginationBehavior({
        tagName: 'PRE',
        isCodeCard: true,
        isDiagramCard: false,
        isCallout: false,
        blockHeight: 220,
        pageHeight: 600,
      }),
    ).toBe('keep-whole');
    expect(
      classifyBlockPaginationBehavior({
        tagName: 'PRE',
        isCodeCard: true,
        isDiagramCard: false,
        isCallout: false,
        blockHeight: 680,
        pageHeight: 600,
      }),
    ).toBe('tall-code');

    // Diagrams always stay whole (fitted via CSS max-height)
    expect(
      classifyBlockPaginationBehavior({
        tagName: 'DIV',
        isCodeCard: false,
        isDiagramCard: true,
        isCallout: false,
        blockHeight: 900,
        pageHeight: 600,
      }),
    ).toBe('keep-whole');

    // Tall callouts flow naturally across pages instead of clipping
    expect(
      classifyBlockPaginationBehavior({
        tagName: 'BLOCKQUOTE',
        isCodeCard: false,
        isDiagramCard: false,
        isCallout: true,
        blockHeight: 540,
        pageHeight: 600,
      }),
    ).toBe('flow-block');
  });

  it('clamps book font sizes down to 10px within readable bounds', () => {
    expect(clampBookFontSize(8)).toBe(10);
    expect(clampBookFontSize(10)).toBe(10);
    expect(clampBookFontSize(18)).toBe(18);
    expect(clampBookFontSize(30)).toBe(22);
    expect(clampBookFontSize(Number.NaN)).toBe(16);
  });

  it('defaults reading font family to theme and validates open-source presets safely', () => {
    expect(DEFAULT_DOC_READING_PREFS.fontFamily).toBe('theme');
    expect(DOC_FONT_PRESETS.some((p) => p.id === 'noto-sans')).toBe(true);
    expect(DOC_FONT_PRESETS.some((p) => p.id === 'noto-serif')).toBe(true);
    expect(DOC_FONT_PRESETS.some((p) => p.id === 'wenkai')).toBe(true);
    expect(DOC_FONT_PRESETS.some((p) => p.id === 'mono')).toBe(true);
    expect(normalizeDocFontFamily('noto-serif')).toBe('noto-serif');
    expect(normalizeDocFontFamily('unknown-font')).toBe('theme');
    expect(normalizeDocFontFamily(undefined)).toBe('theme');
  });
});
