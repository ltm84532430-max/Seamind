import { describe, expect, it } from 'vitest';
import {
  abbreviateSqlType,
  computeQuantColumnSummary,
  computeVirtualWindow,
  formatQuantStatValue,
  formatTableToTsv,
} from '../src/terminal/codelab-ui/quant-grid-model';

describe('Institutional Quant Data Grid Model', () => {
  it('computes bounded virtual windows in O(1) across 1,000+ row results', () => {
    // Top of 1,000-row table
    const top = computeVirtualWindow(1000, 0, 324, 27, 8);
    expect(top.startIndex).toBe(0);
    expect(top.endIndex).toBe(20);
    expect(top.topSpacerPx).toBe(0);
    expect(top.totalHeightPx).toBe(27_000);
    expect(top.bottomSpacerPx).toBe((1000 - 20) * 27);

    // Mid-table scroll
    const mid = computeVirtualWindow(1000, 27 * 400, 270, 27, 6);
    expect(mid.startIndex).toBe(394);
    expect(mid.endIndex).toBe(416);
    expect(mid.topSpacerPx).toBe(394 * 27);
    expect(mid.bottomSpacerPx).toBe((1000 - 416) * 27);

    // Empty table edge case
    const empty = computeVirtualWindow(0, 100, 300);
    expect(empty.startIndex).toBe(0);
    expect(empty.endIndex).toBe(0);
    expect(empty.totalHeightPx).toBe(0);
  });

  it('computes accurate single-pass numeric and date column summaries including null rates', () => {
    const rows: unknown[][] = [
      ['1981-02-11', 0.118304, 13843200],
      ['1981-02-12', 0.117188, 14560000],
      ['1981-02-13', null, 11155200],
      ['1981-02-17', '0.116629', 12275200],
    ];

    const closeStats = computeQuantColumnSummary(rows, 1, 'NUMERIC');
    expect(closeStats.isNumeric).toBe(true);
    expect(closeStats.totalCount).toBe(4);
    expect(closeStats.nonNullCount).toBe(3);
    expect(closeStats.nullCount).toBe(1);
    expect(closeStats.nullRate).toBeCloseTo(0.25, 5);
    expect(closeStats.min).toBeCloseTo(0.116629, 6);
    expect(closeStats.max).toBeCloseTo(0.118304, 6);
    expect(closeStats.mean).toBeCloseTo(
      (0.118304 + 0.117188 + 0.116629) / 3,
      6,
    );

    const dateStats = computeQuantColumnSummary(rows, 0, 'DATE');
    expect(dateStats.isNumeric).toBe(false);
    expect(dateStats.minText).toBe('1981-02-11');
    expect(dateStats.maxText).toBe('1981-02-17');
    expect(dateStats.distinctCount).toBe(4);
  });

  it('abbreviates verbose SQL types and formats compact quantitative stat values and TSV', () => {
    expect(abbreviateSqlType('DOUBLE PRECISION')).toEqual({
      label: 'NUM',
      family: 'num',
    });
    expect(abbreviateSqlType('TIMESTAMP WITHOUT TIME ZONE')).toEqual({
      label: 'TS',
      family: 'date',
    });
    expect(abbreviateSqlType('BIGINT')).toEqual({
      label: 'INT',
      family: 'num',
    });
    expect(abbreviateSqlType('CHARACTER VARYING')).toEqual({
      label: 'STR',
      family: 'text',
    });

    expect(formatQuantStatValue(14_560_000)).toBe('14.56M');
    expect(formatQuantStatValue(0.118304)).toBe('0.118304');
    expect(formatQuantStatValue(252)).toBe('252');

    const tsv = formatTableToTsv(
      [
        { name: 'symbol', dataType: 'TEXT' },
        { name: 'close', dataType: 'NUMERIC' },
      ],
      [
        ['AAPL', 228.5],
        ['MSFT', null],
      ],
    );
    expect(tsv).toBe('symbol\tclose\nAAPL\t228.5\nMSFT\t');
  });
});
