import {
  createDefaultCalculusConfig,
  createDefaultGradient3dConfig,
  createDefaultLinearAlgebraConfig,
  createDefaultProbabilityConfig,
  createDefaultVectorField3dConfig,
  type CalculusConfig,
  type FormulaExpressionItem,
  type Gradient3dConfig,
  type LinearAlgebraConfig,
  type ProbabilityConfig,
  type VectorField3dConfig,
} from '../domain/math-studio-types';
import {
  compileMathExpression,
  solveCalculus,
  solveGradient3d,
  solveLinearAlgebra,
  solveProbability,
  solveVectorField3d,
} from './math-solvers';
import { symbolicDifferentiate } from './symbolic-math';

export interface ParametricCurve3dData {
  xExpr: string;
  yExpr: string;
  zExpr: string;
  tMin: number;
  tMax: number;
  points: Array<[number, number, number]>;
  tangentOrigin: [number, number, number] | null;
  tangentVector: [number, number, number] | null;
}

export interface CustomCurve2dData {
  title: string;
  xMin: number;
  xMax: number;
  points: Array<[number, number | null]>;
  highlightPoint?: { x: number; y: number; label: string } | null;
  shadeArea?: { a: number; b: number; points: Array<[number, number | null]> };
  color?: string;
  dashed?: boolean;
}

export interface MultiCurve2dScene {
  xMin: number;
  xMax: number;
  yMin?: number;
  yMax?: number;
  aspectEqual?: boolean;
  curves: CustomCurve2dData[];
}

export type FormulaVisualPayload =
  | {
      kind: 'calculus';
      engineLabel: string;
      config: CalculusConfig;
    }
  | {
      kind: 'linear-algebra';
      engineLabel: string;
      config: LinearAlgebraConfig;
    }
  | {
      kind: 'gradient-3d';
      engineLabel: string;
      config: Gradient3dConfig;
    }
  | {
      kind: 'probability';
      engineLabel: string;
      config: ProbabilityConfig;
    }
  | {
      kind: 'vector-field-3d';
      engineLabel: string;
      config: VectorField3dConfig;
    }
  | {
      kind: 'parametric-3d';
      engineLabel: string;
      curve: ParametricCurve3dData;
    }
  | {
      kind: 'curve-2d';
      engineLabel: string;
      curve: CustomCurve2dData;
    }
  | {
      kind: 'multi-curve-2d';
      engineLabel: string;
      scene: MultiCurve2dScene;
    };

export interface FormulaInterpretation {
  ok: boolean;
  raw: string;
  latex: string;
  symbolicLatex?: string;
  outputLabel: string;
  outputLatex?: string;
  visualizable: boolean;
  visualReason: string;
  visual?: FormulaVisualPayload;
  error?: string;
}

const RESERVED_IDENTIFIERS = new Set([
  'x',
  'y',
  'z',
  't',
  'theta',
  'r',
  'pi',
  'e',
  'tau',
  'inf',
  'dx',
  'dy',
  'dz',
  'dt',
  'd',
  'f',
  'g',
  'h',
  'a_matrix',
  'int',
  'sum',
  'prod',
  'lim',
  'grad',
  'det',
  'rref',
  'trace',
  'tr',
  'inv',
  'transpose',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'sinh',
  'cosh',
  'tanh',
  'exp',
  'log',
  'ln',
  'log10',
  'log2',
  'sqrt',
  'cbrt',
  'nthroot',
  'npr',
  'ncr',
  'mean',
  'stdev',
  'stdevp',
  'ans',
  'abs',
  'floor',
  'ceil',
  'round',
  'sign',
  'pow',
  'min',
  'max',
  'sigmoid',
  'relu',
  'normal',
  'binomial',
  'poisson',
  'beta',
  'n',
  'b',
]);

/**
 * Extracts Desmos-style free slider parameters (e.g. `a`, `k`, `phi`) from a list
 * of formula strings, ignoring coordinate variables, built-in functions, and bound indices.
 */
export function extractFreeParameters(rawList: readonly string[]): string[] {
  const definedMatrixNames = new Set<string>();
  for (const raw of rawList) {
    const m = raw.trim().match(/^([A-H])\s*=\s*\[\s*\[/);
    if (m) definedMatrixNames.add(m[1]!);
  }

  const found = new Set<string>();
  for (const raw of rawList) {
    if (!raw.trim()) continue;
    if (/^[A-H]\s*=\s*\[\s*\[/.test(raw.trim())) continue;
    const dsl = normalizeLatexToDsl(raw);
    // Skip probability shorthand & matrix LHS names
    if (
      /^(?:X\s*~\s*)?(N|Normal|B|Binomial|Poisson|Exp|Beta)\s*\(/i.test(dsl)
    ) {
      continue;
    }
    const stripped = dsl
      .replace(/^[A-Za-z]\s*(?:\([^)]*\))?\s*=\s*/, '')
      .replace(/\^\s*T\b/g, '')
      .replace(/\b(?:int|lim|grad|det|rref|trace|inv|transpose)\b/gi, '');

    // Detect bound summation index like sum(k=1..10, ...)
    const boundVars = new Set<string>();
    const sumIdxMatch = stripped.match(/\bsum\s*\(\s*([a-zA-Z])\s*=/i);
    if (sumIdxMatch) boundVars.add(sumIdxMatch[1]!.toLowerCase());

    const ids = stripped.match(/\b[a-zA-Z][a-zA-Z0-9_]*\b/g) ?? [];
    for (const id of ids) {
      if (definedMatrixNames.has(id)) continue;
      if (
        definedMatrixNames.size > 0 &&
        /^[A-H]+$/.test(id) &&
        Array.from(id).every((ch) => definedMatrixNames.has(ch))
      ) {
        continue;
      }
      const low = id.toLowerCase();
      if (boundVars.has(low)) continue;
      if (low === 'n' || low === 'b') {
        // Allow single-letter `b` or `n` as a slider unless used in sum/prob
        if (!sumIdxMatch) found.add(low);
        continue;
      }
      if (RESERVED_IDENTIFIERS.has(low)) continue;
      if (id.length <= 4) found.add(low);
    }
  }
  return Array.from(found).slice(0, 6);
}

/**
 * Normalizes common LaTeX constructs into plain math DSL so users can type
 * either natural syntax (`int(0, pi, sin(x))`) or LaTeX (`\int_{0}^{\pi} \sin(x) dx`).
 */
export function normalizeLatexToDsl(raw: string): string {
  let s = raw.trim();
  s = s.replace(/^\$\$?|\$\$?$/g, '').trim();
  s = s
    .replace(/\\left/g, '')
    .replace(/\\right/g, '')
    .replace(/\\cdot/g, '*')
    .replace(/\\times/g, '*')
    .replace(/\\pi/g, 'pi')
    .replace(/\\theta/g, 'theta')
    .replace(/θ/g, 'theta')
    .replace(/\\phi/g, 'phi')
    .replace(/φ/g, 'phi')
    .replace(/\\omega/g, 'w')
    .replace(/ω/g, 'w')
    .replace(/\\infty/g, 'inf')
    .replace(/\\sin/g, 'sin')
    .replace(/\\cos/g, 'cos')
    .replace(/\\tan/g, 'tan')
    .replace(/\\exp/g, 'exp')
    .replace(/\\ln/g, 'ln')
    .replace(/\\log/g, 'log')
    .replace(/\\sqrt\[([^\]]+)\]\{([^{}]+)\}/g, 'nthroot($1, $2)')
    .replace(/\\sqrt\{([^{}]+)\}/g, 'sqrt($1)')
    .replace(/\\div/g, '/')
    .replace(/÷/g, '/')
    .replace(/\\%/g, '%')
    .replace(/\\to/g, '->')
    .replace(/→/g, '->')
    .replace(/−/g, '-')
    .replace(/×/g, '*');

  for (let i = 0; i < 3; i += 1) {
    s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '(($1)/($2))');
  }

  const bmatMatch = s.match(
    /\\begin\{[pbv]?matrix\}([\s\S]+?)\\end\{[pbv]?matrix\}/,
  );
  if (bmatMatch) {
    const body = bmatMatch[1]!.trim();
    const rows = body
      .split(/\\\\/)
      .map((r) =>
        r
          .split('&')
          .map((cell) => cell.trim())
          .filter(Boolean),
      )
      .filter((r) => r.length > 0);
    if (rows.length >= 2) {
      const matStr = `[${rows.map((r) => `[${r.join(', ')}]`).join(', ')}]`;
      s = s.replace(bmatMatch[0], matStr);
    }
  }

  const intLatex = s.match(
    /^\\int_\{?([^}\s^]+)\}?\^\{?([^}\s]+)\}?\s*(.+?)\s*\\?,?\s*d\s*x$/i,
  );
  if (intLatex) {
    return `int(${intLatex[1]!.trim()}, ${intLatex[2]!.trim()}, ${intLatex[3]!.trim()})`;
  }

  const intUni = s.match(
    /^∫\s*(?:_\{?([^}\s^]+)\}?\s*\^\{?([^}\s]+)\}?|\[\s*([^,\]]+)\s*,\s*([^\]]+)\s*\])\s*(.+?)(?:\s*d\s*x)?$/i,
  );
  if (intUni) {
    const a = (intUni[1] ?? intUni[3] ?? '0').trim();
    const b = (intUni[2] ?? intUni[4] ?? '3').trim();
    const expr = intUni[5]!.trim();
    return `int(${a}, ${b}, ${expr})`;
  }

  const sumLatex = s.match(
    /^(?:\\sum|∑)\s*_\{?\s*([a-z])\s*=\s*([^}\s^]+)\s*\}?\s*\^\{?\s*([^}\s]+)\s*\}?\s*(.+)$/i,
  );
  if (sumLatex) {
    return `sum(${sumLatex[1]}=${sumLatex[2]}..${sumLatex[3]}, ${sumLatex[4]!.trim()})`;
  }

  const limLatex = s.match(/^\\lim_\{?\s*x\s*->\s*([^}\s]+)\s*\}?\s*(.+)$/i);
  if (limLatex) {
    return `lim(x->${limLatex[1]!.trim()}, ${limLatex[2]!.trim()})`;
  }

  return s;
}

function substituteParamsInExpr(
  expr: string,
  params: Record<string, number>,
): string {
  let out = expr;
  const entries = Object.entries(params).sort(
    (a, b) => b[0].length - a[0].length,
  );
  for (const [name, val] of entries) {
    if (!Number.isFinite(val)) continue;
    const re = new RegExp(`\\b${name}\\b`, 'g');
    const replacement = val < 0 ? `(${val})` : String(val);
    out = out.replace(re, replacement);
  }
  return out;
}

function exprToLatex(expr: string): string {
  return expr
    .replace(/\*\*/g, '^')
    .replace(/\*/g, ' \\cdot ')
    .replace(/\btheta\b/g, '\\theta')
    .replace(/\bphi\b/g, '\\phi')
    .replace(/\bsin\b/g, '\\sin')
    .replace(/\bcos\b/g, '\\cos')
    .replace(/\btan\b/g, '\\tan')
    .replace(/\bexp\b/g, '\\exp')
    .replace(/\bln\b/g, '\\ln')
    .replace(/\blog\b/g, '\\log')
    .replace(/\bsqrt\b/g, '\\sqrt')
    .replace(/\bpi\b/g, '\\pi');
}

function evalScalarExpr(expr: string, params: Record<string, number>): number {
  const paramNames = Object.keys(params);
  const fn = compileMathExpression(expr, paramNames);
  return fn(params);
}

function splitTopLevelCommas(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function parseMatrixLiteral(
  raw: string,
  params: Record<string, number>,
): number[][] | null {
  const cleaned = raw
    .replace(/^[A-Za-z]\s*=\s*/, '')
    .replace(/^det\s*\(/i, '')
    .replace(/\)$/, '')
    .trim();
  if (!cleaned.startsWith('[[') || !cleaned.endsWith(']]')) return null;
  const inner = cleaned.slice(1, -1).trim();
  const rowMatches = inner.match(/\[[^\]]+\]/g);
  if (!rowMatches || (rowMatches.length !== 2 && rowMatches.length !== 3)) {
    return null;
  }
  const matrix: number[][] = [];
  for (const rowStr of rowMatches) {
    const cells = splitTopLevelCommas(rowStr.slice(1, -1));
    if (cells.length !== rowMatches.length) return null;
    const nums: number[] = [];
    for (const c of cells) {
      const val = evalScalarExpr(c, params);
      if (!Number.isFinite(val)) return null;
      nums.push(val);
    }
    matrix.push(nums);
  }
  return matrix;
}

/**
 * Marching Squares zero-contour extractor for implicit 2D curves F(x, y) = 0.
 * Emits NaN-separated segments ready for high-precision ECharts rendering.
 */
function sampleImplicitContour(
  expr: string,
  params: Record<string, number>,
  bound = 4,
  gridN = 76,
): Array<[number, number | null]> {
  const fn = compileMathExpression(expr, ['x', 'y', ...Object.keys(params)]);
  const xs: number[] = [];
  const ys: number[] = [];
  const grid: number[][] = [];
  for (let i = 0; i <= gridN; i += 1) {
    xs.push(-bound + (2 * bound * i) / gridN);
    ys.push(-bound + (2 * bound * i) / gridN);
  }
  for (let r = 0; r <= gridN; r += 1) {
    const row: number[] = [];
    for (let c = 0; c <= gridN; c += 1) {
      row.push(fn({ ...params, x: xs[c]!, y: ys[r]! }));
    }
    grid.push(row);
  }

  const pts: Array<[number, number | null]> = [];
  const interp = (
    x1: number,
    y1: number,
    v1: number,
    x2: number,
    y2: number,
    v2: number,
  ): [number, number] => {
    const denom = v2 - v1;
    const t = Math.abs(denom) < 1e-12 ? 0.5 : -v1 / denom;
    const tc = Math.max(0, Math.min(1, t));
    return [x1 + tc * (x2 - x1), y1 + tc * (y2 - y1)];
  };

  for (let r = 0; r < gridN; r += 1) {
    const y0 = ys[r]!;
    const y1 = ys[r + 1]!;
    for (let c = 0; c < gridN; c += 1) {
      const x0 = xs[c]!;
      const x1 = xs[c + 1]!;
      const v00 = grid[r]![c]!;
      const v10 = grid[r]![c + 1]!;
      const v11 = grid[r + 1]![c + 1]!;
      const v01 = grid[r + 1]![c]!;
      if (
        !Number.isFinite(v00) ||
        !Number.isFinite(v10) ||
        !Number.isFinite(v11) ||
        !Number.isFinite(v01)
      ) {
        continue;
      }
      const crossings: Array<[number, number]> = [];
      if (v00 < 0 !== v10 < 0) crossings.push(interp(x0, y0, v00, x1, y0, v10));
      if (v10 < 0 !== v11 < 0) crossings.push(interp(x1, y0, v10, x1, y1, v11));
      if (v11 < 0 !== v01 < 0) crossings.push(interp(x1, y1, v11, x0, y1, v01));
      if (v01 < 0 !== v00 < 0) crossings.push(interp(x0, y1, v01, x0, y0, v00));

      if (crossings.length === 2) {
        pts.push(crossings[0]!, crossings[1]!, [NaN, null]);
      } else if (crossings.length === 4) {
        pts.push(
          crossings[0]!,
          crossings[1]!,
          [NaN, null],
          crossings[2]!,
          crossings[3]!,
          [NaN, null],
        );
      }
    }
  }
  return pts;
}

/**
 * Interprets high-order math formulas into:
 * 1) Real-time KaTeX typesetting + instant client-side symbolic derivative
 * 2) Real-time analytical / numerical outputs
 * 3) Geometric visualization payload whenever the object is geometrically visualizable
 */
export function interpretHighOrderFormula(
  rawInput: string,
  params: Record<string, number> = {},
): FormulaInterpretation {
  const raw = rawInput.trim();
  if (!raw) {
    return {
      ok: false,
      raw,
      latex: '\\text{请输入数学公式或点击下方符号模板}',
      outputLabel: '等待输入',
      visualizable: false,
      visualReason: '输入可几何化的公式后将实时联动右侧画布',
    };
  }

  const dsl = normalizeLatexToDsl(raw);

  try {
    // 1. Definite Integral: int(a, b, expr)
    const intMatch = dsl.match(/^int\s*\((.+)\)$/i);
    if (intMatch) {
      const args = splitTopLevelCommas(intMatch[1]!);
      if (args.length >= 3) {
        const a = evalScalarExpr(args[0]!, params);
        const b = evalScalarExpr(args[1]!, params);
        const exprRaw = args.slice(2).join(', ');
        const exprBound = substituteParamsInExpr(exprRaw, params);
        const pad = Math.max(1.2, Math.abs(b - a) * 0.35);
        const cfg: CalculusConfig = {
          ...createDefaultCalculusConfig(),
          mode: 'integral',
          expression: exprBound,
          xMin: Math.min(a, b) - pad,
          xMax: Math.max(a, b) + pad,
          integralA: a,
          integralB: b,
          riemannSteps: 24,
          riemannMethod: 'midpoint',
        };
        const solved = solveCalculus(cfg);
        if (!solved.ok) throw new Error(solved.error || '积分表达式无效');
        return {
          ok: true,
          raw,
          latex: `\\int_{${exprToLatex(args[0]!)}}^{${exprToLatex(args[1]!)}} \\left(${exprToLatex(exprRaw)}\\right)\\,dx`,
          outputLabel: `定积分 ≈ ${solved.simpsonIntegral.toFixed(6)}（黎曼中点和 ${solved.riemannSum.toFixed(5)}）`,
          outputLatex: `= ${solved.simpsonIntegral.toFixed(6)}`,
          visualizable: true,
          visualReason: '定积分曲边梯形面积 · ECharts 2D',
          visual: {
            kind: 'calculus',
            engineLabel: 'ECharts 2D · 定积分面积',
            config: cfg,
          },
        };
      }
    }

    // 2. First / Second Order Derivative: d/dx (expr) [@ x0] or d^2/dx^2 (expr)
    const derivMatch = dsl.match(
      /^d(?:\^2)?\/dx(?:\^2)?\s*\(?(.+?)\)?(?:\s*@\s*x\s*=\s*([^\s]+))?$/i,
    );
    if (derivMatch) {
      const isSecond = /^d\^2/i.test(dsl);
      const exprRaw = derivMatch[1]!.trim();
      const exprBound = substituteParamsInExpr(exprRaw, params);
      const x0 = derivMatch[2] ? evalScalarExpr(derivMatch[2], params) : 1.0;
      const sym = symbolicDifferentiate(exprRaw, 'x', isSecond ? 2 : 1);
      const cfg: CalculusConfig = {
        ...createDefaultCalculusConfig(),
        mode: 'tangent',
        expression: exprBound,
        xMin: x0 - 4,
        xMax: x0 + 4,
        tangentX: x0,
      };
      const solved = solveCalculus(cfg);
      if (!solved.ok || !solved.tangentPoint) {
        throw new Error(solved.error || '求导表达式无效');
      }
      const val = isSecond
        ? solved.tangentPoint.secondDeriv
        : solved.tangentPoint.slope;

      // Also provide derivative curve points for multi-expression stacking!
      const derivFn = sym.ok
        ? compileMathExpression(substituteParamsInExpr(sym.dsl, params), ['x'])
        : null;
      const curvePts: Array<[number, number | null]> = [];
      if (derivFn) {
        for (let i = 0; i <= 200; i += 1) {
          const x = cfg.xMin + ((cfg.xMax - cfg.xMin) * i) / 200;
          const y = derivFn({ x });
          curvePts.push([
            x,
            Number.isFinite(y) && Math.abs(y) < 1e3 ? y : null,
          ]);
        }
      }

      return {
        ok: true,
        raw,
        latex: isSecond
          ? `\\frac{d^2}{dx^2}\\left(${exprToLatex(exprRaw)}\\right)`
          : `\\frac{d}{dx}\\left(${exprToLatex(exprRaw)}\\right)`,
        symbolicLatex: sym.ok ? sym.latex : undefined,
        outputLabel: sym.ok
          ? `符号导数已推导 · x=${x0.toFixed(2)} 处值 ≈ ${val.toFixed(4)}`
          : `${isSecond ? 'f″' : 'f′'}(${x0.toFixed(2)}) ≈ ${val.toFixed(5)}`,
        outputLatex: sym.ok ? `= ${sym.latex}` : `\\approx ${val.toFixed(5)}`,
        visualizable: true,
        visualReason: '符号求导曲线与切线 · ECharts 2D',
        visual: derivFn
          ? {
              kind: 'curve-2d',
              engineLabel: isSecond
                ? 'ECharts 2D · 二阶导数'
                : 'ECharts 2D · 导函数曲线',
              curve: {
                title: isSecond ? `f''(x)` : `f'(x)`,
                xMin: cfg.xMin,
                xMax: cfg.xMax,
                points: curvePts,
                highlightPoint: {
                  x: x0,
                  y: val,
                  label: `(${x0.toFixed(1)}, ${val.toFixed(2)})`,
                },
                dashed: true,
              },
            }
          : {
              kind: 'calculus',
              engineLabel: 'ECharts 2D · 导数与切线',
              config: cfg,
            },
      };
    }

    // 3. Limit: lim(x->a, expr)
    const limMatch = dsl.match(/^lim\s*\(\s*x\s*->\s*([^,]+)\s*,\s*(.+)\)$/i);
    if (limMatch) {
      const a = evalScalarExpr(limMatch[1]!, params);
      const exprRaw = limMatch[2]!.trim();
      const exprBound = substituteParamsInExpr(exprRaw, params);
      const fn = compileMathExpression(exprBound, ['x']);
      const eps = 1e-5;
      const leftVal = fn({ x: a - eps });
      const rightVal = fn({ x: a + eps });
      const agrees =
        Number.isFinite(leftVal) &&
        Number.isFinite(rightVal) &&
        Math.abs(leftVal - rightVal) < 1e-2;
      const limVal = agrees ? (leftVal + rightVal) / 2 : NaN;
      const xMin = a - 3.5;
      const xMax = a + 3.5;
      const points: Array<[number, number | null]> = [];
      for (let i = 0; i <= 220; i += 1) {
        const x = xMin + ((xMax - xMin) * i) / 220;
        const y = fn({ x });
        points.push([x, Number.isFinite(y) && Math.abs(y) < 1e3 ? y : null]);
      }
      return {
        ok: true,
        raw,
        latex: `\\lim_{x \\to ${exprToLatex(limMatch[1]!.trim())}} \\left(${exprToLatex(exprRaw)}\\right)`,
        outputLabel: agrees
          ? `极限存在：L ≈ ${limVal.toFixed(6)}`
          : `左极限 ${Number.isFinite(leftVal) ? leftVal.toFixed(4) : '∞'} / 右极限 ${Number.isFinite(rightVal) ? rightVal.toFixed(4) : '∞'}`,
        outputLatex: agrees ? `= ${limVal.toFixed(6)}` : '\\text{左右极限不等}',
        visualizable: true,
        visualReason: '极限邻域逼近曲线 · ECharts 2D',
        visual: {
          kind: 'curve-2d',
          engineLabel: 'ECharts 2D · 极限邻域曲线',
          curve: {
            title: `lim (x → ${a})`,
            xMin,
            xMax,
            points,
            highlightPoint: agrees
              ? { x: a, y: limVal, label: `L = ${limVal.toFixed(4)}` }
              : null,
          },
        },
      };
    }

    // 4. Summation Series: sum(k=start..end, expr)
    const sumMatch = dsl.match(
      /^sum\s*\(\s*([a-z])\s*=\s*([^.]+)\.\.([^,]+)\s*,\s*(.+)\)$/i,
    );
    if (sumMatch) {
      const idxVar = sumMatch[1]!.toLowerCase();
      const startN = Math.round(evalScalarExpr(sumMatch[2]!, params));
      const endN = Math.min(
        startN + 200,
        Math.round(evalScalarExpr(sumMatch[3]!, params)),
      );
      const termRaw = sumMatch[4]!.trim();
      const termBound = substituteParamsInExpr(termRaw, params);
      const hasX = /\bx\b/i.test(termBound);
      const fn = compileMathExpression(
        termBound,
        hasX ? [idxVar, 'x'] : [idxVar],
      );
      if (hasX) {
        const xMin = -Math.PI * 2;
        const xMax = Math.PI * 2;
        const points: Array<[number, number | null]> = [];
        for (let i = 0; i <= 240; i += 1) {
          const x = xMin + ((xMax - xMin) * i) / 240;
          let acc = 0;
          for (let n = startN; n <= endN; n += 1) {
            const v = fn({ [idxVar]: n, x });
            if (Number.isFinite(v)) acc += v;
          }
          points.push([x, Number.isFinite(acc) ? acc : null]);
        }
        return {
          ok: true,
          raw,
          latex: `S(x) = \\sum_{${idxVar}=${startN}}^{${endN}} \\left(${exprToLatex(termRaw)}\\right)`,
          outputLabel: `函数项级数部分和（共 ${Math.max(0, endN - startN + 1)} 项）`,
          visualizable: true,
          visualReason: '级数部分和波形叠加 · ECharts 2D',
          visual: {
            kind: 'curve-2d',
            engineLabel: 'ECharts 2D · 级数部分和',
            curve: {
              title: `∑ (${idxVar}=${startN}..${endN})`,
              xMin,
              xMax,
              points,
            },
          },
        };
      }
      let acc = 0;
      const points: Array<[number, number | null]> = [];
      for (let n = startN; n <= endN; n += 1) {
        const v = fn({ [idxVar]: n });
        if (Number.isFinite(v)) acc += v;
        points.push([n, acc]);
      }
      return {
        ok: true,
        raw,
        latex: `\\sum_{${idxVar}=${startN}}^{${endN}} \\left(${exprToLatex(termRaw)}\\right)`,
        outputLabel: `部分和 S_${endN} = ${acc.toFixed(6)}`,
        outputLatex: `= ${acc.toFixed(6)}`,
        visualizable: true,
        visualReason: '级数部分和收敛轨迹 Sₙ · ECharts 2D',
        visual: {
          kind: 'curve-2d',
          engineLabel: 'ECharts 2D · 级数收敛曲线',
          curve: {
            title: `S_n 收敛轨迹`,
            xMin: startN,
            xMax: Math.max(startN + 1, endN),
            points,
            highlightPoint: {
              x: endN,
              y: acc,
              label: `S_${endN} = ${acc.toFixed(4)}`,
            },
          },
        },
      };
    }

    // 5. Matrix Literal (2x2 or 3x3)
    const mat = parseMatrixLiteral(dsl, params);
    if (mat) {
      const dim = mat.length === 3 ? 3 : 2;
      const padded: LinearAlgebraConfig['matrix'] = [
        [mat[0]![0] ?? 1, mat[0]![1] ?? 0, dim === 3 ? (mat[0]![2] ?? 0) : 0],
        [mat[1]![0] ?? 0, mat[1]![1] ?? 1, dim === 3 ? (mat[1]![2] ?? 0) : 0],
        dim === 3
          ? [mat[2]![0] ?? 0, mat[2]![1] ?? 0, mat[2]![2] ?? 1]
          : [0, 0, 1],
      ];
      const cfg: LinearAlgebraConfig = {
        ...createDefaultLinearAlgebraConfig(),
        dimension: dim,
        matrix: padded,
        showSvdEllipse: dim === 2,
        t: 1,
      };
      const solved = solveLinearAlgebra(cfg);
      const eigStr = solved.eigen
        .map((e) =>
          Math.abs(e.imag) < 1e-4
            ? e.real.toFixed(2)
            : `${e.real.toFixed(2)}${e.imag >= 0 ? '+' : '-'}${Math.abs(e.imag).toFixed(2)}i`,
        )
        .join(', ');
      return {
        ok: true,
        raw,
        latex: solved.latex,
        outputLabel: `det(A) = ${solved.determinant.toFixed(3)} · tr = ${solved.trace.toFixed(2)} · λ = {${eigStr}}`,
        outputLatex: `\\det(A)=${solved.determinant.toFixed(3)}`,
        visualizable: true,
        visualReason: `${dim}×${dim} 线性变换、特征向量与 SVD 椭圆 · Three.js 3D`,
        visual: {
          kind: 'linear-algebra',
          engineLabel: `Three.js 3D · ${dim}×${dim} 矩阵变换`,
          config: cfg,
        },
      };
    }

    // 6. Polar Curve: r = f(theta) or r(theta) = f(theta)
    const polarMatch = dsl.match(/^r(?:\s*\(\s*theta\s*\))?\s*=\s*(.+)$/i);
    if (polarMatch && /\btheta\b/i.test(polarMatch[1]!)) {
      const exprRaw = polarMatch[1]!.trim();
      const exprBound = substituteParamsInExpr(exprRaw, params);
      const rFn = compileMathExpression(exprBound, ['theta']);
      const points: Array<[number, number | null]> = [];
      let maxR = 1;
      const samples = 360;
      for (let i = 0; i <= samples; i += 1) {
        const th = (4 * Math.PI * i) / samples;
        const rv = rFn({ theta: th });
        if (Number.isFinite(rv) && Math.abs(rv) < 50) {
          const px = rv * Math.cos(th);
          const py = rv * Math.sin(th);
          maxR = Math.max(maxR, Math.abs(px), Math.abs(py));
          points.push([px, py]);
        } else {
          points.push([NaN, null]);
        }
      }
      const bound = Math.ceil(maxR * 1.15 * 10) / 10;
      return {
        ok: true,
        raw,
        latex: `r(\\theta) = ${exprToLatex(exprRaw)}`,
        outputLabel: `极坐标曲线（r_max ≈ ${maxR.toFixed(2)}，θ ∈ [0, 4π]）`,
        visualizable: true,
        visualReason: '极坐标几何曲线 · ECharts 2D',
        visual: {
          kind: 'curve-2d',
          engineLabel: 'ECharts 2D · 极坐标曲线',
          curve: {
            title: `r(θ) = ${exprRaw}`,
            xMin: -bound,
            xMax: bound,
            points,
          },
        },
      };
    }

    // 7. 3D Parametric Curve: r(t) = (x(t), y(t), z(t))
    const paramMatch = dsl.match(/^r\s*\(\s*t\s*\)\s*=\s*\((.+)\)$/i);
    if (paramMatch) {
      const comps = splitTopLevelCommas(paramMatch[1]!);
      if (comps.length === 3) {
        const xFn = compileMathExpression(
          substituteParamsInExpr(comps[0]!, params),
          ['t'],
        );
        const yFn = compileMathExpression(
          substituteParamsInExpr(comps[1]!, params),
          ['t'],
        );
        const zFn = compileMathExpression(
          substituteParamsInExpr(comps[2]!, params),
          ['t'],
        );
        const tMin = 0;
        const tMax = Math.PI * 4;
        const samples = 260;
        const points: Array<[number, number, number]> = [];
        for (let i = 0; i <= samples; i += 1) {
          const t = tMin + ((tMax - tMin) * i) / samples;
          const x = xFn({ t });
          const y = yFn({ t });
          const z = zFn({ t });
          if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
            points.push([x, y, z]);
          }
        }
        const tMid = (tMin + tMax) * 0.35;
        const eps = 1e-4;
        const pMid: [number, number, number] = [
          xFn({ t: tMid }),
          yFn({ t: tMid }),
          zFn({ t: tMid }),
        ];
        const vel: [number, number, number] = [
          (xFn({ t: tMid + eps }) - xFn({ t: tMid - eps })) / (2 * eps),
          (yFn({ t: tMid + eps }) - yFn({ t: tMid - eps })) / (2 * eps),
          (zFn({ t: tMid + eps }) - zFn({ t: tMid - eps })) / (2 * eps),
        ];
        const speed = Math.hypot(vel[0], vel[1], vel[2]);
        return {
          ok: true,
          raw,
          latex: `\\mathbf{r}(t) = \\left(${exprToLatex(comps[0]!)},\\; ${exprToLatex(comps[1]!)},\\; ${exprToLatex(comps[2]!)}\\right)`,
          outputLabel: `3D 参数曲线（${points.length} 点，切速率 ‖r′‖ ≈ ${speed.toFixed(3)}）`,
          visualizable: true,
          visualReason: '三维空间参数曲线与切向量 · Three.js 3D',
          visual: {
            kind: 'parametric-3d',
            engineLabel: 'Three.js 3D · 空间参数曲线',
            curve: {
              xExpr: comps[0]!,
              yExpr: comps[1]!,
              zExpr: comps[2]!,
              tMin,
              tMax,
              points,
              tangentOrigin: pMid,
              tangentVector: vel,
            },
          },
        };
      }
    }

    // 8. 3D Vector Field: F(x,y,z) = (u, v, w)
    const vfMatch = dsl.match(
      /^F\s*\(\s*x\s*,\s*y\s*,\s*z\s*\)\s*=\s*\((.+)\)$/i,
    );
    if (vfMatch) {
      const comps = splitTopLevelCommas(vfMatch[1]!);
      if (comps.length === 3) {
        const cfg: VectorField3dConfig = {
          ...createDefaultVectorField3dConfig(),
          uExpr: substituteParamsInExpr(comps[0]!, params),
          vExpr: substituteParamsInExpr(comps[1]!, params),
          wExpr: substituteParamsInExpr(comps[2]!, params),
        };
        const solved = solveVectorField3d(cfg);
        if (!solved.ok) throw new Error(solved.error || '向量场表达式无效');
        return {
          ok: true,
          raw,
          latex: solved.latex,
          outputLabel: `3D 向量场（‖F‖ₘₐₓ ≈ ${solved.maxMagnitude.toFixed(3)}，${solved.streamlines.length} 条流线）`,
          visualizable: true,
          visualReason: '三维向量场箭头与 RK4 流线 · Three.js 3D',
          visual: {
            kind: 'vector-field-3d',
            engineLabel: 'Three.js 3D · 三维向量场',
            config: cfg,
          },
        };
      }
    }

    // 9. Probability Distribution Shorthand
    const probMatch = dsl.match(
      /^(?:X\s*~\s*)?(N|Normal|B|Binomial|Poisson|Exp|Beta)\s*\(([^)]+)\)$/i,
    );
    if (probMatch) {
      const distName = probMatch[1]!.toLowerCase();
      const args = splitTopLevelCommas(probMatch[2]!).map((s) =>
        evalScalarExpr(s, params),
      );
      const base = createDefaultProbabilityConfig();
      let cfg: ProbabilityConfig = base;
      if (distName === 'n' || distName === 'normal') {
        const mu = args[0] ?? 0;
        const sigma = Math.max(0.2, args[1] ?? 1);
        cfg = {
          ...base,
          distribution: 'normal',
          mu,
          sigma,
          rangeA: mu - sigma,
          rangeB: mu + sigma,
        };
      } else if (distName === 'b' || distName === 'binomial') {
        const trials = Math.max(2, Math.round(args[0] ?? 20));
        const prob = Math.max(0.02, Math.min(0.98, args[1] ?? 0.5));
        cfg = {
          ...base,
          distribution: 'binomial',
          trials,
          prob,
          rangeA: Math.floor(trials * prob - 2),
          rangeB: Math.ceil(trials * prob + 2),
        };
      } else if (distName === 'poisson') {
        const lambda = Math.max(0.3, args[0] ?? 4);
        cfg = {
          ...base,
          distribution: 'poisson',
          lambda,
          rangeA: Math.max(0, Math.floor(lambda - 2)),
          rangeB: Math.ceil(lambda + 2),
        };
      } else if (distName === 'exp') {
        const lambda = Math.max(0.2, args[0] ?? 1.5);
        cfg = {
          ...base,
          distribution: 'exponential',
          lambda,
          rangeA: 0,
          rangeB: Number((1 / lambda).toFixed(2)),
        };
      } else {
        const alpha = Math.max(0.5, args[0] ?? 3);
        const beta = Math.max(0.5, args[1] ?? 2);
        cfg = {
          ...base,
          distribution: 'beta',
          alpha,
          beta,
          rangeA: 0.25,
          rangeB: 0.75,
        };
      }
      const solved = solveProbability(cfg);
      return {
        ok: true,
        raw,
        latex: solved.latex,
        outputLabel: `E[X] = ${solved.theoreticalMean.toFixed(3)} · σ = ${solved.theoreticalStd.toFixed(3)}`,
        visualizable: true,
        visualReason: '概率密度 PDF / CDF 与蒙特卡洛 · ECharts 2D',
        visual: {
          kind: 'probability',
          engineLabel: 'ECharts 2D · 概率分布',
          config: cfg,
        },
      };
    }

    // 10. Implicit 2D Equation: LHS(x, y) = RHS(x, y) where neither side is just `z` or `y` or `f(x)`
    const eqIdx = dsl.indexOf('=');
    if (eqIdx > 0 && dsl.indexOf('=', eqIdx + 1) === -1) {
      const lhs = dsl.slice(0, eqIdx).trim();
      const rhs = dsl.slice(eqIdx + 1).trim();
      const isExplicitY =
        /^(?:y|f\s*\(\s*x\s*\)|g\s*\(\s*x\s*\)|h\s*\(\s*x\s*\))$/i.test(lhs);
      const isExplicitZ = /^(?:z|f\s*\(\s*x\s*,\s*y\s*\))$/i.test(lhs);
      if (
        !isExplicitY &&
        !isExplicitZ &&
        /\bx\b/i.test(dsl) &&
        /\by\b/i.test(dsl)
      ) {
        const diffExpr = `(${lhs}) - (${rhs})`;
        const bound = 3.6;
        const points = sampleImplicitContour(diffExpr, params, bound, 76);
        return {
          ok: true,
          raw,
          latex: `${exprToLatex(lhs)} = ${exprToLatex(rhs)}`,
          outputLabel: `二维隐函数等值线（Marching Squares 实时求解）`,
          visualizable: true,
          visualReason: '隐函数几何轨迹 F(x,y)=0 · ECharts 2D',
          visual: {
            kind: 'curve-2d',
            engineLabel: 'ECharts 2D · 隐函数轨迹',
            curve: {
              title: `${lhs} = ${rhs}`,
              xMin: -bound,
              xMax: bound,
              points,
            },
          },
        };
      }
    }

    // 11. 3D Surface / Gradient: z = f(x, y) or grad(f(x, y)) or any expression with both x and y
    const surfMatch = dsl.match(
      /^(?:z\s*=|f\s*\(\s*x\s*,\s*y\s*\)\s*=|grad\s*\()\s*(.+?)\)?$/i,
    );
    const candidateExpr = surfMatch ? surfMatch[1]!.trim() : dsl;
    const hasX = /\bx\b/i.test(candidateExpr);
    const hasY = /\by\b/i.test(candidateExpr);
    if ((surfMatch && (hasX || hasY)) || (hasX && hasY)) {
      const boundExpr = substituteParamsInExpr(candidateExpr, params);
      const cfg: Gradient3dConfig = {
        ...createDefaultGradient3dConfig(),
        expression: boundExpr,
      };
      const solved = solveGradient3d(cfg);
      if (!solved.ok) throw new Error(solved.error || '3D 曲面表达式无效');
      const endAdam =
        solved.trajectories.adam[solved.trajectories.adam.length - 1];
      return {
        ok: true,
        raw,
        latex: `z = ${exprToLatex(candidateExpr)}`,
        outputLabel: `z ∈ [${solved.zMin.toFixed(2)}, ${solved.zMax.toFixed(2)}]${endAdam ? ` · Adam Loss = ${endAdam.z.toFixed(3)}` : ''}`,
        visualizable: true,
        visualReason: '三维多元曲面与梯度下降 · Three.js 3D',
        visual: {
          kind: 'gradient-3d',
          engineLabel: 'Three.js 3D · 多元曲面与梯度',
          config: cfg,
        },
      };
    }

    // 12. 1D Function: f(x) = expr or y = expr or any expression containing x
    const fn1dMatch = dsl.match(/^(?:(?:[fgh]\s*\(\s*x\s*\)|y)\s*=\s*)?(.+)$/i);
    if (fn1dMatch && /\bx\b/i.test(fn1dMatch[1]!)) {
      const exprRaw = fn1dMatch[1]!.trim();
      const exprBound = substituteParamsInExpr(exprRaw, params);
      const cfg: CalculusConfig = {
        ...createDefaultCalculusConfig(),
        mode: 'tangent',
        expression: exprBound,
        xMin: -5,
        xMax: 5,
        tangentX: 1,
      };
      const solved = solveCalculus(cfg);
      if (!solved.ok) throw new Error(solved.error || '一元函数表达式无效');
      return {
        ok: true,
        raw,
        latex: `f(x) = ${exprToLatex(exprRaw)}`,
        outputLabel: solved.tangentPoint
          ? `f(1) = ${solved.tangentPoint.y.toFixed(3)} · f′(1) = ${solved.tangentPoint.slope.toFixed(3)}`
          : '已解析一元函数曲线',
        visualizable: true,
        visualReason: '二维解析函数曲线 · ECharts 2D',
        visual: {
          kind: 'curve-2d',
          engineLabel: 'ECharts 2D · 函数曲线',
          curve: {
            title: exprRaw,
            xMin: cfg.xMin,
            xMax: cfg.xMax,
            points: solved.curvePoints,
          },
        },
      };
    }

    // 13. Pure scalar calculation
    const scalar = evalScalarExpr(dsl, params);
    if (Number.isFinite(scalar)) {
      return {
        ok: true,
        raw,
        latex: `${exprToLatex(dsl)} = ${Number(scalar.toPrecision(10))}`,
        outputLabel: `= ${Number(scalar.toPrecision(10))}`,
        outputLatex: `= ${Number(scalar.toPrecision(10))}`,
        visualizable: false,
        visualReason: '纯标量计算公式',
      };
    }

    return {
      ok: false,
      raw,
      latex: exprToLatex(dsl),
      outputLabel: '无法求值',
      visualizable: false,
      visualReason: '请检查公式语法',
      error: '表达式未产生有限数值或几何对象',
    };
  } catch (err) {
    return {
      ok: false,
      raw,
      latex: exprToLatex(dsl),
      outputLabel: '语法待完善',
      visualizable: false,
      visualReason: '补全公式后自动实时渲染',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface FormulaStackEvaluation {
  items: Array<{
    item: FormulaExpressionItem;
    interpretation: FormulaInterpretation;
  }>;
  primaryVisual: FormulaVisualPayload | null;
}

/**
 * Evaluates a Desmos-style multi-expression stack simultaneously:
 * - Multiple 2D curves / integrals / derivatives / polar / implicit equations overlay together in `multi-curve-2d`!
 * - A 3D / Matrix / Probability item renders directly on its specialized engine.
 */
export function evaluateFormulaStack(
  expressions: readonly FormulaExpressionItem[],
  params: Record<string, number>,
): FormulaStackEvaluation {
  const evaluated = expressions.map((item) => ({
    item,
    interpretation: interpretHighOrderFormula(item.raw, params),
  }));

  const visibleValid = evaluated.filter(
    (entry) =>
      entry.item.visible &&
      entry.interpretation.ok &&
      entry.interpretation.visual,
  );

  if (visibleValid.length === 0) {
    return { items: evaluated, primaryVisual: null };
  }

  // If the first active visible item is a 3D or Probability scene, use it directly
  const firstVisual = visibleValid[0]!.interpretation.visual!;
  if (
    firstVisual.kind === 'linear-algebra' ||
    firstVisual.kind === 'gradient-3d' ||
    firstVisual.kind === 'vector-field-3d' ||
    firstVisual.kind === 'parametric-3d' ||
    firstVisual.kind === 'probability'
  ) {
    return { items: evaluated, primaryVisual: firstVisual };
  }

  // Otherwise combine all visible 2D curves & integrals onto ONE unified Desmos-style 2D canvas!
  const curves: CustomCurve2dData[] = [];
  let xMin = Infinity;
  let xMax = -Infinity;
  let needsEqualAspect = false;

  for (const { item, interpretation } of visibleValid) {
    const v = interpretation.visual!;
    if (v.kind === 'curve-2d') {
      curves.push({ ...v.curve, color: item.color });
      xMin = Math.min(xMin, v.curve.xMin);
      xMax = Math.max(xMax, v.curve.xMax);
      if (
        v.engineLabel.includes('极坐标') ||
        v.engineLabel.includes('隐函数')
      ) {
        needsEqualAspect = true;
      }
    } else if (v.kind === 'calculus') {
      const solved = solveCalculus(v.config);
      if (solved.ok) {
        const a = Math.min(v.config.integralA, v.config.integralB);
        const b = Math.max(v.config.integralA, v.config.integralB);
        const shadedPoints =
          v.config.mode === 'integral'
            ? solved.curvePoints.map(([x, y]): [number, number | null] => [
                x,
                x >= a && x <= b ? y : null,
              ])
            : undefined;
        curves.push({
          title: item.raw.slice(0, 36),
          xMin: v.config.xMin,
          xMax: v.config.xMax,
          points: solved.curvePoints,
          color: item.color,
          shadeArea: shadedPoints ? { a, b, points: shadedPoints } : undefined,
        });
        xMin = Math.min(xMin, v.config.xMin);
        xMax = Math.max(xMax, v.config.xMax);
      }
    }
  }

  if (curves.length === 0) {
    return { items: evaluated, primaryVisual: firstVisual };
  }

  if (!Number.isFinite(xMin) || !Number.isFinite(xMax)) {
    xMin = -5;
    xMax = 5;
  }

  return {
    items: evaluated,
    primaryVisual: {
      kind: 'multi-curve-2d',
      engineLabel:
        curves.length > 1
          ? `ECharts 2D · ${curves.length} 条公式叠加`
          : visibleValid[0]!.interpretation.visual!.engineLabel,
      scene: {
        xMin,
        xMax,
        aspectEqual: needsEqualAspect,
        curves,
      },
    },
  };
}
