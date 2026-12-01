import { describe, expect, it } from 'vitest';
import {
  buildQuickChartPlotSpec,
  classifyNumericSign,
  computeDataBarRatio,
  computeNumericColumnExtents,
  computePinnedLeftOffsets,
} from '../src/terminal/codelab-ui/quant-grid-model';

describe('QuantDataGrid BeakerX model helpers', () => {
  const columns = [
    { name: 'date', dataType: 'date' },
    { name: 'ret', dataType: 'float64' },
    { name: 'vol', dataType: 'int64' },
  ];
  const rows = [
    ['2026-01-01', 1.5, 100],
    ['2026-01-02', -3.0, 250],
    ['2026-01-03', 0, 50],
    ['2026-01-04', null, 200],
  ];

  it('computes numeric column extents and skips non-numeric columns', () => {
    const extents = computeNumericColumnExtents(columns, rows);
    expect(extents[0]).toBeUndefined();
    expect(extents[1]).toEqual({
      min: -3,
      max: 1.5,
      maxAbs: 3,
      hasNegative: true,
      hasPositive: true,
    });
    expect(extents[2]).toEqual({
      min: 50,
      max: 250,
      maxAbs: 250,
      hasNegative: false,
      hasPositive: true,
    });
  });

  it('normalizes Data Bar ratios and classifies +/- numeric signs', () => {
    const extents = computeNumericColumnExtents(columns, rows);
    expect(computeDataBarRatio(1.5, extents[1])).toBeCloseTo(0.5);
    expect(computeDataBarRatio(-3, extents[1])).toBeCloseTo(1);
    expect(computeDataBarRatio(null, extents[1])).toBe(0);

    expect(classifyNumericSign(1.5)).toBe('pos');
    expect(classifyNumericSign(-3)).toBe('neg');
    expect(classifyNumericSign(0)).toBe('zero');
    expect(classifyNumericSign('abc')).toBeNull();
  });

  it('computes cumulative sticky left offsets for pinned columns', () => {
    const offsets = computePinnedLeftOffsets([2, 0], { 2: 110 }, 42, 136);
    expect(offsets).toEqual({
      2: 42,
      0: 152,
    });
  });

  it('builds Quick Chart specs for line, bar, and histogram modes', () => {
    const lineSpec = buildQuickChartPlotSpec(columns, rows, {
      mode: 'line',
      xColIdx: 0,
      yColIdx: 1,
    });
    expect(lineSpec?.chartType).toBe('line');
    expect(lineSpec?.x).toEqual([
      '2026-01-01',
      '2026-01-02',
      '2026-01-03',
      '2026-01-04',
    ]);
    expect(lineSpec?.series?.[0]?.data).toEqual([1.5, -3, 0, null]);

    const histSpec = buildQuickChartPlotSpec(columns, rows, {
      mode: 'hist',
      xColIdx: 0,
      yColIdx: 2,
      bins: 4,
    });
    expect(histSpec?.chartType).toBe('bar');
    expect(
      histSpec?.series?.[0]?.data.reduce((a, b) => (a ?? 0) + (b ?? 0), 0),
    ).toBe(4);
  });
});
