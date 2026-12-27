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

export interface AdaptiveGridAxisSpec {
  majorStep: number;
  minorStep: number;
  subdivisions: number;
  majorTicks: FormattedTick[];
  minorValues: number[];
  /** Smooth 0..1 opacity factor for minor grid lines based on screen pixel density */
  minorOpacityFactor: number;
  /** Human-readable step badge string (e.g. "1", "0.2", "0.02", "π/4") */
  stepLabel: string;
}

const GEOGEBRA_DECIMAL_MANTISSAS = [1, 2, 5, 10] as const;

/**
 * Picks the closest GeoGebra-standard 1–2–5 decade major step given a visible
 * world span and screen pixel width, with 5 clean minor subdivisions per cell.
 * Cascades seamlessly across zoom scales: ..., 50, 20, 10, 5, 2, 1, 0.5, 0.2,
 * 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001, ...
 */
export function pickGeoGebraMajorStep(
  span: number,
  pixelSpan: number,
  targetMajorPx = 72,
): number {
  if (!Number.isFinite(span) || span <= 0) return 1;
  const safePx = Math.max(120, pixelSpan);
  const idealStep = (span * Math.max(36, targetMajorPx)) / safePx;
  if (!Number.isFinite(idealStep) || idealStep <= 0) return 1;

  const exp = Math.floor(Math.log10(idealStep));
  const decade = Math.pow(10, exp);
  let bestStep = decade;
  let bestRatioDist = Infinity;

  for (const m of GEOGEBRA_DECIMAL_MANTISSAS) {
    const cand = m * decade;
    const px = (cand / span) * safePx;
    const dist = Math.max(
      px / targetMajorPx,
      targetMajorPx / Math.max(1e-6, px),
    );
    if (dist < bestRatioDist) {
      bestRatioDist = dist;
      bestStep = cand;
    }
  }
  return bestStep;
}

/**
 * Picks a zoom-adaptive radian (π-multiple) major step so zooming in/out
 * smoothly cascades: ..., 4π, 2π, π, π/2, π/4, π/6, π/12, π/24, ...
 */
function pickPiMajorStep(
  span: number,
  pixelSpan: number,
  targetMajorPx = 82,
): { step: number; subdivisions: number } {
  const safePx = Math.max(120, pixelSpan);
  const ideal = (span * Math.max(40, targetMajorPx)) / safePx;
  const piCandidates = [
    Math.PI / 24,
    Math.PI / 12,
    Math.PI / 6,
    Math.PI / 4,
    Math.PI / 2,
    Math.PI,
    2 * Math.PI,
    4 * Math.PI,
    8 * Math.PI,
    16 * Math.PI,
  ];
  let best = Math.PI;
  let bestDist = Infinity;
  for (const cand of piCandidates) {
    const dist = Math.max(cand / ideal, ideal / cand);
    if (dist < bestDist) {
      bestDist = dist;
      best = cand;
    }
  }
  if (ideal < Math.PI / 24) {
    return {
      step: pickGeoGebraMajorStep(span, safePx, targetMajorPx),
      subdivisions: 5,
    };
  }
  return { step: best, subdivisions: 4 };
}

/** Choose the spacing without generating and formatting ticks on camera movement. */
export function gridMajorStep(
  span: number,
  pixels: number,
  unit: MathTickUnit,
  target: number,
) {
  if (unit === 'log') return 10;
  if (unit === 'pi') return pickPiMajorStep(span, pixels, target).step;
  return pickGeoGebraMajorStep(span, pixels, target);
}

/**
 * Generates GeoGebra-grade major ticks + 5-subdivision minor grid coordinates
 * adapted directly to the live viewport bounds and pixel dimensions.
 */
export function computeAdaptiveGridAxis(options: {
  min: number;
  max: number;
  pixelSpan: number;
  tickUnit: MathTickUnit;
  targetMajorPx?: number;
  includeZero?: boolean;
}): AdaptiveGridAxisSpec {
  const {
    min,
    max,
    pixelSpan,
    tickUnit,
    targetMajorPx = 72,
    includeZero = false,
  } = options;

  const span = max - min;
  if (!Number.isFinite(span) || span <= 0) {
    return {
      majorStep: 1,
      minorStep: 0.2,
      subdivisions: 5,
      majorTicks: [],
      minorValues: [],
      minorOpacityFactor: 0,
      stepLabel: '1',
    };
  }

  if (tickUnit === 'log') {
    const vals = generateLogTicks({
      min: Math.max(1e-4, min),
      max: Math.max(10, max),
    });
    const minorValues: number[] = [];
    for (const v of vals) {
      for (let k = 2; k <= 9; k += 1) {
        const mv = v * k;
        if (mv >= min && mv <= max) minorValues.push(mv);
      }
    }
    return {
      majorStep: 10,
      minorStep: 1,
      subdivisions: 9,
      majorTicks: vals.map((v) => ({
        value: v,
        label: formatTickLabel(v, 'log'),
        isMajor: true,
      })),
      minorValues,
      minorOpacityFactor: 0.7,
      stepLabel: '10ⁿ',
    };
  }

  let majorStep: number;
  let subdivisions: number;
  let effectiveUnit: MathTickUnit = tickUnit;

  if (tickUnit === 'pi') {
    const picked = pickPiMajorStep(span, pixelSpan, targetMajorPx);
    majorStep = picked.step;
    subdivisions = picked.subdivisions;
    if (majorStep < Math.PI / 24 - 1e-9) {
      effectiveUnit = 'decimal';
    }
  } else {
    majorStep = pickGeoGebraMajorStep(span, pixelSpan, targetMajorPx);
    subdivisions = 5;
  }

  const minorStep = majorStep / subdivisions;
  const startMajorIdx = Math.floor(min / majorStep) - 1;
  const endMajorIdx = Math.ceil(max / majorStep) + 1;
  const majorTicks: FormattedTick[] = [];
  const majorCap = 96;

  for (
    let i = startMajorIdx;
    i <= endMajorIdx && majorTicks.length < majorCap;
    i += 1
  ) {
    const rawVal = i * majorStep;
    const cleanVal = Math.abs(rawVal) < majorStep * 1e-9 ? 0 : rawVal;
    if (
      cleanVal < min - majorStep * 1e-6 ||
      cleanVal > max + majorStep * 1e-6
    ) {
      continue;
    }
    if (!includeZero && cleanVal === 0) continue;
    majorTicks.push({
      value: cleanVal,
      label: formatTickLabel(cleanVal, effectiveUnit, majorStep),
      isMajor: true,
    });
  }

  const startMinorIdx = Math.floor(min / minorStep) - 1;
  const endMinorIdx = Math.ceil(max / minorStep) + 1;
  const minorValues: number[] = [];
  const minorCap = 420;
  for (
    let j = startMinorIdx;
    j <= endMinorIdx && minorValues.length < minorCap;
    j += 1
  ) {
    if (j % subdivisions === 0) continue; // skip major lines
    const rawVal = j * minorStep;
    if (rawVal < min - minorStep * 1e-6 || rawVal > max + minorStep * 1e-6) {
      continue;
    }
    minorValues.push(Math.abs(rawVal) < minorStep * 1e-9 ? 0 : rawVal);
  }

  const minorPx = (minorStep / span) * Math.max(120, pixelSpan);
  const minorOpacityFactor = Math.max(0, Math.min(1, (minorPx - 4) / 7));

  return {
    majorStep,
    minorStep,
    subdivisions,
    majorTicks,
    minorValues,
    minorOpacityFactor,
    stepLabel: formatTickLabel(majorStep, effectiveUnit, majorStep),
  };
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

export function formatTickLabel(
  value: number,
  unit: MathTickUnit,
  stepHint?: number,
): string {
  if (Math.abs(value) < (stepHint ? stepHint * 1e-9 : 1e-15)) return '0';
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
  if (abs >= 1e6 || (abs > 0 && abs < 1e-4)) {
    const sigDigits = stepHint
      ? Math.max(
          1,
          Math.min(
            5,
            Math.round(Math.log10(abs / Math.max(1e-30, stepHint))) + 2,
          ),
        )
      : 3;
    const rawExp = value.toExponential(Math.max(0, sigDigits - 1));
    const [mStr, eStr] = rawExp.split('e');
    const cleanM = Number(mStr).toString();
    const expNum = Number(eStr ?? '0');
    return `${cleanM}E${expNum}`;
  }
  if (Math.abs(value - Math.round(value)) < 1e-9) {
    return String(Math.round(value));
  }
  const decimals = stepHint
    ? Math.max(0, Math.min(8, Math.ceil(-Math.log10(stepHint)) + 1))
    : 5;
  return Number(value.toFixed(decimals)).toString();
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
