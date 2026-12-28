import { describe, expect, it } from 'vitest';
import {
  computeDualPageLineRanges,
  computeDualPageLinesPerPage,
  computeDualPageOffset,
  computeDualPageTailPadding,
  syncScrollFromPrimary,
  syncScrollFromSecondary,
} from '../src/terminal/ide/ide-dual-page';

describe('Continuous Dual-Page Code Reading geometry & scrollbind', () => {
  it('snaps page offset to whole lines so Page 2 starts cleanly on line K+1', () => {
    // 712px tall viewport with 20px lines fits 35 full lines -> offset = 700px
    expect(computeDualPageLinesPerPage(712, 20)).toBe(35);
    expect(computeDualPageOffset(712, 20)).toBe(700);

    // Exact multiple: 700px / 20px = 35 lines -> offset = 700px
    expect(computeDualPageLinesPerPage(700, 20)).toBe(35);
    expect(computeDualPageOffset(700, 20)).toBe(700);

    // Guards against invalid or zero viewport measurements
    expect(computeDualPageLinesPerPage(0, 20)).toBe(1);
    expect(computeDualPageOffset(0, 20)).toBe(0);
    expect(computeDualPageOffset(700, 0)).toBe(0);
  });

  it('computes continuous non-overlapping line ranges across Left and Right pages', () => {
    // 69-line file, 35 lines per page at scrollTop = 0 -> Left 1..35, Right 36..69
    const atTop = computeDualPageLineRanges(0, 700, 20, 69);
    expect(atTop).toEqual({
      linesPerPage: 35,
      leftStart: 1,
      leftEnd: 35,
      rightStart: 36,
      rightEnd: 69,
      rightBeyondEof: false,
    });

    // Scrolling down by 5 lines (100px) slides lines smoothly across the seam
    const scrolled = computeDualPageLineRanges(100, 700, 20, 120);
    expect(scrolled).toEqual({
      linesPerPage: 35,
      leftStart: 6,
      leftEnd: 40,
      rightStart: 41,
      rightEnd: 75,
      rightBeyondEof: false,
    });
  });

  it('marks Page 2 as beyond EOF for short files without duplicating Page 1', () => {
    const shortFile = computeDualPageLineRanges(0, 700, 20, 12);
    expect(shortFile.leftStart).toBe(1);
    expect(shortFile.leftEnd).toBe(12);
    expect(shortFile.rightBeyondEof).toBe(true);

    const singleLine = computeDualPageLineRanges(0, 700, 20, 1);
    expect(singleLine.leftStart).toBe(1);
    expect(singleLine.leftEnd).toBe(1);
    expect(singleLine.rightBeyondEof).toBe(true);
  });

  it('provides enough bottom tail padding on Right pane so short files never clamp back to line 1', () => {
    const clientH = 720;
    const offset = computeDualPageOffset(clientH, 20.8);
    const tailPad = computeDualPageTailPadding(clientH, offset);
    // Even for a 1-line file (~21px), scrollHeight = 21 + tailPad >= offset + clientH
    expect(21 + tailPad).toBeGreaterThanOrEqual(offset + clientH);
  });

  it('keeps bidirectional lockstep scroll consistent and prevents Page 2 from overlapping Page 1', () => {
    const pageOffset = 700;
    const maxLeft = 2400;

    // Scrolling primary to 320 moves secondary to 1020
    expect(syncScrollFromPrimary(320, pageOffset)).toBe(1020);
    expect(syncScrollFromPrimary(-50, pageOffset)).toBe(700);

    // Scrolling secondary back to 1020 resolves cleanly back to primary 320
    expect(syncScrollFromSecondary(1020, pageOffset, maxLeft)).toEqual({
      primaryScrollTop: 320,
      secondaryScrollTop: 1020,
    });

    // Attempting to scroll secondary above pageOffset clamps primary to 0 and secondary to pageOffset
    expect(syncScrollFromSecondary(420, pageOffset, maxLeft)).toEqual({
      primaryScrollTop: 0,
      secondaryScrollTop: 700,
    });

    // Attempting to scroll secondary past EOF clamps both cleanly at synchronized bottom
    expect(syncScrollFromSecondary(9999, pageOffset, maxLeft)).toEqual({
      primaryScrollTop: maxLeft,
      secondaryScrollTop: maxLeft + pageOffset,
    });

    // Short file (maxLeft = 0): secondary remains locked at pageOffset
    expect(syncScrollFromSecondary(300, pageOffset, 0)).toEqual({
      primaryScrollTop: 0,
      secondaryScrollTop: 700,
    });
  });
});
