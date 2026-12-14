import type { MathTickUnit } from './math-scene-types';

/**
 * TypeScript port & refinement of MathBox's `util/ticks.js`.
 * Generates human-friendly, zoom-adaptive linear/log/radian(π) ticks.
 */
export interface TickGenerationOptions {
  min: number;
  max: number;
  targetCount?: number;
  unit?: number;
  base?: number;
  factor?: number;
  includeStart?: boolean;
  includeEnd?: boolean;
  includeZero?: boolean;
  nice?: boolean;
}

export interface FormattedTick {
  value: number;
  label: string;
  isMajor: boolean;
}

export function generateLinearTicks(options: TickGenerationOptions): number[] {
  const {
    min: rawMin,
    max: rawMax,
    targetCount = 10,
    unit = 1,
    base = 10,
    factor = 1,
    includeStart = true,
    includeEnd = true,
    includeZero = true,
    nice = true,
  } = options;

  if (
    !Number.isFinite(rawMin) ||
    !Number.isFinite(rawMax) ||
    rawMax <= rawMin
  ) {
    return [];
  }
  const n = Math.max(2, Math.min(80, Math.round(targetCount)));
  const span = rawMax - rawMin;
  const ideal = span / n;

  if (!nice) {
    const out: number[] = [];
    for (let i = 0; i <= n; i += 1) {
      if (!includeStart && i === 0) continue;
      if (!includeEnd && i === n) continue;
      const v = rawMin + i * ideal;
      if (!includeZero && Math.abs(v) < 1e-12) continue;
      out.push(v);
    }
    return out;
  }

  const safeUnit = unit > 0 ? unit : 1;
  const safeBase = base >= 2 ? base : 10;
  const ref =
    safeUnit *
    Math.pow(
      safeBase,
      Math.floor(Math.log(ideal / safeUnit) / Math.log(safeBase)),
    );

  const factors =
    safeBase % 2 === 0
      ? [safeBase / 2, 1, 0.5, 0.25]
      : safeBase % 3 === 0
        ? [safeBase / 3, 1, 1 / 3]
        : [1];

  let bestDist = Infinity;
  let step = ref;
  for (const mult of factors) {
    const cand = ref * mult;
    if (cand <= 0) continue;
    const ratio = cand / ideal;
    const dist = Math.max(ratio, 1 / ratio);
    if (dist < bestDist) {
      bestDist = dist;
      step = cand;
    }
  }
  step *= factor;
  if (!Number.isFinite(step) || step <= 1e-12) return [];

  const startIdx = Math.ceil(rawMin / step - 1e-9 + (includeStart ? 0 : 1));
  const endIdx = Math.floor(rawMax / step + 1e-9 - (includeEnd ? 0 : 1));
  const ticks: number[] = [];
  const cap = 120;
  for (let i = startIdx; i <= endIdx && ticks.length < cap; i += 1) {
    const v = i * step;
    const clean = Math.abs(v) < step * 1e-9 ? 0 : v;
    if (!includeZero && clean === 0) continue;
    ticks.push(clean);
  }
  return ticks;
}

export function generateLogTicks(options: {
  min: number;
  max: number;
  base?: number;
}): number[] {
  const { min, max, base = 10 } = options;
  const safeMin = Math.max(1e-6, min);
  const safeMax = Math.max(safeMin * base, max);
  const pMin = Math.floor(Math.log(safeMin) / Math.log(base));
  const pMax = Math.ceil(Math.log(safeMax) / Math.log(base));
  const ticks: number[] = [];
  for (let p = pMin; p <= pMax && ticks.length < 48; p += 1) {
    const val = Math.pow(base, p);
    if (val >= safeMin * (1 - 1e-9) && val <= safeMax * (1 + 1e-9)) {
      ticks.push(val);
    }
  }
  return ticks;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y > 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

const SUPERSCRIPT_DIGITS: Record<string, string> = {
  '-': '⁻',
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
};

function toSuperscript(n: number): string {
  return String(n)
    .split('')
    .map((ch) => SUPERSCRIPT_DIGITS[ch] ?? ch)
    .join('');
}

export function formatPiMultiple(value: number): string {
  if (Math.abs(value) < 1e-9) return '0';
  const ratio = value / Math.PI;
  const denoms = [1, 2, 3, 4, 6, 8, 12];
  for (const d of denoms) {
    const num = Math.round(ratio * d);
    if (Math.abs(ratio - num / d) < 1e-4) {
      if (num === 0) return '0';
      const g = gcd(num, d);
      const sn = num / g;
      const sd = d / g;
      const sign = sn < 0 ? '-' : '';
      const absN = Math.abs(sn);
      if (sd === 1) {
        return absN === 1 ? `${sign}π` : `${sign}${absN}π`;
      }
      return absN === 1 ? `${sign}π/${sd}` : `${sign}${absN}π/${sd}`;
    }
  }
  return `${ratio.toFixed(2)}π`;
}

export function formatTickLabel(value: number, unit: MathTickUnit): string {
  if (Math.abs(value) < 1e-10) return '0';
  if (unit === 'pi') return formatPiMultiple(value);
  if (unit === 'log') {
    const exp = Math.round(Math.log10(Math.abs(value)));
    if (
      Math.abs(Math.pow(10, exp) - Math.abs(value)) <
      Math.abs(value) * 1e-4
    ) {
      if (exp === 0) return '1';
      if (exp === 1) return '10';
      return `10${toSuperscript(exp)}`;
    }
  }
  const abs = Math.abs(value);
  if (abs >= 10000 || (abs > 0 && abs < 1e-3)) {
    return value.toExponential(1);
  }
  if (Math.abs(value - Math.round(value)) < 1e-6) {
    return String(Math.round(value));
  }
  return Number(value.toFixed(3)).toString();
}

export function generateFormattedAxisTicks(options: {
  min: number;
  max: number;
  tickUnit: MathTickUnit;
  targetCount?: number;
  includeZero?: boolean;
}): FormattedTick[] {
  const { min, max, tickUnit, targetCount = 8, includeZero = false } = options;
  if (tickUnit === 'log') {
    const vals = generateLogTicks({
      min: Math.max(0.01, min),
      max: Math.max(10, max),
    });
    return vals.map((v) => ({
      value: v,
      label: formatTickLabel(v, 'log'),
      isMajor: true,
    }));
  }
  const vals = generateLinearTicks({
    min,
    max,
    targetCount,
    unit: tickUnit === 'pi' ? Math.PI : 1,
    base: tickUnit === 'pi' ? 2 : 10,
    includeZero,
  });
  return vals.map((v) => ({
    value: v,
    label: formatTickLabel(v, tickUnit),
    isMajor: true,
  }));
}
