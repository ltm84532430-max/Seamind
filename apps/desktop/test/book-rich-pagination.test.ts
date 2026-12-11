import { describe, expect, it } from 'vitest';
import {
  chooseBookDiagramFit,
  countFittingBookTableGroups,
} from '../src/workbench/book-rich-pagination';

describe('paginated diagram fitting', () => {
  const dimensions = {
    diagramWidth: 500,
    diagramHeight: 440,
    smallestLabel: 16,
    availableWidth: 500,
    remainingHeight: 370,
    freshHeight: 565,
    pageHeight: 620,
  };

  it('fits the whole diagram into the current page with readable labels', () => {
    expect(chooseBookDiagramFit(dimensions)).toEqual({
      scale: 370 / 440,
      move: false,
      overview: false,
    });
  });

  it('moves the intact diagram when the remaining space makes it too small', () => {
    expect(
      chooseBookDiagramFit({ ...dimensions, remainingHeight: 290 }),
    ).toEqual({ scale: 1, move: true, overview: false });
  });

  it('uses a compact entire-diagram overview when full-page labels are tiny', () => {
    const result = chooseBookDiagramFit({
      ...dimensions,
      diagramHeight: 2900,
      remainingHeight: 300,
    });
    expect(result).toEqual({ scale: 279 / 2900, move: false, overview: true });
  });
});

describe('paginated table fitting', () => {
  it('reserves the footer and keeps whole row groups together', () => {
    expect(countFittingBookTableGroups([46, 116, 52], 214, 25)).toBe(2);
    expect(countFittingBookTableGroups([46, 116, 52], 239, 25)).toBe(3);
    expect(countFittingBookTableGroups([180, 40], 170, 0)).toBe(0);
  });
});
