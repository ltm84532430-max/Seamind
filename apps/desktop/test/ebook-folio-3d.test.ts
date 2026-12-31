import { describe, expect, it } from 'vitest';
import {
  buildClothPaletteFromRgb,
  computeBookPhysicalMetrics,
  fallbackClothPalette,
} from '../src/ebook/folio-3d/spine-palette';
import {
  computeBookDimensions,
  computePageArchHeight,
  computeSpreadThickness,
  computeTurnCommitDecision,
  computeTurnShadowProfile,
  createCurvedPageGeometry,
  createPaperBlockGeometry,
  createTurningSheetGeometry,
  deformTurningPageGeometry,
} from '../src/ebook/folio-3d/folio-book-geometry';
import { getFolioLightingConfig } from '../src/ebook/folio-3d/folio-page-shader';
import { buildCurvedBookEdgePaths } from '../src/ebook/folio-3d/FolioEpubBookShell';
import { getFolioDeskPaperOverride } from '../src/ebook/reader-state';
import { DeskPageTurns } from '../src/ebook/folio-3d/desk-page-turn';
import { visibleBookmarkCfi } from '../src/ebook/visible-bookmark';
import {
  pagesForMode,
  readPreferences,
  resolvedMode,
} from '../src/literature/paper-pdf-layout';
import { preferenceKey } from '../src/literature/paper-reader-keys';

describe('EPUB desk navigation', () => {
  function makeView() {
    const turns = new DeskPageTurns();
    const calls: string[] = [];
    let release = () => {};
    const step = (dir: string) => {
      calls.push(dir);
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    const view = Object.assign({} as HTMLElement, {
      next: () => step('next'),
      prev: () => step('prev'),
    });
    return { turns, view, calls, finish: () => release() };
  }

  it('only keeps the latest trailing direction and signals a changed page once', async () => {
    const { turns, view, calls, finish } = makeView();
    turns.request(view, 'next');
    turns.request(view, 'next');
    turns.request(view, 'prev');
    expect(turns.relocated(makeView().view)).toBeUndefined();
    expect(turns.relocated(view)).toBe('next');
    expect(turns.relocated(view)).toBeUndefined();
    expect(calls).toEqual(['next']);
    finish();
    await Promise.resolve();
    expect(calls).toEqual(['next', 'prev']);
    expect(turns.relocated(view)).toBe('prev');
    finish();
  });

  it('drops queued input on detach and ignores an old relocation', async () => {
    const { turns, view, calls, finish } = makeView();
    turns.request(view, 'next');
    turns.request(view, 'prev');
    turns.reset();
    finish();
    await Promise.resolve();
    expect(calls).toEqual(['next']);
    expect(turns.relocated(view)).toBeUndefined();
  });

  it('releases the turn lock when a chapter fails to load', async () => {
    const { turns, view, calls, finish } = makeView();
    view.next = () => Promise.reject(new Error('unavailable'));
    turns.request(view, 'next');
    await Promise.resolve();
    expect(turns.relocated(view)).toBeUndefined();
    turns.request(view, 'prev');
    expect(calls).toEqual(['prev']);
    finish();
  });

  it('tracks the start of the saved passage across reflow without bleeding into other pages', () => {
    const mark = 'epubcfi(/6/2!/4,/122,/160/1:18)';
    const bookmarks = [{ cfi: mark }];
    expect(
      visibleBookmarkCfi('epubcfi(/6/2!/4,/122,/134/1:7)', bookmarks),
    ).toBe(mark);
    expect(visibleBookmarkCfi('epubcfi(/6/2!/4,/98,/130)', bookmarks)).toBe(
      mark,
    );
    expect(
      visibleBookmarkCfi('epubcfi(/6/2!/4,/98,/122)', bookmarks),
    ).toBeUndefined();
    expect(
      visibleBookmarkCfi('epubcfi(/6/2!/4,/134,/160)', bookmarks),
    ).toBeUndefined();
    expect(
      visibleBookmarkCfi('epubcfi(/6/4!/4,/98,/130)', bookmarks),
    ).toBeUndefined();
  });
});

describe('F1 Bookshelf 3D spine palette and physical metrics', () => {
  it('assigns deterministic cloth palettes for identical book keys', () => {
    const a = fallbackClothPalette('books/optics-hecht.pdf');
    const b = fallbackClothPalette('books/optics-hecht.pdf');
    expect(a).toEqual(b);
    expect(a.cloth).toMatch(/^#[0-9a-f]{6}$/i);
    expect(a.ink).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('calibrates overly bright cover samples into readable hardcover bookcloth', () => {
    const cloth = buildClothPaletteFromRgb(250, 248, 245);
    expect(cloth.cloth).toMatch(/^#[0-9a-f]{6}$/i);
    expect(cloth.clothDeep).toMatch(/^#[0-9a-f]{6}$/i);
    expect(cloth.ink).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('maps larger file sizes to thicker physical book spines within safe bounds', () => {
    const thin = computeBookPhysicalMetrics(180_000, 'thin.epub', 'epub');
    const thick = computeBookPhysicalMetrics(45_000_000, 'thick.pdf', 'pdf');
    expect(thick.thicknessPx).toBeGreaterThan(thin.thicknessPx);
    expect(thin.thicknessPx).toBeGreaterThanOrEqual(30);
    expect(thick.thicknessPx).toBeLessThanOrEqual(56);
    expect(thin.heightPx).toBeGreaterThanOrEqual(208);
    expect(thick.heightPx).toBeLessThanOrEqual(238);
  });
});

describe('F2 Three.js 3D hardcover book geometry & page-curl physics', () => {
  it('conserves total paper-stack thickness while shifting monotonically across pages', () => {
    const maxStack = 0.36;
    const start = computeSpreadThickness(1, 400, maxStack);
    const mid = computeSpreadThickness(200, 400, maxStack);
    const end = computeSpreadThickness(400, 400, maxStack);

    expect(start.leftThickness + start.rightThickness).toBeCloseTo(maxStack, 6);
    expect(mid.leftThickness + mid.rightThickness).toBeCloseTo(maxStack, 6);
    expect(end.leftThickness + end.rightThickness).toBeCloseTo(maxStack, 6);

    expect(start.rightThickness).toBeGreaterThan(start.leftThickness);
    expect(mid.leftThickness).toBeGreaterThan(start.leftThickness);
    expect(end.leftThickness).toBeGreaterThan(end.rightThickness);
  });

  it('arches smoothly out of the spine gutter and settles flush on the outer stack', () => {
    const stackH = 0.28;
    const ySpine = computePageArchHeight(0, stackH);
    const yCrown = computePageArchHeight(0.32, stackH);
    const yEdge = computePageArchHeight(1, stackH);

    expect(ySpine).toBeLessThan(stackH * 0.3);
    expect(yCrown).toBeGreaterThan(stackH);
    expect(yEdge).toBeCloseTo(stackH, 5);
  });

  it('builds valid curved open pages and matching gapless paper blocks', () => {
    const dims = computeBookDimensions(0.72, 320);
    const leftPage = createCurvedPageGeometry(
      'left',
      dims.pageWidth,
      dims.pageHeight,
      0.12,
      dims.spineHalfGap,
      20,
      10,
    );
    const rightPage = createCurvedPageGeometry(
      'right',
      dims.pageWidth,
      dims.pageHeight,
      0.22,
      dims.spineHalfGap,
      20,
      10,
    );
    const rightBlock = createPaperBlockGeometry(
      'right',
      dims.pageWidth,
      dims.pageHeight,
      0.22,
      dims.spineHalfGap,
      20,
    );

    expect(leftPage.getAttribute('position').count).toBe(21 * 11);
    expect(rightPage.getAttribute('normal').count).toBe(21 * 11);
    expect(rightBlock.getAttribute('position').count).toBeGreaterThan(40);

    // Check upward-pointing normals (+Y) on both left and right open pages
    const leftNorms = leftPage.getAttribute('normal');
    const rightNorms = rightPage.getAttribute('normal');
    let avgLeftNy = 0;
    let avgRightNy = 0;
    for (let i = 0; i < leftNorms.count; i += 1) {
      avgLeftNy += leftNorms.getY(i);
      avgRightNy += rightNorms.getY(i);
    }
    expect(avgLeftNy / leftNorms.count).toBeGreaterThan(0.8);
    expect(avgRightNy / rightNorms.count).toBeGreaterThan(0.8);

    leftPage.dispose();
    rightPage.dispose();
    rightBlock.dispose();
  });

  it('deforms turning sheet from right stack (t=0) through airborne arch (t=0.5) to left stack (t=1)', () => {
    const dims = computeBookDimensions(0.7, 250);
    const front = createTurningSheetGeometry('front', 16, 8);

    const outerCenterIdx = 4 * 17 + 16; // middle row, outer fore-edge (u=1)

    deformTurningPageGeometry(
      front,
      'front',
      0,
      dims.pageWidth,
      dims.pageHeight,
      0.1,
      0.24,
      dims.spineHalfGap,
      0,
      16,
      8,
    );
    const startX = front.getAttribute('position').getX(outerCenterIdx);
    const startY = front.getAttribute('position').getY(outerCenterIdx);

    deformTurningPageGeometry(
      front,
      'front',
      0.5,
      dims.pageWidth,
      dims.pageHeight,
      0.1,
      0.24,
      dims.spineHalfGap,
      0,
      16,
      8,
    );
    const midY = front.getAttribute('position').getY(outerCenterIdx);

    deformTurningPageGeometry(
      front,
      'front',
      1,
      dims.pageWidth,
      dims.pageHeight,
      0.1,
      0.24,
      dims.spineHalfGap,
      0,
      16,
      8,
    );
    const endX = front.getAttribute('position').getX(outerCenterIdx);

    expect(startX).toBeGreaterThan(dims.pageWidth * 0.9);
    expect(endX).toBeLessThan(-dims.pageWidth * 0.9);
    expect(midY).toBeGreaterThan(startY + 0.5);

    front.dispose();
  });

  it('provides calibrated lighting presets for lamp, daylight, and night', () => {
    const lamp = getFolioLightingConfig('lamp');
    const daylight = getFolioLightingConfig('daylight');
    const night = getFolioLightingConfig('night');
    expect(lamp.id).toBe('lamp');
    expect(daylight.id).toBe('daylight');
    expect(night.id).toBe('night');
    expect(daylight.ambientLevel).toBeGreaterThan(night.ambientLevel);
  });

  it('modulates cast shadow width & position smoothly across the page turn arc', () => {
    const start = computeTurnShadowProfile(0.0);
    const early = computeTurnShadowProfile(0.2);
    const apex = computeTurnShadowProfile(0.5);
    const late = computeTurnShadowProfile(0.8);

    expect(start.rightStrength).toBeCloseTo(0, 4);
    expect(apex.rightWidth).toBeGreaterThan(early.rightWidth);
    expect(early.rightStrength).toBeGreaterThan(early.leftStrength);
    expect(late.leftStrength).toBeGreaterThan(late.rightStrength);
  });

  it('commits inertial flicks and cancels slow hesitant drags cleanly', () => {
    expect(computeTurnCommitDecision('next', 0.05, 0, true)).toBe(true);
    expect(computeTurnCommitDecision('next', 0.12, 1.4, false)).toBe(true);
    expect(computeTurnCommitDecision('next', 0.12, 0.1, false)).toBe(false);
    expect(computeTurnCommitDecision('prev', 0.88, -1.4, false)).toBe(true);
    expect(computeTurnCommitDecision('prev', 0.88, -0.1, false)).toBe(false);
  });
});

describe('F2 PDF reader folio3d layout integration', () => {
  it('resolves folio3d directly and returns 2-page spread pairs', () => {
    expect(resolvedMode('folio3d', 640, 400)).toBe('folio3d');
    expect(pagesForMode(109, 300, 'folio3d')).toEqual([109, 110]);
    expect(pagesForMode(110, 300, 'folio3d')).toEqual([109, 110]);
    expect(pagesForMode(301, 301, 'folio3d')).toEqual([301]);
  });

  it('round-trips folio3d mode through persisted PDF reader preferences', () => {
    const storage = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storage.set(k, v);
        },
        removeItem: (k: string) => {
          storage.delete(k);
        },
      },
    });
    try {
      const key = preferenceKey('book-1', 'sha-abc');
      localStorage.setItem(
        key,
        JSON.stringify({
          mode: 'folio3d',
          zoomMode: 'fitPage',
          sidebarOpen: false,
          sidebarTab: 'outline',
        }),
      );
      const prefs = readPreferences('book-1', 'sha-abc');
      expect(prefs.mode).toBe('folio3d');
      expect(prefs.sidebarOpen).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: prevStorage,
      });
    }
  });
});

describe('F3 EPUB photorealistic hardcover book shell & paper calibration', () => {
  it('generates physical paper overrides matching each desk lighting preset and optional dark paper', () => {
    const lampPaper = getFolioDeskPaperOverride('lamp', false);
    const daylightPaper = getFolioDeskPaperOverride('daylight', false);
    const nightPaper = getFolioDeskPaperOverride('night', false);
    const darkPaper = getFolioDeskPaperOverride('night', true);

    expect(lampPaper.colorScheme).toBe('light');
    expect(daylightPaper.colorScheme).toBe('light');
    expect(nightPaper.colorScheme).toBe('light');
    expect(darkPaper.colorScheme).toBe('dark');
    expect(lampPaper.background).toMatch(/^#[0-9a-f]{6}$/i);
    expect(lampPaper.heading).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('moves the paper stack from right to left and clamps invalid progress', () => {
    const edge = (progress: number) =>
      buildCurvedBookEdgePaths('bottom', progress);
    const start = edge(0);
    const end = edge(1);
    for (const invalid of [-1, NaN, Infinity]) {
      expect(edge(invalid)).toEqual(start);
    }
    expect(edge(2)).toEqual(end);

    const heights = (path: string) => {
      const values = path.match(/[\d.]+/g)!.map(Number);
      return [values[1], values[values.length - 1]];
    };
    const [left, right] = heights(start.spineShadowPath);
    expect(left).toBeGreaterThan(right);
    expect(heights(end.spineShadowPath)).toEqual([right, left]);
  });

  it('builds continuous curved gull-wing top and bottom SVG paths with stacked sheet strata', () => {
    const topStart = buildCurvedBookEdgePaths('top', 0.06);
    const botStart = buildCurvedBookEdgePaths('bottom', 0.06);
    const topEnd = buildCurvedBookEdgePaths('top', 0.94);

    expect(topStart.paperFillPath).toContain('500 27.5');
    expect(botStart.paperFillPath).toContain('500 5.5');
    expect(topStart.strataPaths.length).toBeGreaterThanOrEqual(5);
    expect(botStart.strataPaths.length).toBeGreaterThanOrEqual(5);
    expect(topStart.paperFillPath).not.toEqual(topEnd.paperFillPath);
  });
});
