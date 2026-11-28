import type { CodeLabTableOutput } from '../terminal-codelab-model';

type QuantTableColumn = CodeLabTableOutput['columns'][number];

/* ==========================================================================
   Seamind Quant Data Grid — Pure Virtualization, Type & Summary Engine
   Zero React dependencies, O(1) windowing, single-pass O(N) column telemetry.
   ========================================================================== */

export interface VirtualWindowRange {
  startIndex: number;
  endIndex: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
  totalHeightPx: number;
}

export function computeVirtualWindow(
  totalRows: number,
  scrollTop: number,
  viewportHeight: number,
  rowHeight = 27,
  overscan = 8,
): VirtualWindowRange {
  if (totalRows <= 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      totalHeightPx: 0,
    };
  }
  const safeRowH = Math.max(16, rowHeight);
  const safeViewportH = Math.max(safeRowH, viewportHeight);
  const safeScroll = Math.max(0, scrollTop);
  const visibleStart = Math.floor(safeScroll / safeRowH);
  const visibleCount = Math.ceil(safeViewportH / safeRowH);

  const startIndex = Math.max(0, visibleStart - overscan);
  const endIndex = Math.min(totalRows, visibleStart + visibleCount + overscan);
  const topSpacerPx = startIndex * safeRowH;
  const bottomSpacerPx = Math.max(0, (totalRows - endIndex) * safeRowH);

  return {
    startIndex,
    endIndex,
    topSpacerPx,
    bottomSpacerPx,
    totalHeightPx: totalRows * safeRowH,
  };
}

export type QuantTypeFamily = 'num' | 'date' | 'bool' | 'text';

export interface AbbreviatedSqlType {
  label: string;
  family: QuantTypeFamily;
}

export function abbreviateSqlType(rawType?: string): AbbreviatedSqlType {
  const t = (rawType ?? '').trim().toUpperCase();
  if (!t) return { label: 'ANY', family: 'text' };
  if (
    t.includes('INT') ||
    t.includes('SERIAL') ||
    t === 'BIGINT' ||
    t === 'SMALLINT'
  ) {
    return { label: 'INT', family: 'num' };
  }
  if (
    t.includes('NUM') ||
    t.includes('DEC') ||
    t.includes('MONEY') ||
    t.includes('FLOAT') ||
    t.includes('DOUBLE') ||
    t.includes('REAL')
  ) {
    return { label: 'NUM', family: 'num' };
  }
  if (t.includes('TIMESTAMP') || t.includes('DATETIME')) {
    return { label: 'TS', family: 'date' };
  }
  if (t.includes('DATE') || t.includes('TIME')) {
    return { label: 'DATE', family: 'date' };
  }
  if (t.includes('BOOL')) {
    return { label: 'BOOL', family: 'bool' };
  }
  if (t.includes('JSON')) {
    return { label: 'JSON', family: 'text' };
  }
  if (t.includes('CHAR') || t.includes('TEXT') || t.includes('STR')) {
    return { label: 'STR', family: 'text' };
  }
  return { label: t.slice(0, 4), family: 'text' };
}

export interface QuantColumnSummary {
  totalCount: number;
  nonNullCount: number;
  nullCount: number;
  nullRate: number;
  distinctCount: number;
  isNumeric: boolean;
  min?: number;
  max?: number;
  mean?: number;
  sum?: number;
  minText?: string;
  maxText?: string;
}

function parseFiniteNumeric(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    if (!/^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(trimmed)) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Single-pass O(N) quantitative telemetry for any visible column slice.
 */
export function computeQuantColumnSummary(
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  colIdx: number,
  dataType?: string,
): QuantColumnSummary {
  const totalCount = rows.length;
  const typeInfo = abbreviateSqlType(dataType);
  let nonNullCount = 0;
  let numericCount = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let sum = 0;
  let minText: string | undefined;
  let maxText: string | undefined;
  const distinct = new Set<string>();

  for (let i = 0; i < totalCount; i += 1) {
    const raw = rows[i]?.[colIdx];
    if (raw === null || raw === undefined || raw === '') continue;
    nonNullCount += 1;
    const str = String(raw);
    if (distinct.size < 50_000) distinct.add(str);

    const parsedNum =
      typeof raw === 'number'
        ? Number.isFinite(raw)
          ? raw
          : null
        : typeInfo.family === 'num'
          ? parseFiniteNumeric(raw)
          : null;
    if (parsedNum !== null) {
      numericCount += 1;
      if (parsedNum < min) min = parsedNum;
      if (parsedNum > max) max = parsedNum;
      sum += parsedNum;
    } else {
      if (minText === undefined || str < minText) minText = str;
      if (maxText === undefined || str > maxText) maxText = str;
    }
  }

  const nullCount = totalCount - nonNullCount;
  const nullRate = totalCount > 0 ? nullCount / totalCount : 0;
  const isNumeric =
    nonNullCount > 0 &&
    (typeInfo.family === 'num' || numericCount / nonNullCount >= 0.85) &&
    numericCount > 0;

  if (isNumeric) {
    return {
      totalCount,
      nonNullCount,
      nullCount,
      nullRate,
      distinctCount: distinct.size,
      isNumeric: true,
      min,
      max,
      sum,
      mean: sum / numericCount,
    };
  }

  return {
    totalCount,
    nonNullCount,
    nullCount,
    nullRate,
    distinctCount: distinct.size,
    isNumeric: false,
    minText,
    maxText,
  };
}

/** Formats a summary stat number cleanly for the compact institutional footer. */
export function formatQuantStatValue(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs === 0) return '0';
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (Number.isInteger(n)) return n.toLocaleString('en-US');
  if (abs >= 1000) {
    return n.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  if (abs >= 1) return n.toFixed(4).replace(/\.?0+$/, '');
  return n.toFixed(6).replace(/\.?0+$/, '');
}

/** Formats a table as Excel/Sheets-ready TSV. */
export function formatTableToTsv(
  columns: readonly QuantTableColumn[],
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
): string {
  if (columns.length === 0) return '';
  const escape = (v: unknown) =>
    v === null || v === undefined
      ? ''
      : String(v).replace(/\r?\n/g, ' ').replace(/\t/g, ' ');
  const header = columns.map((c) => escape(c.name)).join('\t');
  const body = rows.map((row) =>
    columns.map((_, idx) => escape(row[idx])).join('\t'),
  );
  return [header, ...body].join('\n');
}
