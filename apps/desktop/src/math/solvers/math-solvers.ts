import { compileField, type Field } from './multivariable';
import type {
  CalculusConfig,
  Gradient3dConfig,
  GradientOptimizerKind,
  GraphTheoryConfig,
  LinearAlgebraConfig,
  ProbabilityConfig,
  VectorField3dConfig,
} from '../domain/math-studio-types';
import {
  createBytecodeEvaluator,
  gaussKronrod15,
} from '../engines/math-bytecode-vm';

/* ============================================================================
 * 1. Compiled Stack-Bytecode Expression Evaluator (delegated to math-bytecode-vm)
 * ============================================================================ */

export type CompiledMathFn = (vars: Record<string, number>) => number;

export function compileMathExpression(
  expression: string,
  allowedVars: readonly string[] = ['x', 'y', 'z', 't'],
): CompiledMathFn {
  return createBytecodeEvaluator(expression, allowedVars);
}

/* ============================================================================
 * 2. Calculus Solver (Curves, Tangents, Riemann Sums, Simpson Integral, Fourier)
 * ============================================================================ */

export interface RiemannRect {
  x0: number;
  x1: number;
  sampleX: number;
  height: number;
}

export interface CalculusResult {
  ok: boolean;
  error?: string;
  curvePoints: Array<[number, number | null]>;
  derivativePoints: Array<[number, number | null]>;
  tangentLine: Array<[number, number]>;
  tangentPoint: {
    x: number;
    y: number;
    slope: number;
    secondDeriv: number;
  } | null;
  riemannRects: RiemannRect[];
  riemannSum: number;
  simpsonIntegral: number;
  fourierTarget: Array<[number, number]>;
  fourierApprox: Array<[number, number]>;
  fourierL2Error: number;
  latex: string;
}

function evalFourierWave(
  wave: CalculusConfig['fourierWave'],
  x: number,
): number {
  const wrapped =
    ((((x + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
  if (wave === 'square') return wrapped >= 0 ? 1 : -1;
  if (wave === 'sawtooth') return wrapped / Math.PI;
  return 1 - (2 * Math.abs(wrapped)) / Math.PI;
}

function evalFourierSeries(
  wave: CalculusConfig['fourierWave'],
  x: number,
  terms: number,
): number {
  let sum = 0;
  const nMax = Math.max(1, Math.min(40, Math.round(terms)));
  if (wave === 'square') {
    for (let k = 0; k < nMax; k += 1) {
      const n = 2 * k + 1;
      sum += (4 / (Math.PI * n)) * Math.sin(n * x);
    }
    return sum;
  }
  if (wave === 'sawtooth') {
    for (let n = 1; n <= nMax; n += 1) {
      sum += ((2 * Math.pow(-1, n + 1)) / (Math.PI * n)) * Math.sin(n * x);
    }
    return sum;
  }
  // Triangle wave
  for (let k = 0; k < nMax; k += 1) {
    const n = 2 * k + 1;
    sum += (8 / (Math.PI * Math.PI * n * n)) * Math.cos(n * x);
  }
  return sum;
}

export function solveCalculus(config: CalculusConfig): CalculusResult {
  const xMin = Math.min(config.xMin, config.xMax - 0.5);
  const xMax = Math.max(config.xMax, xMin + 0.5);

  if (config.mode === 'fourier') {
    const samples = 240;
    const fourierTarget: Array<[number, number]> = [];
    const fourierApprox: Array<[number, number]> = [];
    let sqErr = 0;
    for (let i = 0; i <= samples; i += 1) {
      const x = xMin + ((xMax - xMin) * i) / samples;
      const target = evalFourierWave(config.fourierWave, x);
      const approx = evalFourierSeries(
        config.fourierWave,
        x,
        config.fourierTerms,
      );
      fourierTarget.push([x, target]);
      fourierApprox.push([x, approx]);
      sqErr += (target - approx) * (target - approx);
    }
    const waveLatex =
      config.fourierWave === 'square'
        ? `f_N(x) = \\frac{4}{\\pi}\\sum_{k=0}^{${config.fourierTerms - 1}} \\frac{\\sin((2k+1)x)}{2k+1}`
        : config.fourierWave === 'sawtooth'
          ? `f_N(x) = \\frac{2}{\\pi}\\sum_{n=1}^{${config.fourierTerms}} \\frac{(-1)^{n+1}\\sin(nx)}{n}`
          : `f_N(x) = \\frac{8}{\\pi^2}\\sum_{k=0}^{${config.fourierTerms - 1}} \\frac{\\cos((2k+1)x)}{(2k+1)^2}`;
    return {
      ok: true,
      curvePoints: [],
      derivativePoints: [],
      tangentLine: [],
      tangentPoint: null,
      riemannRects: [],
      riemannSum: 0,
      simpsonIntegral: 0,
      fourierTarget,
      fourierApprox,
      fourierL2Error: Math.sqrt(sqErr / (samples + 1)),
      latex: waveLatex,
    };
  }

  let fn: CompiledMathFn;
  try {
    fn = compileMathExpression(config.expression, ['x']);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      curvePoints: [],
      derivativePoints: [],
      tangentLine: [],
      tangentPoint: null,
      riemannRects: [],
      riemannSum: 0,
      simpsonIntegral: 0,
      fourierTarget: [],
      fourierApprox: [],
      fourierL2Error: 0,
      latex: `f(x) = \\text{表达式语法错误}`,
    };
  }

  const samples = 220;
  const h = 1e-4;
  const curvePoints: Array<[number, number | null]> = [];
  const derivativePoints: Array<[number, number | null]> = [];
  for (let i = 0; i <= samples; i += 1) {
    const x = xMin + ((xMax - xMin) * i) / samples;
    const y = fn({ x });
    curvePoints.push([x, Number.isFinite(y) ? y : null]);
    const yPlus = fn({ x: x + h });
    const yMinus = fn({ x: x - h });
    const d = (yPlus - yMinus) / (2 * h);
    derivativePoints.push([
      x,
      Number.isFinite(d) && Math.abs(d) < 1e4 ? d : null,
    ]);
  }

  // Tangent at tangentX
  const tx = Math.max(xMin, Math.min(xMax, config.tangentX));
  const ty = fn({ x: tx });
  const slope = (fn({ x: tx + h }) - fn({ x: tx - h })) / (2 * h);
  const secondDeriv =
    (fn({ x: tx + h }) - 2 * ty + fn({ x: tx - h })) / (h * h);
  const span = (xMax - xMin) * 0.28;
  const tangentPoint =
    Number.isFinite(ty) && Number.isFinite(slope)
      ? {
          x: tx,
          y: ty,
          slope,
          secondDeriv: Number.isFinite(secondDeriv) ? secondDeriv : 0,
        }
      : null;
  const tangentLine: Array<[number, number]> = tangentPoint
    ? [
        [tx - span, ty - slope * span],
        [tx + span, ty + slope * span],
      ]
    : [];

  // Riemann sum & Simpson's rule on [a, b]
  const a = config.integralA;
  const b = config.integralB;
  const steps = Math.max(1, Math.min(120, Math.round(config.riemannSteps)));
  const dx = (b - a) / steps;
  const riemannRects: RiemannRect[] = [];
  let riemannSum = 0;
  for (let i = 0; i < steps; i += 1) {
    const x0 = a + i * dx;
    const x1 = x0 + dx;
    const sampleX =
      config.riemannMethod === 'left'
        ? x0
        : config.riemannMethod === 'right'
          ? x1
          : (x0 + x1) * 0.5;
    const height = fn({ x: sampleX });
    if (Number.isFinite(height)) {
      riemannRects.push({ x0, x1, sampleX, height });
      riemannSum += height * dx;
    }
  }

  // Institutional Adaptive 15-Point Gauss-Kronrod Quadrature (QUADPACK G7-K15)
  const simpsonIntegral = gaussKronrod15((x) => fn({ x }), a, b, 1e-9, 10);

  const latex =
    config.mode === 'integral'
      ? `\\int_{${a.toFixed(2)}}^{${b.toFixed(2)}} \\left(${exprToLatex(config.expression)}\\right)\\,dx \\approx ${simpsonIntegral.toFixed(4)}`
      : `f'(x_0) = ${tangentPoint ? tangentPoint.slope.toFixed(4) : '\\text{NaN}'}, \\quad x_0 = ${tx.toFixed(2)}`;

  return {
    ok: true,
    curvePoints,
    derivativePoints,
    tangentLine,
    tangentPoint,
    riemannRects,
    riemannSum,
    simpsonIntegral,
    fourierTarget: [],
    fourierApprox: [],
    fourierL2Error: 0,
    latex,
  };
}

/* ============================================================================
 * 3. Linear Algebra Solver (2x2 & 3x3 Det, Trace, Eigenvalues/vectors, Morph)
 * ============================================================================ */

export interface EigenInfo {
  real: number;
  imag: number;
  vector?: [number, number, number];
}

export interface Svd2dResult {
  sigma1: number;
  sigma2: number;
  conditionNumber: number;
  v1: [number, number];
  v2: [number, number];
  u1: [number, number];
  u2: [number, number];
  unitCircle: Array<[number, number]>;
  transformedEllipse: Array<[number, number]>;
}

export interface LinearAlgebraResult {
  dimension: 2 | 3;
  determinant: number;
  trace: number;
  interpolated: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ];
  basisI: [number, number, number];
  basisJ: [number, number, number];
  basisK: [number, number, number];
  transformedVectors: Array<{
    id: string;
    label: string;
    color: string;
    original: [number, number, number];
    current: [number, number, number];
    final: [number, number, number];
  }>;
  eigen: EigenInfo[];
  svd2d?: Svd2dResult;
  latex: string;
}

export function matMulVec3(
  m: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ],
  v: [number, number, number],
): [number, number, number] {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

function normalizeVec3(v: [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-10) return [1, 0, 0];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function solve2x2Eigen(
  a: number,
  b: number,
  c: number,
  d: number,
): EigenInfo[] {
  const tr = a + d;
  const det = a * d - b * c;
  const disc = tr * tr - 4 * det;
  if (disc < -1e-9) {
    const re = tr / 2;
    const im = Math.sqrt(-disc) / 2;
    return [
      { real: re, imag: im },
      { real: re, imag: -im },
    ];
  }
  const sqrtD = Math.sqrt(Math.max(0, disc));
  const l1 = (tr + sqrtD) / 2;
  const l2 = (tr - sqrtD) / 2;

  const findVec = (
    lambda: number,
    fallback: [number, number, number],
  ): [number, number, number] => {
    // (A - lambda I)v = 0
    if (Math.abs(b) > 1e-8) return normalizeVec3([b, lambda - a, 0]);
    if (Math.abs(c) > 1e-8) return normalizeVec3([lambda - d, c, 0]);
    if (Math.abs(a - lambda) < 1e-8 && Math.abs(d - lambda) >= 1e-8)
      return [1, 0, 0];
    if (Math.abs(d - lambda) < 1e-8 && Math.abs(a - lambda) >= 1e-8)
      return [0, 1, 0];
    return fallback;
  };

  const v1 = findVec(l1, [1, 0, 0]);
  const v2 =
    Math.abs(l1 - l2) < 1e-7 && Math.abs(b) < 1e-8 && Math.abs(c) < 1e-8
      ? ([0, 1, 0] as [number, number, number])
      : findVec(l2, [0, 1, 0]);
  return [
    { real: l1, imag: 0, vector: v1 },
    { real: l2, imag: 0, vector: v2 },
  ];
}

/**
 * Symmetric 3x3 Jacobi eigensolver (guarantees orthogonal eigenvectors at ~1e-12
 * precision even when eigenvalues are repeated).
 */
function jacobiSymmetric3x3(
  m: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ],
): EigenInfo[] {
  const A = [
    [m[0][0], m[0][1], m[0][2]],
    [m[1][0], m[1][1], m[1][2]],
    [m[2][0], m[2][1], m[2][2]],
  ];
  const V = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let iter = 0; iter < 36; iter += 1) {
    let p = 0;
    let q = 1;
    let maxOff = Math.abs(A[0]![1]!);
    if (Math.abs(A[0]![2]!) > maxOff) {
      maxOff = Math.abs(A[0]![2]!);
      p = 0;
      q = 2;
    }
    if (Math.abs(A[1]![2]!) > maxOff) {
      maxOff = Math.abs(A[1]![2]!);
      p = 1;
      q = 2;
    }
    if (maxOff < 1e-12) break;

    const app = A[p]![p]!;
    const aqq = A[q]![q]!;
    const apq = A[p]![q]!;
    const tau = (aqq - app) / (2 * apq);
    const t =
      tau >= 0
        ? 1 / (tau + Math.sqrt(1 + tau * tau))
        : -1 / (-tau + Math.sqrt(1 + tau * tau));
    const c = 1 / Math.sqrt(1 + t * t);
    const s = t * c;

    A[p]![p] = app - t * apq;
    A[q]![q] = aqq + t * apq;
    A[p]![q] = 0;
    A[q]![p] = 0;

    for (let r = 0; r < 3; r += 1) {
      if (r === p || r === q) continue;
      const arp = A[r]![p]!;
      const arq = A[r]![q]!;
      A[r]![p] = c * arp - s * arq;
      A[p]![r] = A[r]![p]!;
      A[r]![q] = s * arp + c * arq;
      A[q]![r] = A[r]![q]!;
    }
    for (let r = 0; r < 3; r += 1) {
      const vrp = V[r]![p]!;
      const vrq = V[r]![q]!;
      V[r]![p] = c * vrp - s * vrq;
      V[r]![q] = s * vrp + c * vrq;
    }
  }

  return [0, 1, 2]
    .map((idx) => ({
      real: A[idx]![idx]!,
      imag: 0,
      vector: [V[0]![idx]!, V[1]![idx]!, V[2]![idx]!] as [
        number,
        number,
        number,
      ],
    }))
    .sort((x, y) => y.real - x.real);
}

/**
 * Find eigenvalues/eigenvectors of a 3x3 matrix:
 * - If symmetric: exact Jacobi rotation (orthogonal eigenvectors even on repeated roots)
 * - Otherwise: trigonometric Cardano formula + null-space cross product
 */
function solve3x3Eigen(
  m: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ],
): EigenInfo[] {
  const [r0, r1, r2] = m;
  if (
    Math.abs(r0[1] - r1[0]) < 1e-8 &&
    Math.abs(r0[2] - r2[0]) < 1e-8 &&
    Math.abs(r1[2] - r2[1]) < 1e-8
  ) {
    return jacobiSymmetric3x3(m);
  }
  const tr = r0[0] + r1[1] + r2[2];
  const m01 = r0[0] * r1[1] - r0[1] * r1[0];
  const m02 = r0[0] * r2[2] - r0[2] * r2[0];
  const m12 = r1[1] * r2[2] - r1[2] * r2[1];
  const sumMinors = m01 + m02 + m12;
  const det =
    r0[0] * (r1[1] * r2[2] - r1[2] * r2[1]) -
    r0[1] * (r1[0] * r2[2] - r1[2] * r2[0]) +
    r0[2] * (r1[0] * r2[1] - r1[1] * r2[0]);

  // λ³ - tr*λ² + sumMinors*λ - det = 0
  // Depressed cubic: y³ + p*y + q = 0 where λ = y + tr/3
  const p = sumMinors - (tr * tr) / 3;
  const q = (-2 * tr * tr * tr) / 27 + (tr * sumMinors) / 3 - det;
  const disc = (q * q) / 4 + (p * p * p) / 27;

  const cross = (
    u: [number, number, number],
    v: [number, number, number],
  ): [number, number, number] => [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];

  const nullVec = (lambda: number): [number, number, number] | undefined => {
    const a0: [number, number, number] = [r0[0] - lambda, r0[1], r0[2]];
    const a1: [number, number, number] = [r1[0], r1[1] - lambda, r1[2]];
    const a2: [number, number, number] = [r2[0], r2[1], r2[2] - lambda];
    const candidates = [cross(a0, a1), cross(a0, a2), cross(a1, a2)];
    let best = candidates[0]!;
    let bestLen = Math.hypot(best[0], best[1], best[2]);
    for (const c of candidates) {
      const len = Math.hypot(c[0], c[1], c[2]);
      if (len > bestLen) {
        best = c;
        bestLen = len;
      }
    }
    if (bestLen > 1e-7) return normalizeVec3(best);
    // Rank <= 1 (repeated eigenvalue): pick any vector orthogonal to largest non-zero row
    const rows = [a0, a1, a2];
    const row = rows.reduce((acc, cur) =>
      Math.hypot(...cur) > Math.hypot(...acc) ? cur : acc,
    );
    if (Math.hypot(...row) < 1e-7) return [1, 0, 0];
    const perp: [number, number, number] =
      Math.abs(row[0]) < Math.abs(row[2])
        ? [0, -row[2], row[1]]
        : [-row[1], row[0], 0];
    return normalizeVec3(perp);
  };

  if (disc > 1e-9) {
    // 1 real root + 2 complex conjugate roots
    const sqrtD = Math.sqrt(disc);
    const u = Math.cbrt(-q / 2 + sqrtD);
    const v = Math.cbrt(-q / 2 - sqrtD);
    const l1 = u + v + tr / 3;
    const re = -(u + v) / 2 + tr / 3;
    const im = ((u - v) * Math.sqrt(3)) / 2;
    return [
      { real: l1, imag: 0, vector: nullVec(l1) },
      { real: re, imag: Math.abs(im) },
      { real: re, imag: -Math.abs(im) },
    ];
  }

  // 3 real roots
  const r = Math.sqrt(Math.max(0, (-p * p * p) / 27));
  const phi =
    r > 1e-12 ? Math.acos(Math.max(-1, Math.min(1, -q / (2 * r)))) : 0;
  const amp = 2 * Math.cbrt(r);
  const roots = [
    amp * Math.cos(phi / 3) + tr / 3,
    amp * Math.cos((phi + 2 * Math.PI) / 3) + tr / 3,
    amp * Math.cos((phi + 4 * Math.PI) / 3) + tr / 3,
  ].sort((x, y) => y - x);

  return roots.map((lambda) => ({
    real: lambda,
    imag: 0,
    vector: nullVec(lambda),
  }));
}

export function solveLinearAlgebra(
  config: LinearAlgebraConfig,
): LinearAlgebraResult {
  const t = Math.max(0, Math.min(1, config.t));
  const m = config.matrix;
  const full: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ] =
    config.dimension === 2
      ? [
          [m[0][0], m[0][1], 0],
          [m[1][0], m[1][1], 0],
          [0, 0, 1],
        ]
      : [
          [m[0][0], m[0][1], m[0][2]],
          [m[1][0], m[1][1], m[1][2]],
          [m[2][0], m[2][1], m[2][2]],
        ];

  const interpolated: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ] = [
    [1 - t + t * full[0][0], t * full[0][1], t * full[0][2]],
    [t * full[1][0], 1 - t + t * full[1][1], t * full[1][2]],
    [t * full[2][0], t * full[2][1], 1 - t + t * full[2][2]],
  ];

  const determinant =
    config.dimension === 2
      ? full[0][0] * full[1][1] - full[0][1] * full[1][0]
      : full[0][0] * (full[1][1] * full[2][2] - full[1][2] * full[2][1]) -
        full[0][1] * (full[1][0] * full[2][2] - full[1][2] * full[2][0]) +
        full[0][2] * (full[1][0] * full[2][1] - full[1][1] * full[2][0]);

  const trace =
    config.dimension === 2
      ? full[0][0] + full[1][1]
      : full[0][0] + full[1][1] + full[2][2];

  const eigen =
    config.dimension === 2
      ? solve2x2Eigen(full[0][0], full[0][1], full[1][0], full[1][1])
      : solve3x3Eigen(full);

  let svd2d: Svd2dResult | undefined;
  if (config.dimension === 2) {
    const a = full[0][0];
    const b = full[0][1];
    const c = full[1][0];
    const d = full[1][1];
    // Symmetric G = A^T A = [[g11, g12], [g12, g22]]
    const g11 = a * a + c * c;
    const g12 = a * b + c * d;
    const g22 = b * b + d * d;
    const trG = g11 + g22;
    const diffG = g11 - g22;
    const rad = Math.hypot(diffG, 2 * g12);
    const l1 = Math.max(0, (trG + rad) * 0.5);
    const l2 = Math.max(0, (trG - rad) * 0.5);
    const sigma1 = Math.sqrt(l1);
    const sigma2 = Math.sqrt(l2);
    const theta = 0.5 * Math.atan2(2 * g12, diffG);
    const v1: [number, number] = [Math.cos(theta), Math.sin(theta)];
    const v2: [number, number] = [-Math.sin(theta), Math.cos(theta)];

    const av1: [number, number] = [
      a * v1[0] + b * v1[1],
      c * v1[0] + d * v1[1],
    ];
    const av2: [number, number] = [
      a * v2[0] + b * v2[1],
      c * v2[0] + d * v2[1],
    ];
    const u1: [number, number] =
      sigma1 > 1e-8 ? [av1[0] / sigma1, av1[1] / sigma1] : [1, 0];
    const u2: [number, number] =
      sigma2 > 1e-8 ? [av2[0] / sigma2, av2[1] / sigma2] : [-u1[1], u1[0]];

    const unitCircle: Array<[number, number]> = [];
    const transformedEllipse: Array<[number, number]> = [];
    const segs = 72;
    for (let i = 0; i <= segs; i += 1) {
      const ang = (2 * Math.PI * i) / segs;
      const cx = Math.cos(ang);
      const cy = Math.sin(ang);
      unitCircle.push([cx, cy]);
      const tv = matMulVec3(interpolated, [cx, cy, 0]);
      transformedEllipse.push([tv[0], tv[1]]);
    }

    svd2d = {
      sigma1,
      sigma2,
      conditionNumber: sigma2 > 1e-7 ? sigma1 / sigma2 : Infinity,
      v1,
      v2,
      u1,
      u2,
      unitCircle,
      transformedEllipse,
    };
  }

  const basisI = matMulVec3(interpolated, [1, 0, 0]);
  const basisJ = matMulVec3(interpolated, [0, 1, 0]);
  const basisK = matMulVec3(interpolated, [0, 0, 1]);

  const transformedVectors = config.vectors.map((vec) => {
    const orig: [number, number, number] =
      config.dimension === 2
        ? [vec.coords[0], vec.coords[1], 0]
        : [...vec.coords];
    return {
      id: vec.id,
      label: vec.label,
      color: vec.color,
      original: orig,
      current: matMulVec3(interpolated, orig),
      final: matMulVec3(full, orig),
    };
  });

  const latex =
    config.dimension === 2
      ? `A = \\begin{bmatrix} ${fmtNum(full[0][0])} & ${fmtNum(full[0][1])} \\\\ ${fmtNum(full[1][0])} & ${fmtNum(full[1][1])} \\end{bmatrix}, \\quad \\det(A) = ${fmtNum(determinant)}`
      : `A = \\begin{bmatrix} ${fmtNum(full[0][0])} & ${fmtNum(full[0][1])} & ${fmtNum(full[0][2])} \\\\ ${fmtNum(full[1][0])} & ${fmtNum(full[1][1])} & ${fmtNum(full[1][2])} \\\\ ${fmtNum(full[2][0])} & ${fmtNum(full[2][1])} & ${fmtNum(full[2][2])} \\end{bmatrix}, \\quad \\det(A) = ${fmtNum(determinant)}`;

  return {
    dimension: config.dimension,
    determinant,
    trace,
    interpolated,
    basisI,
    basisJ,
    basisK,
    transformedVectors,
    eigen,
    svd2d,
    latex,
  };
}

/* ============================================================================
 * 4. 3D Surface & Gradient Descent Solver (SGD / Momentum / Adam)
 * ============================================================================ */

export interface GradientStepPoint {
  step: number;
  x: number;
  y: number;
  z: number;
  gx: number;
  gy: number;
  gradNorm: number;
}

export interface Gradient3dResult {
  warning?: string;
  gaps?: Set<number>;
  ok: boolean;
  error?: string;
  xValues: number[];
  yValues: number[];
  zGrid: Array<Array<number | null>>;
  zMin: number;
  zMax: number;
  trajectories: Record<GradientOptimizerKind, GradientStepPoint[]>;
  latex: string;
}

export function solveGradient3d(
  config:
    | Omit<
        Gradient3dConfig,
        'currentStep' | 'optimizers' | 'showTangentPlane' | 'showContours'
      >
    | Gradient3dConfig,
): Gradient3dResult {
  let field: Field;
  try {
    field = compileField(config.expression);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      xValues: [],
      yValues: [],
      zGrid: [],
      zMin: 0,
      zMax: 1,
      trajectories: { sgd: [], momentum: [], adam: [] },
      latex: `z = \\text{表达式语法错误}`,
    };
  }

  const res = Math.max(12, Math.min(64, Math.round(config.resolution)));
  const xMin = Math.min(config.xMin, config.xMax - 0.5);
  const xMax = Math.max(config.xMax, xMin + 0.5);
  const yMin = Math.min(config.yMin, config.yMax - 0.5);
  const yMax = Math.max(config.yMax, yMin + 0.5);

  const xValues: number[] = [];
  const yValues: number[] = [];
  for (let i = 0; i < res; i += 1) {
    xValues.push(xMin + ((xMax - xMin) * i) / (res - 1));
    yValues.push(yMin + ((yMax - yMin) * i) / (res - 1));
  }

  const zGrid: Array<Array<number | null>> = [];
  let zMin = Infinity;
  let zMax = -Infinity;
  for (let r = 0; r < res; r += 1) {
    const row: Array<number | null> = [];
    for (let c = 0; c < res; c += 1) {
      const z = field.value(xValues[c]!, yValues[r]!);
      if (Number.isFinite(z)) {
        row.push(z);
        if (z < zMin) zMin = z;
        if (z > zMax) zMax = z;
      } else {
        row.push(null);
      }
    }
    zGrid.push(row);
  }
  if (!Number.isFinite(zMin) || !Number.isFinite(zMax)) {
    zMin = -1;
    zMax = 1;
  }

  const gaps = new Set<number>();
  if (field.guarded) {
    for (let r = 0; r < res - 1; r++)
      for (let c = 0; c < res - 1; c++) {
        const p = [c, c + 1, c + 1, c].map(
          (col, i) =>
            [xValues[col], yValues[r + (i >= 2 ? 1 : 0)], 0] as [
              number,
              number,
              number,
            ],
        );
        if (p.some((a, i) => !field.connected(a, p[(i + 1) % 4])))
          gaps.add(r * res + c);
      }
  }
  const warnings = new Set<string>();
  const limit = (value: number, min: number, max: number) => {
    if (value < min || value > max)
      warnings.add('轨迹受采样范围限制，边界停留不代表已收敛');
    return Math.max(min, Math.min(max, value));
  };
  const clampX = (x: number) => limit(x, xMin, xMax);
  const clampY = (y: number) => limit(y, yMin, yMax);
  const totalSteps = Math.max(5, Math.min(180, Math.round(config.steps)));
  const lr = Math.max(0.001, Math.min(1.5, config.learningRate));

  const runOptimizer = (kind: GradientOptimizerKind): GradientStepPoint[] => {
    let x = clampX(config.startX);
    let y = clampY(config.startY);
    let vx = 0;
    let vy = 0;
    let mx = 0;
    let my = 0;
    let sx = 0;
    let sy = 0;
    const beta1 = 0.9;
    const beta2 = 0.999;
    const adamEps = 1e-8;
    const path: GradientStepPoint[] = [];

    for (let step = 0; step <= totalSteps; step += 1) {
      const { value: z, dx: gx, dy: gy, status } = field.at(x, y);
      if (z === null || gx === null || gy === null) {
        warnings.add(kind + ' 第 ' + step + ' 步停止 · ' + status);
        break;
      }
      const previous = path.at(-1);
      if (
        previous &&
        !field.connected([previous.x, previous.y, 0], [x, y, 0])
      ) {
        warnings.add(kind + ' 第 ' + step + ' 步跨越断点，已停止');
        break;
      }
      if (status === '数值估计') warnings.add('部分梯度为数值估计');

      path.push({
        step,
        x,
        y,
        z,
        gx,
        gy,
        gradNorm: Math.hypot(gx, gy),
      });
      if (step === totalSteps) break;
      if (kind === 'sgd') {
        x = clampX(x - lr * gx);
        y = clampY(y - lr * gy);
      } else if (kind === 'momentum') {
        vx = 0.85 * vx + gx;
        vy = 0.85 * vy + gy;
        x = clampX(x - lr * vx);
        y = clampY(y - lr * vy);
      } else {
        const t = step + 1;
        mx = beta1 * mx + (1 - beta1) * gx;
        my = beta1 * my + (1 - beta1) * gy;
        sx = beta2 * sx + (1 - beta2) * gx * gx;
        sy = beta2 * sy + (1 - beta2) * gy * gy;
        const mxh = mx / (1 - Math.pow(beta1, t));
        const myh = my / (1 - Math.pow(beta1, t));
        const sxh = sx / (1 - Math.pow(beta2, t));
        const syh = sy / (1 - Math.pow(beta2, t));
        x = clampX(x - (lr * mxh) / (Math.sqrt(sxh) + adamEps));
        y = clampY(y - (lr * myh) / (Math.sqrt(syh) + adamEps));
      }
    }
    return path;
  };

  return {
    ok: true,
    gaps,
    xValues,
    yValues,
    zGrid,
    zMin,
    zMax,
    trajectories: {
      sgd: runOptimizer('sgd'),
      momentum: runOptimizer('momentum'),
      adam: runOptimizer('adam'),
    },
    warning: [...warnings].join(' · '),
    latex: `f(x,y) = ${exprToLatex(config.expression)}, \\quad \\theta_{t+1} = \\theta_t - \\eta \\nabla f(\\theta_t)`,
  };
}

/* ============================================================================
 * 5. Probability & Distributions Solver (PDF, CDF, P(a<=X<=b), Monte Carlo)
 * ============================================================================ */

export interface ProbabilityResult {
  discrete: boolean;
  xs: number[];
  pdf: number[];
  cdf: number[];
  shadedXs: number[];
  shadedPdf: Array<number | null>;
  histogramBins: Array<{ center: number; density: number }>;
  intervalProb: number;
  theoreticalMean: number;
  theoreticalStd: number;
  sampleMean: number;
  sampleStd: number;
  latex: string;
}

function erfApprox(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
    t;
  return sign * (1 - poly * Math.exp(-ax * ax));
}

function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm = z - 1;
  let x = p[0]!;
  for (let i = 1; i < g + 2; i += 1) x += p[i]! / (zm + i);
  const t = zm + g + 0.5;
  return (
    0.5 * Math.log(2 * Math.PI) + (zm + 0.5) * Math.log(t) - t + Math.log(x)
  );
}

function logComb(n: number, k: number): number {
  if (k < 0 || k > n) return -Infinity;
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleGamma(shape: number, rand: () => number): number {
  if (shape < 1) {
    const u = Math.max(1e-12, rand());
    return sampleGamma(shape + 1, rand) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (let guard = 0; guard < 100; guard += 1) {
    const u1 = Math.max(1e-12, rand());
    const u2 = rand();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const v = Math.pow(1 + c * z, 3);
    if (v <= 0) continue;
    const u = rand();
    if (u < 1 - 0.0331 * z * z * z * z) return d * v;
    if (
      Math.log(Math.max(1e-12, u)) <
      0.5 * z * z + d * (1 - v + Math.log(v))
    ) {
      return d * v;
    }
  }
  return shape;
}

export function solveProbability(config: ProbabilityConfig): ProbabilityResult {
  const rand = mulberry32(Math.round(config.monteCarloSeed) || 42);
  const mcCount = Math.max(
    0,
    Math.min(8000, Math.round(config.monteCarloSamples)),
  );
  const rangeA = Math.min(config.rangeA, config.rangeB);
  const rangeB = Math.max(config.rangeA, config.rangeB);

  const xs: number[] = [];
  const pdf: number[] = [];
  const cdf: number[] = [];
  const samples: number[] = [];

  let discrete = false;
  let theoreticalMean = 0;
  let theoreticalStd = 1;
  let intervalProb = 0;
  let latex = '';

  if (config.distribution === 'normal') {
    const mu = config.mu;
    const sigma = Math.max(0.15, config.sigma);
    theoreticalMean = mu;
    theoreticalStd = sigma;
    const xMin = mu - 4 * sigma;
    const xMax = mu + 4 * sigma;
    const count = 160;
    const normalCdf = (x: number) =>
      0.5 * (1 + erfApprox((x - mu) / (sigma * Math.SQRT2)));
    for (let i = 0; i <= count; i += 1) {
      const x = xMin + ((xMax - xMin) * i) / count;
      const z = (x - mu) / sigma;
      xs.push(x);
      pdf.push(Math.exp(-0.5 * z * z) / (sigma * Math.sqrt(2 * Math.PI)));
      cdf.push(normalCdf(x));
    }
    intervalProb = Math.max(0, normalCdf(rangeB) - normalCdf(rangeA));
    for (let i = 0; i < mcCount; i += 1) {
      const u1 = Math.max(1e-12, rand());
      const u2 = rand();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      samples.push(mu + sigma * z);
    }
    latex = `X \\sim \\mathcal{N}(${fmtNum(mu)},\\, ${fmtNum(sigma)}^2), \\quad P(${fmtNum(rangeA)} \\le X \\le ${fmtNum(rangeB)}) = ${intervalProb.toFixed(4)}`;
  } else if (config.distribution === 'binomial') {
    discrete = true;
    const n = Math.max(1, Math.min(60, Math.round(config.trials)));
    const p = Math.max(0.01, Math.min(0.99, config.prob));
    theoreticalMean = n * p;
    theoreticalStd = Math.sqrt(n * p * (1 - p));
    let acc = 0;
    for (let k = 0; k <= n; k += 1) {
      const pmf = Math.exp(
        logComb(n, k) + k * Math.log(p) + (n - k) * Math.log(1 - p),
      );
      acc += pmf;
      xs.push(k);
      pdf.push(pmf);
      cdf.push(Math.min(1, acc));
      if (k >= rangeA && k <= rangeB) intervalProb += pmf;
    }
    for (let i = 0; i < mcCount; i += 1) {
      let succ = 0;
      for (let j = 0; j < n; j += 1) {
        if (rand() < p) succ += 1;
      }
      samples.push(succ);
    }
    latex = `X \\sim B(${n},\\, ${fmtNum(p)}), \\quad P(${Math.ceil(rangeA)} \\le X \\le ${Math.floor(rangeB)}) = ${intervalProb.toFixed(4)}`;
  } else if (config.distribution === 'poisson') {
    discrete = true;
    const lam = Math.max(0.2, Math.min(30, config.lambda));
    theoreticalMean = lam;
    theoreticalStd = Math.sqrt(lam);
    const maxK = Math.max(15, Math.ceil(lam + 4 * Math.sqrt(lam) + 4));
    let acc = 0;
    for (let k = 0; k <= maxK; k += 1) {
      const pmf = Math.exp(k * Math.log(lam) - lam - logGamma(k + 1));
      acc += pmf;
      xs.push(k);
      pdf.push(pmf);
      cdf.push(Math.min(1, acc));
      if (k >= rangeA && k <= rangeB) intervalProb += pmf;
    }
    const L = Math.exp(-lam);
    for (let i = 0; i < mcCount; i += 1) {
      let k = 0;
      let prod = 1;
      do {
        k += 1;
        prod *= rand();
      } while (prod > L && k < maxK + 20);
      samples.push(k - 1);
    }
    latex = `X \\sim \\text{Poisson}(${fmtNum(lam)}), \\quad P(X = k) = \\frac{${fmtNum(lam)}^k e^{-${fmtNum(lam)}}}{k!}`;
  } else if (config.distribution === 'exponential') {
    const lam = Math.max(0.1, Math.min(10, config.lambda));
    theoreticalMean = 1 / lam;
    theoreticalStd = 1 / lam;
    const xMax = Math.max(4, 6 / lam);
    const count = 160;
    const expCdf = (x: number) => (x <= 0 ? 0 : 1 - Math.exp(-lam * x));
    for (let i = 0; i <= count; i += 1) {
      const x = (xMax * i) / count;
      xs.push(x);
      pdf.push(lam * Math.exp(-lam * x));
      cdf.push(expCdf(x));
    }
    intervalProb = Math.max(0, expCdf(rangeB) - expCdf(rangeA));
    for (let i = 0; i < mcCount; i += 1) {
      samples.push(-Math.log(Math.max(1e-12, 1 - rand())) / lam);
    }
    latex = `X \\sim \\text{Exp}(${fmtNum(lam)}), \\quad P(${fmtNum(Math.max(0, rangeA))} \\le X \\le ${fmtNum(Math.max(0, rangeB))}) = ${intervalProb.toFixed(4)}`;
  } else {
    // Beta(alpha, beta) on [0, 1]
    const alpha = Math.max(0.5, Math.min(20, config.alpha));
    const beta = Math.max(0.5, Math.min(20, config.beta));
    theoreticalMean = alpha / (alpha + beta);
    theoreticalStd = Math.sqrt(
      (alpha * beta) / ((alpha + beta) * (alpha + beta) * (alpha + beta + 1)),
    );
    const logB = logGamma(alpha) + logGamma(beta) - logGamma(alpha + beta);
    const count = 160;
    const betaPdf = (x: number) => {
      const cx = Math.max(1e-4, Math.min(1 - 1e-4, x));
      return Math.exp(
        (alpha - 1) * Math.log(cx) + (beta - 1) * Math.log(1 - cx) - logB,
      );
    };
    let cdfAcc = 0;
    const dx = 1 / count;
    for (let i = 0; i <= count; i += 1) {
      const x = i * dx;
      const p = betaPdf(x);
      if (i > 0) cdfAcc += 0.5 * (pdf[i - 1]! + p) * dx;
      xs.push(x);
      pdf.push(p);
      cdf.push(Math.min(1, cdfAcc));
    }
    // Normalize CDF tail slightly for numerical accuracy
    const finalCdf = cdf[cdf.length - 1] || 1;
    for (let i = 0; i < cdf.length; i += 1)
      cdf[i] = Math.min(1, cdf[i]! / finalCdf);
    const aClamp = Math.max(0, Math.min(1, rangeA));
    const bClamp = Math.max(0, Math.min(1, rangeB));
    const lookupCdf = (x: number) => {
      const idx = Math.min(count, Math.max(0, Math.round(x * count)));
      return cdf[idx] ?? 0;
    };
    intervalProb = Math.max(0, lookupCdf(bClamp) - lookupCdf(aClamp));
    for (let i = 0; i < mcCount; i += 1) {
      const g1 = sampleGamma(alpha, rand);
      const g2 = sampleGamma(beta, rand);
      samples.push(g1 / (g1 + g2));
    }
    latex = `X \\sim \\text{Beta}(${fmtNum(alpha)},\\, ${fmtNum(beta)}), \\quad \\mathbb{E}[X] = ${theoreticalMean.toFixed(3)}`;
  }

  const shadedPdf = xs.map((x, idx) =>
    x >= rangeA && x <= rangeB ? pdf[idx]! : null,
  );

  // Monte Carlo statistics & histogram
  let sampleMean = theoreticalMean;
  let sampleStd = theoreticalStd;
  const histogramBins: Array<{ center: number; density: number }> = [];
  if (samples.length > 0) {
    sampleMean = samples.reduce((s, v) => s + v, 0) / samples.length;
    const variance =
      samples.reduce((s, v) => s + (v - sampleMean) * (v - sampleMean), 0) /
      samples.length;
    sampleStd = Math.sqrt(variance);

    if (discrete) {
      const counts = new Map<number, number>();
      for (const s of samples) counts.set(s, (counts.get(s) ?? 0) + 1);
      for (const x of xs) {
        histogramBins.push({
          center: x,
          density: (counts.get(x) ?? 0) / samples.length,
        });
      }
    } else {
      const minX = xs[0] ?? 0;
      const maxX = xs[xs.length - 1] ?? 1;
      const binCount = 28;
      const width = Math.max(1e-6, (maxX - minX) / binCount);
      const bins = new Array<number>(binCount).fill(0);
      for (const s of samples) {
        if (s < minX || s > maxX) continue;
        const idx = Math.min(binCount - 1, Math.floor((s - minX) / width));
        bins[idx] = (bins[idx] ?? 0) + 1;
      }
      for (let i = 0; i < binCount; i += 1) {
        histogramBins.push({
          center: minX + (i + 0.5) * width,
          density: bins[i]! / (samples.length * width),
        });
      }
    }
  }

  return {
    discrete,
    xs,
    pdf,
    cdf,
    shadedXs: xs,
    shadedPdf,
    histogramBins,
    intervalProb,
    theoreticalMean,
    theoreticalStd,
    sampleMean,
    sampleStd,
    latex,
  };
}

export interface CltSimulationResult {
  parentLabel: string;
  sampleSize: number;
  draws: number;
  parentMean: number;
  parentStd: number;
  seMean: number;
  empiricalMean: number;
  empiricalStd: number;
  empiricalSkewness: number;
  histogramBins: Array<{ center: number; density: number }>;
  normalCurve: Array<[number, number]>;
  latex: string;
}

export function solveCltSimulation(
  config: ProbabilityConfig,
): CltSimulationResult {
  const parent = config.cltParent ?? 'exponential';
  const n = Math.max(1, Math.min(50, Math.round(config.cltSampleSize ?? 8)));
  const draws = Math.max(
    100,
    Math.min(5000, Math.round(config.cltDraws ?? 1200)),
  );
  const rand = mulberry32(Math.round(config.monteCarloSeed) || 42);

  let parentLabel = '偏态指数 Exp(1)';
  let parentMean = 1;
  let parentVar = 1;

  const drawOne = (): number => {
    if (parent === 'uniform') {
      return rand();
    }
    if (parent === 'bimodal') {
      // Equal mixture of N(-1.5, 0.45^2) and N(1.5, 0.45^2)
      const u1 = Math.max(1e-12, rand());
      const u2 = rand();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      const mode = rand() < 0.5 ? -1.5 : 1.5;
      return mode + 0.45 * z;
    }
    if (parent === 'dice') {
      return Math.floor(rand() * 6) + 1;
    }
    // Exponential(1)
    return -Math.log(Math.max(1e-12, 1 - rand()));
  };

  if (parent === 'uniform') {
    parentLabel = '均匀分布 U(0, 1)';
    parentMean = 0.5;
    parentVar = 1 / 12;
  } else if (parent === 'bimodal') {
    parentLabel = '双峰混合分布';
    parentMean = 0;
    parentVar = 1.5 * 1.5 + 0.45 * 0.45;
  } else if (parent === 'dice') {
    parentLabel = '六面骰子 {1..6}';
    parentMean = 3.5;
    parentVar = 35 / 12;
  }

  const parentStd = Math.sqrt(parentVar);
  const seMean = parentStd / Math.sqrt(n);

  const sampleMeans: number[] = [];
  for (let d = 0; d < draws; d += 1) {
    let acc = 0;
    for (let k = 0; k < n; k += 1) acc += drawOne();
    sampleMeans.push(acc / n);
  }

  const empiricalMean = sampleMeans.reduce((s, v) => s + v, 0) / draws;
  let m2 = 0;
  let m3 = 0;
  for (const v of sampleMeans) {
    const diff = v - empiricalMean;
    m2 += diff * diff;
    m3 += diff * diff * diff;
  }
  const empiricalStd = Math.sqrt(m2 / draws);
  const empiricalSkewness =
    empiricalStd > 1e-6 ? m3 / draws / Math.pow(empiricalStd, 3) : 0;

  const minX = parentMean - 4 * seMean;
  const maxX = parentMean + 4 * seMean;
  const binCount = 30;
  const width = Math.max(1e-5, (maxX - minX) / binCount);
  const bins = new Array<number>(binCount).fill(0);
  for (const v of sampleMeans) {
    if (v < minX || v > maxX) continue;
    const idx = Math.min(binCount - 1, Math.floor((v - minX) / width));
    bins[idx] = (bins[idx] ?? 0) + 1;
  }
  const histogramBins = bins.map((count, i) => ({
    center: minX + (i + 0.5) * width,
    density: count / (draws * width),
  }));

  const normalCurve: Array<[number, number]> = [];
  for (let i = 0; i <= 140; i += 1) {
    const x = minX + ((maxX - minX) * i) / 140;
    const z = (x - parentMean) / seMean;
    normalCurve.push([
      x,
      Math.exp(-0.5 * z * z) / (seMean * Math.sqrt(2 * Math.PI)),
    ]);
  }

  return {
    parentLabel,
    sampleSize: n,
    draws,
    parentMean,
    parentStd,
    seMean,
    empiricalMean,
    empiricalStd,
    empiricalSkewness,
    histogramBins,
    normalCurve,
    latex: `\\bar{X}_{${n}} \\xrightarrow{d} \\mathcal{N}\\!\\left(${fmtNum(parentMean)},\\, \\frac{${fmtNum(parentStd)}^2}{${n}}\\right)`,
  };
}

/* ============================================================================
 * 6. Graph Theory Solver (BFS / DFS / Dijkstra / Prim MST step generator)
 * ============================================================================ */

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  weight: number;
}

export interface GraphNodeLayout {
  id: string;
  x: number; // normalized [0.1, 0.9]
  y: number; // normalized [0.1, 0.9]
}

export interface GraphStepFrame {
  step: number;
  currentNode: string | null;
  activeEdge: { from: string; to: string } | null;
  visited: string[];
  frontier: string[];
  distances: Record<string, number | null>;
  predecessors: Record<string, string | null>;
  treeEdges: Array<{ from: string; to: string; weight: number }>;
  totalTreeWeight: number;
  message: string;
}

export interface GraphTheoryResult {
  nodes: GraphNodeLayout[];
  edges: GraphEdge[];
  directed: boolean;
  startNode: string;
  frames: GraphStepFrame[];
  latex: string;
}

export function parseGraphEdges(edgesText: string): {
  nodeIds: string[];
  edges: GraphEdge[];
} {
  const nodeSet = new Set<string>();
  const edges: GraphEdge[] = [];
  const lines = edgesText.split(/\r?\n/);
  let idx = 0;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const normalized = line
      .replace(/->|—|–|--|:/g, ' ')
      .replace(/,/g, ' ')
      .trim();
    const parts = normalized.split(/\s+/);
    if (parts.length < 2) continue;
    const from = parts[0]!;
    const to = parts[1]!;
    const weightRaw = parts[2] !== undefined ? Number(parts[2]) : 1;
    const weight = Number.isFinite(weightRaw) && weightRaw >= 0 ? weightRaw : 1;
    nodeSet.add(from);
    nodeSet.add(to);
    edges.push({ id: `e-${idx++}-${from}-${to}`, from, to, weight });
  }
  return {
    nodeIds: Array.from(nodeSet),
    edges,
  };
}

export function solveGraphTheory(config: GraphTheoryConfig): GraphTheoryResult {
  const { nodeIds, edges } = parseGraphEdges(config.edgesText);
  if (nodeIds.length === 0) {
    return {
      nodes: [],
      edges: [],
      directed: config.directed,
      startNode: '',
      frames: [
        {
          step: 0,
          currentNode: null,
          activeEdge: null,
          visited: [],
          frontier: [],
          distances: {},
          predecessors: {},
          treeEdges: [],
          totalTreeWeight: 0,
          message: '请在左侧边列表中输入至少一条边（如 A B 4）',
        },
      ],
      latex: 'G = (V, E), \\quad |V| = 0',
    };
  }

  const startNode = nodeIds.includes(config.startNode)
    ? config.startNode
    : nodeIds[0]!;

  // Deterministic circular layout with user drag overrides
  const nodes: GraphNodeLayout[] = nodeIds.map((id, i) => {
    const custom = config.nodePositions?.[id];
    if (custom && Number.isFinite(custom.x) && Number.isFinite(custom.y)) {
      return {
        id,
        x: Math.max(0.08, Math.min(0.92, custom.x)),
        y: Math.max(0.08, Math.min(0.92, custom.y)),
      };
    }
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / nodeIds.length;
    const rx = nodeIds.length <= 4 ? 0.3 : 0.35;
    const ry = nodeIds.length <= 4 ? 0.32 : 0.36;
    return {
      id,
      x: 0.5 + rx * Math.cos(angle),
      y: 0.5 + ry * Math.sin(angle),
    };
  });

  // Adjacency list
  const adj = new Map<string, Array<{ to: string; weight: number }>>();
  for (const id of nodeIds) adj.set(id, []);
  for (const e of edges) {
    adj.get(e.from)!.push({ to: e.to, weight: e.weight });
    if (!config.directed || config.algorithm === 'prim') {
      adj.get(e.to)!.push({ to: e.from, weight: e.weight });
    }
  }

  const frames: GraphStepFrame[] = [];
  const initDist = (): Record<string, number | null> =>
    Object.fromEntries(nodeIds.map((id) => [id, id === startNode ? 0 : null]));
  const initPred = (): Record<string, string | null> =>
    Object.fromEntries(nodeIds.map((id) => [id, null]));

  const pushFrame = (frame: Omit<GraphStepFrame, 'step'>) => {
    frames.push({ step: frames.length, ...frame });
  };

  if (config.algorithm === 'bfs') {
    const visited = new Set<string>([startNode]);
    const queue: string[] = [startNode];
    const dist = initDist();
    const pred = initPred();
    const treeEdges: Array<{ from: string; to: string; weight: number }> = [];
    pushFrame({
      currentNode: startNode,
      activeEdge: null,
      visited: [startNode],
      frontier: [...queue],
      distances: { ...dist },
      predecessors: { ...pred },
      treeEdges: [],
      totalTreeWeight: 0,
      message: `初始化 BFS：起点 ${startNode} 入队`,
    });

    while (queue.length > 0) {
      const u = queue.shift()!;
      pushFrame({
        currentNode: u,
        activeEdge: null,
        visited: Array.from(visited),
        frontier: [...queue],
        distances: { ...dist },
        predecessors: { ...pred },
        treeEdges: [...treeEdges],
        totalTreeWeight: treeEdges.reduce((s, e) => s + e.weight, 0),
        message: `出队访问节点 ${u}（层数 = ${dist[u]}）`,
      });
      for (const { to: v, weight } of adj.get(u) ?? []) {
        if (!visited.has(v)) {
          visited.add(v);
          dist[v] = (dist[u] ?? 0) + 1;
          pred[v] = u;
          queue.push(v);
          treeEdges.push({ from: u, to: v, weight });
          pushFrame({
            currentNode: u,
            activeEdge: { from: u, to: v },
            visited: Array.from(visited),
            frontier: [...queue],
            distances: { ...dist },
            predecessors: { ...pred },
            treeEdges: [...treeEdges],
            totalTreeWeight: treeEdges.reduce((s, e) => s + e.weight, 0),
            message: `发现未访问邻居 ${v}，加入队列（dist[${v}] = ${dist[v]}）`,
          });
        }
      }
    }
  } else if (config.algorithm === 'dfs') {
    const visited = new Set<string>();
    const stack: string[] = [startNode];
    const dist = initDist();
    const pred = initPred();
    const treeEdges: Array<{ from: string; to: string; weight: number }> = [];
    pushFrame({
      currentNode: startNode,
      activeEdge: null,
      visited: [],
      frontier: [...stack],
      distances: { ...dist },
      predecessors: { ...pred },
      treeEdges: [],
      totalTreeWeight: 0,
      message: `初始化 DFS：起点 ${startNode} 压栈`,
    });

    let order = 0;
    while (stack.length > 0) {
      const u = stack.pop()!;
      if (visited.has(u)) continue;
      visited.add(u);
      dist[u] = order++;
      const parent = pred[u];
      if (parent) {
        const w = adj.get(parent)?.find((e) => e.to === u)?.weight ?? 1;
        treeEdges.push({ from: parent, to: u, weight: w });
      }
      const neighbors = [...(adj.get(u) ?? [])].reverse();
      for (const { to: v } of neighbors) {
        if (!visited.has(v)) {
          if (!pred[v]) pred[v] = u;
          stack.push(v);
        }
      }
      pushFrame({
        currentNode: u,
        activeEdge: parent ? { from: parent, to: u } : null,
        visited: Array.from(visited),
        frontier: [...stack],
        distances: { ...dist },
        predecessors: { ...pred },
        treeEdges: [...treeEdges],
        totalTreeWeight: treeEdges.reduce((s, e) => s + e.weight, 0),
        message: `深搜访问 ${u}（访问次序 #${dist[u]}）`,
      });
    }
  } else if (config.algorithm === 'dijkstra') {
    const dist = initDist();
    const pred = initPred();
    const settled = new Set<string>();
    const treeEdges: Array<{ from: string; to: string; weight: number }> = [];

    const rebuildTree = () => {
      const list: Array<{ from: string; to: string; weight: number }> = [];
      for (const v of nodeIds) {
        const p = pred[v];
        if (p) {
          const w = adj.get(p)?.find((e) => e.to === v)?.weight ?? 1;
          list.push({ from: p, to: v, weight: w });
        }
      }
      return list;
    };

    pushFrame({
      currentNode: startNode,
      activeEdge: null,
      visited: [],
      frontier: [startNode],
      distances: { ...dist },
      predecessors: { ...pred },
      treeEdges: [],
      totalTreeWeight: 0,
      message: `初始化 Dijkstra：dist[${startNode}] = 0，其余为 ∞`,
    });

    while (settled.size < nodeIds.length) {
      let u: string | null = null;
      let bestD = Infinity;
      for (const id of nodeIds) {
        const d = dist[id];
        if (!settled.has(id) && d !== null && d < bestD) {
          bestD = d;
          u = id;
        }
      }
      if (!u) break;
      settled.add(u);
      const currentFrontier = nodeIds.filter(
        (id) => !settled.has(id) && dist[id] !== null,
      );
      pushFrame({
        currentNode: u,
        activeEdge: pred[u] ? { from: pred[u]!, to: u } : null,
        visited: Array.from(settled),
        frontier: currentFrontier,
        distances: { ...dist },
        predecessors: { ...pred },
        treeEdges: rebuildTree(),
        totalTreeWeight: rebuildTree().reduce((s, e) => s + e.weight, 0),
        message: `锁定最短距离节点 ${u}（dist[${u}] = ${bestD}）`,
      });

      for (const { to: v, weight } of adj.get(u) ?? []) {
        if (settled.has(v)) continue;
        const cand = bestD + weight;
        if (dist[v] === null || cand < dist[v]!) {
          const prevLabel = dist[v] === null ? '∞' : String(dist[v]);
          dist[v] = cand;
          pred[v] = u;
          const nextTree = rebuildTree();
          pushFrame({
            currentNode: u,
            activeEdge: { from: u, to: v },
            visited: Array.from(settled),
            frontier: nodeIds.filter(
              (id) => !settled.has(id) && dist[id] !== null,
            ),
            distances: { ...dist },
            predecessors: { ...pred },
            treeEdges: nextTree,
            totalTreeWeight: nextTree.reduce((s, e) => s + e.weight, 0),
            message: `松弛边 ${u} → ${v}（权 ${weight}）：dist[${v}] 从 ${prevLabel} 更新为 ${cand}`,
          });
        }
      }
    }
    void treeEdges;
  } else {
    // Prim's Minimum Spanning Tree
    const inMst = new Set<string>([startNode]);
    const key = initDist();
    const pred = initPred();
    const treeEdges: Array<{ from: string; to: string; weight: number }> = [];
    for (const { to, weight } of adj.get(startNode) ?? []) {
      if (key[to] === null || weight < key[to]!) {
        key[to] = weight;
        pred[to] = startNode;
      }
    }
    pushFrame({
      currentNode: startNode,
      activeEdge: null,
      visited: [startNode],
      frontier: nodeIds.filter((id) => !inMst.has(id) && key[id] !== null),
      distances: { ...key },
      predecessors: { ...pred },
      treeEdges: [],
      totalTreeWeight: 0,
      message: `初始化 Prim 最小生成树：从 ${startNode} 出发`,
    });

    while (inMst.size < nodeIds.length) {
      let bestNode: string | null = null;
      let bestW = Infinity;
      for (const id of nodeIds) {
        const w = key[id];
        if (!inMst.has(id) && w !== null && w < bestW) {
          bestW = w;
          bestNode = id;
        }
      }
      if (!bestNode) break;
      inMst.add(bestNode);
      const from = pred[bestNode];
      if (from) treeEdges.push({ from, to: bestNode, weight: bestW });
      for (const { to, weight } of adj.get(bestNode) ?? []) {
        if (!inMst.has(to) && (key[to] === null || weight < key[to]!)) {
          key[to] = weight;
          pred[to] = bestNode;
        }
      }
      pushFrame({
        currentNode: bestNode,
        activeEdge: from ? { from, to: bestNode } : null,
        visited: Array.from(inMst),
        frontier: nodeIds.filter((id) => !inMst.has(id) && key[id] !== null),
        distances: { ...key },
        predecessors: { ...pred },
        treeEdges: [...treeEdges],
        totalTreeWeight: treeEdges.reduce((s, e) => s + e.weight, 0),
        message: `选入最小割边 ${from ?? '?'} — ${bestNode}（权 ${bestW}），累计权值 = ${treeEdges.reduce((s, e) => s + e.weight, 0)}`,
      });
    }
  }

  const algLatex =
    config.algorithm === 'dijkstra'
      ? `\\text{Dijkstra}(G, ${startNode}):\\; |V|=${nodeIds.length},\\; |E|=${edges.length}`
      : config.algorithm === 'prim'
        ? `\\text{Prim MST}(G, ${startNode}):\\; \\sum w(e) = ${frames[frames.length - 1]?.totalTreeWeight ?? 0}`
        : `\\text{${config.algorithm.toUpperCase()}}(G, ${startNode}):\\; |V|=${nodeIds.length},\\; |E|=${edges.length}`;

  return {
    nodes,
    edges,
    directed: config.directed,
    startNode,
    frames,
    latex: algLatex,
  };
}

/* ============================================================================
 * 7. 3D Vector Field Solver (Lattice Arrows + RK4 Streamlines)
 * ============================================================================ */

export interface VectorArrow3d {
  origin: [number, number, number];
  vector: [number, number, number];
  magnitude: number;
}

export interface VectorField3dResult {
  ok: boolean;
  error?: string;
  arrows: VectorArrow3d[];
  maxMagnitude: number;
  streamlines: Array<Array<[number, number, number]>>;
  latex: string;
}

export function solveVectorField3d(
  config: VectorField3dConfig,
): VectorField3dResult {
  let uFn: CompiledMathFn;
  let vFn: CompiledMathFn;
  let wFn: CompiledMathFn;
  try {
    uFn = compileMathExpression(config.uExpr, ['x', 'y', 'z']);
    vFn = compileMathExpression(config.vExpr, ['x', 'y', 'z']);
    wFn = compileMathExpression(config.wExpr, ['x', 'y', 'z']);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      arrows: [],
      maxMagnitude: 1,
      streamlines: [],
      latex: `\\mathbf{F}(x,y,z) = \\text{表达式语法错误}`,
    };
  }

  const bound = Math.max(1, Math.min(6, config.bound));
  const density = Math.max(3, Math.min(8, Math.round(config.density)));
  const arrows: VectorArrow3d[] = [];
  let maxMagnitude = 1e-6;

  const evalF = (x: number, y: number, z: number): [number, number, number] => {
    const u = uFn({ x, y, z });
    const v = vFn({ x, y, z });
    const w = wFn({ x, y, z });
    return [
      Number.isFinite(u) ? u : 0,
      Number.isFinite(v) ? v : 0,
      Number.isFinite(w) ? w : 0,
    ];
  };

  for (let ix = 0; ix < density; ix += 1) {
    const x = -bound + (2 * bound * ix) / (density - 1);
    for (let iy = 0; iy < density; iy += 1) {
      const y = -bound + (2 * bound * iy) / (density - 1);
      for (let iz = 0; iz < density; iz += 1) {
        const z = -bound + (2 * bound * iz) / (density - 1);
        const vec = evalF(x, y, z);
        const mag = Math.hypot(vec[0], vec[1], vec[2]);
        if (mag > maxMagnitude) maxMagnitude = mag;
        arrows.push({ origin: [x, y, z], vector: vec, magnitude: mag });
      }
    }
  }

  const streamlines: Array<Array<[number, number, number]>> = [];
  if (config.showStreamlines) {
    const seeds: Array<[number, number, number]> = [
      [bound * 0.6, 0, -bound * 0.5],
      [0, bound * 0.6, 0],
      [-bound * 0.55, -bound * 0.35, bound * 0.45],
      [bound * 0.35, -bound * 0.6, -bound * 0.25],
      [-bound * 0.45, bound * 0.45, bound * 0.55],
      [bound * 0.7, bound * 0.35, bound * 0.2],
    ];
    const dt = 0.08;
    for (const seed of seeds) {
      const pts: Array<[number, number, number]> = [seed];
      let [x, y, z] = seed;
      for (let step = 0; step < 56; step += 1) {
        const k1 = evalF(x, y, z);
        const k2 = evalF(
          x + 0.5 * dt * k1[0],
          y + 0.5 * dt * k1[1],
          z + 0.5 * dt * k1[2],
        );
        const k3 = evalF(
          x + 0.5 * dt * k2[0],
          y + 0.5 * dt * k2[1],
          z + 0.5 * dt * k2[2],
        );
        const k4 = evalF(x + dt * k3[0], y + dt * k3[1], z + dt * k3[2]);
        x += (dt / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
        y += (dt / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
        z += (dt / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]);
        if (
          Math.abs(x) > bound * 1.4 ||
          Math.abs(y) > bound * 1.4 ||
          Math.abs(z) > bound * 1.4
        ) {
          break;
        }
        pts.push([x, y, z]);
      }
      if (pts.length > 2) streamlines.push(pts);
    }
  }

  return {
    ok: true,
    arrows,
    maxMagnitude,
    streamlines,
    latex: `\\mathbf{F}(x,y,z) = \\left(${exprToLatex(config.uExpr)},\\; ${exprToLatex(config.vExpr)},\\; ${exprToLatex(config.wExpr)}\\right)`,
  };
}

/* ============================================================================
 * Helpers
 * ============================================================================ */

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

function exprToLatex(expr: string): string {
  return expr
    .replace(/\*\*/g, '^')
    .replace(/\*/g, ' \\cdot ')
    .replace(/\bsin\b/g, '\\sin')
    .replace(/\bcos\b/g, '\\cos')
    .replace(/\btan\b/g, '\\tan')
    .replace(/\bexp\b/g, '\\exp')
    .replace(/\blog\b/g, '\\ln')
    .replace(/\bsqrt\b/g, '\\sqrt')
    .replace(/\bpi\b/g, '\\pi');
}
