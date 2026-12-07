import { describe, expect, it } from 'vitest';
import {
  hasCodeBlockVerticalOverflow,
  normalizeWheelDeltaY,
  shouldInnerCodeBlockConsumeWheel,
} from '../src/workbench/readable-code-workspace';

describe('readable code block wheel scroll chaining', () => {
  it('never traps vertical wheel when the code block has no inner vertical scrollbar', () => {
    expect(
      shouldInnerCodeBlockConsumeWheel({
        scrollTop: 0,
        scrollHeight: 210,
        clientHeight: 210,
        deltaY: 100,
      }),
    ).toBe(false);

    expect(
      shouldInnerCodeBlockConsumeWheel({
        scrollTop: 0,
        scrollHeight: 211.5,
        clientHeight: 210,
        deltaY: -100,
      }),
    ).toBe(false);
  });

  it('consumes vertical wheel inside a tall code block before reaching the edges', () => {
    expect(
      shouldInnerCodeBlockConsumeWheel({
        scrollTop: 120,
        scrollHeight: 1200,
        clientHeight: 500,
        deltaY: 100,
      }),
    ).toBe(true);

    expect(
      shouldInnerCodeBlockConsumeWheel({
        scrollTop: 120,
        scrollHeight: 1200,
        clientHeight: 500,
        deltaY: -100,
      }),
    ).toBe(true);
  });

  it('releases wheel to the outer page once the tall code block reaches the bottom or top', () => {
    // At bottom: scrolling down chains to page, scrolling up stays inside code block
    expect(
      shouldInnerCodeBlockConsumeWheel({
        scrollTop: 700,
        scrollHeight: 1200,
        clientHeight: 500,
        deltaY: 100,
      }),
    ).toBe(false);

    expect(
      shouldInnerCodeBlockConsumeWheel({
        scrollTop: 700,
        scrollHeight: 1200,
        clientHeight: 500,
        deltaY: -100,
      }),
    ).toBe(true);

    // At top: scrolling up chains to page, scrolling down stays inside code block
    expect(
      shouldInnerCodeBlockConsumeWheel({
        scrollTop: 0,
        scrollHeight: 1200,
        clientHeight: 500,
        deltaY: -100,
      }),
    ).toBe(false);

    expect(
      shouldInnerCodeBlockConsumeWheel({
        scrollTop: 0,
        scrollHeight: 1200,
        clientHeight: 500,
        deltaY: 100,
      }),
    ).toBe(true);
  });

  it('detects whether a code block genuinely has vertical overflow beyond subpixel jitter', () => {
    expect(hasCodeBlockVerticalOverflow(210, 210)).toBe(false);
    expect(hasCodeBlockVerticalOverflow(211.8, 210)).toBe(false);
    expect(hasCodeBlockVerticalOverflow(213, 210)).toBe(true);
    expect(hasCodeBlockVerticalOverflow(1200, 500)).toBe(true);
  });

  it('normalizes wheel deltaY across pixel, line, and page delta modes', () => {
    expect(normalizeWheelDeltaY(120, 0, 500)).toBe(120);
    expect(normalizeWheelDeltaY(3, 1, 500)).toBe(72);
    expect(normalizeWheelDeltaY(-1, 2, 480)).toBe(-480);
    expect(normalizeWheelDeltaY(1, 2, 40)).toBe(120);
    expect(normalizeWheelDeltaY(0, 0, 500)).toBe(0);
  });
});
