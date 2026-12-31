import { describe, expect, it } from 'vitest';
import {
  buildClothPaletteFromRgb,
  computeBookPhysicalMetrics,
  computeSpineFontSizePx,
  fallbackClothPalette,
  formatSpineDisplayTitle,
  pickTierShowcaseItem,
  selectBookBindingVariant,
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
import {
  papers,
  releasePose,
  shapeLeaf,
} from '../src/ebook/folio-3d/desk-motion';
import { visibleBookmarkCfi } from '../src/ebook/visible-bookmark';
import {
  pagesForMode,
  readPreferences,
  resolvedMode,
} from '../src/literature/paper-pdf-layout';
import { preferenceKey } from '../src/literature/paper-reader-keys';

describe('EPUB desk paper motion', () => {
  const columns = 56,
    rows = 32;
  const sheet = new Float32Array(3 * (columns + 1) * (rows + 1));
  it('keeps the binding fixed and the leading corner under the pointer in both directions', () => {
    for (const { bend } of Object.values(papers)) {
      for (const side of [1, -1]) {
        for (const p of [0, 0.001, 0.18, 0.45, 0.69, 0.92, 0.999, 1]) {
          shapeLeaf(sheet, columns, rows, 0.625, side, true, p, bend, 1.55);
          expect(sheet.every(Number.isFinite)).toBe(true);
          expect(sheet[sheet.length - 3]).toBeCloseTo(side * (1 - 2 * p), 4);
          for (let j = 0; j <= rows; j++) {
            const offset = j * (columns + 1) * 3;
            expect(sheet[offset]).toBeCloseTo(0);
            expect(sheet[offset + 1]).toBeCloseTo(0.625 * (1 - (2 * j) / rows));
            expect(sheet[offset + 2]).toBeCloseTo(0);
          }
        }
      }
    }
  });
  it('preserves paper length and returns to a flat sheet at either endpoint', () => {
    for (const spread of [false, true]) {
      for (const p of [0, 0.2, 0.5, 0.82, 1]) {
        shapeLeaf(
          sheet,
          columns,
          rows,
          0.6,
          1,
          spread,
          p,
          papers.book.bend,
          0.75,
        );
        for (let j = 0; j <= rows; j++) {
          let length = 0;
          for (let i = 1; i <= columns; i++) {
            const k = (j * (columns + 1) + i) * 3;
            length += Math.hypot(
              sheet[k] - sheet[k - 3],
              sheet[k + 1] - sheet[k - 2],
              sheet[k + 2] - sheet[k - 1],
            );
            if (p === 0 || p === 1) expect(sheet[k + 2]).toBeCloseTo(0, 5);
          }
          expect(length).toBeCloseTo(spread ? 1 : 2, 2);
        }
      }
    }
  });
  it('finishes or retracts smoothly without overshooting even after a flick', () => {
    for (const commit of [true, false]) {
      for (const speed of [-22, 0, 1, 30]) {
        const pose = releasePose(0.37, commit, speed, papers.thin.duration);
        expect(pose.at(0)).toBe(0.37);
        expect(pose.at(pose.ms + 200)).toBeCloseTo(Number(commit));
        for (let i = 0; i < 40; i++) {
          const delta =
            pose.at(((i + 1) * pose.ms) / 40) - pose.at((i * pose.ms) / 40);
          expect(commit ? delta : -delta).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});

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

  it('calibrates overly bright cover samples into readable warm archival linen bookcloth', () => {
    const cloth = buildClothPaletteFromRgb(250, 248, 245);
    expect(cloth.cloth).toMatch(/^#[0-9a-f]{6}$/i);
    expect(cloth.cloth.toLowerCase()).not.toBe('#ffffff');
    expect(cloth.clothDeep).toMatch(/^#[0-9a-f]{6}$/i);
    expect(cloth.ink).toMatch(/^#[0-9a-f]{6}$/i);
    expect(cloth.isLight).toBe(true);
  });

  it('selects deterministic binding variants, cleans spine trial tags, and scales spine fonts cleanly', () => {
    const v1 = selectBookBindingVariant('books/rust.epub');
    expect(v1).toBe(selectBookBindingVariant('books/rust.epub'));
    const seen = new Set(
      Array.from({ length: 40 }, (_, i) =>
        selectBookBindingVariant(`book-variant-${i}.epub`),
      ),
    );
    expect(seen.size).toBe(4);

    expect(
      formatSpineDisplayTitle('Learning Python (for Epub Trial) (Z-Library)'),
    ).toBe('Learning Python');
    expect(formatSpineDisplayTitle('Python编程：从入门到实践（第3版）')).toBe(
      'Python编程：从入门到实践（第3版）',
    );

    const shortFont = computeSpineFontSizePx('C Primer Plus', 48, 226);
    const longFont = computeSpineFontSizePx(
      '深度学习与强化学习核心数学原理全解指南实战手册',
      34,
      212,
    );
    expect(shortFont).toBeGreaterThan(longFont);
    expect(longFont).toBeGreaterThanOrEqual(9.8);
  });

  it('picks actively read books for tier face-out showcase and skips single-book tiers', () => {
    expect(
      pickTierShowcaseItem([
        { key: 'only', progressPercent: 40, updatedAt: 100 },
      ]),
    ).toBeNull();

    const picked = pickTierShowcaseItem([
      { key: 'unread-newest', progressPercent: 0, updatedAt: 900 },
      { key: 'reading-older', progressPercent: 32, updatedAt: 300 },
      { key: 'reading-newer', progressPercent: 58, updatedAt: 600 },
    ]);
    expect(picked?.key).toBe('reading-newer');

    const fallbackRecent = pickTierShowcaseItem([
      { key: 'a', progressPercent: 0, updatedAt: 100 },
      { key: 'b', progressPercent: 0, updatedAt: 450 },
    ]);
    expect(fallbackRecent?.key).toBe('b');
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

  it('ensures 3D bookshelf hover pop-open beats in-progress reading state and parts right-hand neighbors', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const css = fs.readFileSync(
      path.resolve(__dirname, '../src/ebook/folio-3d/bookshelf-3d.css'),
      'utf8',
    );
    const tsx = fs.readFileSync(
      path.resolve(__dirname, '../src/ebook/folio-3d/Bookshelf3DView.tsx'),
      'utf8',
    );
    // Low-specificity :where() prevents .is-reading from overriding :hover on middle books
    expect(css).toContain(
      ':where(.folio-book3d-slot.is-reading:not(.is-leaning)) .folio-book3d-body',
    );
    expect(css).toContain(
      '.folio-shelf3d-row .folio-book3d-slot:hover .folio-book3d-body',
    );
    expect(css).toContain('.folio-book3d-slot.is-parted-right');
    expect(tsx).toContain("sibling.classList.add('is-parted-right')");
  });
});
