import {
  compileMathExpression,
  solveLinearAlgebra,
  solveVectorField3d,
  type LinearAlgebraResult,
  type VectorField3dResult,
} from '../solvers/math-solvers';
import { gaussKronrod15 } from '../engines/math-bytecode-vm';
import {
  extractFreeParameters,
  normalizeLatexToDsl,
} from '../solvers/formula-interpreter';
import {
  evaluateMatrixCells,
  evaluateMatrixExpression,
  formatMatrixNumber,
  isMatrixAlgebraExpression,
  matCols,
  matDet,
  matRref,
  matRows,
  matTrace,
  matrixToLatex,
  parseNamedMatrixDef,
  type NumericMatrix,
} from '../solvers/matrix-algebra';
import { symbolicDifferentiate } from '../solvers/symbolic-math';
import type { FormulaParameterItem } from '../domain/math-studio-types';
import type { Matrix3x3 } from '../step-through/math-process-types';
import type { MathCoordinateView, MathSceneObject } from './math-scene-types';

export interface EvaluatedKeyPoint {
  x: number;
  y: number;
  kind: 'root' | 'extrema' | 'intersection';
  label: string;
  objectId: string;
  color: string;
}

export interface EvaluatedCurveStrip {
  /** Flat xyz triples in math coordinates (x, y, z) */
  points: Float32Array;
  /** Optional per-vertex alpha [0..1] for history wake trails */
  alphas?: Float32Array;
  /** True when coordinates are in (theta, r, 0) polar-bend space */
  polarDomain?: boolean;
}

export interface EvaluatedSurfaceMesh {
  nx: number;
  ny: number;
  /** Flat math-space xyz positions */
  positions: Float32Array;
  rawZ: Float32Array;
  zMin: number;
  zMax: number;
}

export interface EvaluatedSceneObject {
  object: MathSceneObject;
  ok: boolean;
  latex: string;
  readout: string;
  error?: string;
  /** Polyline strips for curves, polar curves, parametric curves, ODE trails */
  strips?: EvaluatedCurveStrip[];
  /** Unconnected segment pairs (x1,y1,z1, x2,y2,z2) for Marching Squares implicit contours */
  segments?: Float32Array;
  /** Optional shaded 2D polygon triangles (x,y,z) for definite integrals or inequalities */
  fillTriangles?: Float32Array;
  /** Optional symbolic derivative strip */
  derivativeStrip?: EvaluatedCurveStrip;
  /** Optional 3D surface grid */
  surface?: EvaluatedSurfaceMesh;
  /** Optional matrix transform analysis */
  matrixResult?: LinearAlgebraResult;
  /** Optional 3D vector field result */
  vectorFieldResult?: VectorField3dResult;
  /** Resolved vector endpoints (after param evaluation) */
  vectorResolved?: {
    origin: [number, number, number];
    tip: [number, number, number];
    magnitude: number;
  };
  /** Resolved point or plane geometry */
  pointPlaneResolved?: {
    mode: 'point' | 'plane';
    coords: [number, number, number];
    normal: [number, number, number];
    rhs: number;
    showNormal?: boolean;
  };
  /** Optional ODE scaling info so probe/HUD can show physical coordinates */
  odeMeta?: {
    scale: number;
    center: [number, number, number];
    endPoint: [number, number, number];
  };
  keyPoints: EvaluatedKeyPoint[];
  /** Compiled y(x) evaluator for fast cursor probe & zoom-adaptive curve resampling */
  probeFn2d?: (x: number) => number;
  /** Compiled symbolic derivative y'(x) for zoom-adaptive derivative overlay resampling */
  derivativeFn2d?: (x: number) => number;
  /** Compiled implicit F(x, y) evaluator for zoom-adaptive Marching Squares resampling */
  implicitFn2d?: (x: number, y: number) => number;
  /** Exact evaluated scalar answer when the expression is constant (for Desmos `ans` key) */
  scalarValue?: number;
  /** Right-aligned KaTeX output for Desmos matrix/calculator result cards (e.g. `= \begin{bmatrix}...\end{bmatrix}`) */
  resultLatex?: string;
}

export interface EvaluatedMathScene {
  items: EvaluatedSceneObject[];
  intersections: EvaluatedKeyPoint[];
  is3d: boolean;
  recommendedExtent: number;
}

export interface MathProbeHit {
  worldX: number;
  worldY: number;
  slope?: number;
  label: string;
  sublabel?: string;
  color: string;
  snappedKeyPoint?: EvaluatedKeyPoint;
}

function fmtNum(v: number, digits = 3): string {
  if (!Number.isFinite(v)) return 'NaN';
  if (Math.abs(v) < 1e-8) return '0';
  return Number(v.toFixed(digits)).toString();
}

function exprToLatexSimple(expr: string): string {
  return expr
    .replace(/\*\*/g, '^')
    .replace(/\*/g, ' \\cdot ')
    .replace(/%/g, '\\%')
    .replace(/°/g, '^{\\circ}')
    .replace(
      /\bnthroot\s*\(\s*([^,()]+)\s*,\s*([^()]+)\s*\)/gi,
      '\\sqrt[$1]{$2}',
    )
    .replace(/\btheta\b/g, '\\theta')
    .replace(/\bphi\b/g, '\\phi')
    .replace(/\bpi\b/g, '\\pi')
    .replace(/\basin\b/g, '\\sin^{-1}')
    .replace(/\bacos\b/g, '\\cos^{-1}')
    .replace(/\batan\b/g, '\\tan^{-1}')
    .replace(/\bsin\b/g, '\\sin')
    .replace(/\bcos\b/g, '\\cos')
    .replace(/\btan\b/g, '\\tan')
    .replace(/\bexp\b/g, '\\exp')
    .replace(/\blog10\b/g, '\\log_{10}')
    .replace(/\bln\b/g, '\\ln')
    .replace(/\bsqrt\b/g, '\\sqrt');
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

function parseTupleExpr(
  raw: string,
  params: Record<string, number>,
): [number, number, number] | null {
  const match = raw.match(/\(([^)]+)\)/);
  if (!match) return null;
  const parts = splitTopLevelCommas(match[1]!);
  if (parts.length < 2 || parts.length > 3) return null;
  const paramNames = Object.keys(params);
  const vals = parts.map((p) => {
    const fn = compileMathExpression(p, paramNames);
    return fn(params);
  });
  if (vals.some((v) => !Number.isFinite(v))) return null;
  return [vals[0]!, vals[1]!, vals[2] ?? 0];
}

function parseMatrixFromRaw(
  raw: string,
  params: Record<string, number>,
): { dimension: 2 | 3; matrix: Matrix3x3 } | null {
  const dsl = normalizeLatexToDsl(raw);
  const cleaned = dsl.replace(/^[A-Za-z]\s*=\s*/, '').trim();
  if (!cleaned.startsWith('[[') || !cleaned.endsWith(']]')) return null;
  const inner = cleaned.slice(1, -1).trim();
  const rowMatches = inner.match(/\[[^\]]+\]/g);
  if (!rowMatches || (rowMatches.length !== 2 && rowMatches.length !== 3)) {
    return null;
  }
  const dim = rowMatches.length as 2 | 3;
  const paramNames = Object.keys(params);
  const m: Matrix3x3 = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let r = 0; r < dim; r += 1) {
    const cells = splitTopLevelCommas(rowMatches[r]!.slice(1, -1));
    if (cells.length !== dim) return null;
    for (let c = 0; c < dim; c += 1) {
      const fn = compileMathExpression(cells[c]!, paramNames);
      const val = fn(params);
      if (!Number.isFinite(val)) return null;
      m[r]![c] = val;
    }
  }
  return { dimension: dim, matrix: m };
}

function bisectRoot(
  fn: (x: number) => number,
  x0: number,
  x1: number,
): number | null {
  let a = x0;
  let b = x1;
  let fa = fn(a);
  let fb = fn(b);
  if (!Number.isFinite(fa) || !Number.isFinite(fb)) return null;
  if (Math.abs(fa) < 1e-9) return a;
  if (Math.abs(fb) < 1e-9) return b;
  if (fa * fb > 0) return null;
  for (let i = 0; i < 22; i += 1) {
    const mid = 0.5 * (a + b);
    const fm = fn(mid);
    if (!Number.isFinite(fm)) return null;
    if (Math.abs(fm) < 1e-9) return mid;
    if (fa * fm <= 0) {
      b = mid;
      fb = fm;
    } else {
      a = mid;
      fa = fm;
    }
  }
  return 0.5 * (a + b);
}

function buildPolylineStrips(
  xs: number[],
  ys: number[],
  zs: number[],
  jumpThreshold = 18,
  polarDomain = false,
): EvaluatedCurveStrip[] {
  const strips: EvaluatedCurveStrip[] = [];
  let buf: number[] = [];
  const flush = () => {
    if (buf.length >= 6) {
      strips.push({ points: new Float32Array(buf), polarDomain });
    }
    buf = [];
  };
  let prevX = NaN;
  let prevY = NaN;
  let prevZ = NaN;
  for (let i = 0; i < xs.length; i += 1) {
    const x = xs[i]!;
    const y = ys[i]!;
    const z = zs[i]!;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      flush();
      prevX = NaN;
      continue;
    }
    if (
      Number.isFinite(prevX) &&
      Math.hypot(x - prevX, y - prevY, z - prevZ) > jumpThreshold
    ) {
      flush();
    }
    buf.push(x, y, z);
    prevX = x;
    prevY = y;
    prevZ = z;
  }
  flush();
  return strips;
}

function evaluateExplicit2d(
  obj: MathSceneObject,
  params: Record<string, number>,
  view: MathCoordinateView,
): EvaluatedSceneObject {
  const dsl = normalizeLatexToDsl(obj.raw);
  const paramNames = Object.keys(params);
  let targetExpr = dsl
    .replace(/^(?:y|f\s*\(\s*x\s*\)|g\s*\(\s*x\s*\))\s*=\s*/i, '')
    .trim();
  let latex = `y = ${exprToLatexSimple(targetExpr)}`;

  // Support d/dx (...) or d^2/dx^2 (...) directly inside explicit object
  const derivMatch = targetExpr.match(
    /^d(?:\^(\d+))?\s*\/\s*dx(?:\^\d+)?\s*\((.+)\)$/i,
  );
  if (derivMatch) {
    const order = derivMatch[1]
      ? Math.min(3, Math.max(1, Number(derivMatch[1])))
      : 1;
    let inner = derivMatch[2]!.trim();
    const sym = symbolicDifferentiate(inner, 'x');
    if (sym.ok) {
      inner = sym.dsl;
      if (order >= 2) {
        const sym2 = symbolicDifferentiate(inner, 'x');
        if (sym2.ok) inner = sym2.dsl;
      }
      targetExpr = inner;
      latex = `\\frac{d${order > 1 ? `^${order}` : ''}}{dx${order > 1 ? `^${order}` : ''}}(${exprToLatexSimple(derivMatch[2]!)}) = ${exprToLatexSimple(targetExpr)}`;
    }
  }

  // Support sum(k=a..b, body)
  const sumMatch = targetExpr.match(
    /^sum\s*\(\s*([a-z])\s*=\s*(-?\d+)\s*\.\.\s*(-?\d+)\s*,\s*(.+)\)$/i,
  );
  let evalY: (x: number) => number;
  if (sumMatch) {
    const idxVar = sumMatch[1]!;
    const sStart = Number(sumMatch[2]);
    const sEnd = Math.min(sStart + 60, Number(sumMatch[3]));
    const bodyFn = compileMathExpression(sumMatch[4]!, [
      'x',
      idxVar,
      ...paramNames,
    ]);
    evalY = (x: number) => {
      let acc = 0;
      for (let k = sStart; k <= sEnd; k += 1) {
        acc += bodyFn({ ...params, x, [idxVar]: k });
      }
      return acc;
    };
    latex = `\\sum_{${idxVar}=${sStart}}^{${sEnd}} ${exprToLatexSimple(sumMatch[4]!)}`;
  } else {
    const compiled = compileMathExpression(targetExpr || '0', [
      'x',
      ...paramNames,
    ]);
    evalY = (x: number) => compiled({ ...params, x });
  }

  const xMin = Number.isFinite(obj.domain.min)
    ? obj.domain.min
    : view.range[0][0];
  const xMax = Number.isFinite(obj.domain.max)
    ? obj.domain.max
    : view.range[0][1];
  const n = Math.max(48, Math.min(800, Math.round(obj.domain.samples || 240)));
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const keyPoints: EvaluatedKeyPoint[] = [];

  for (let i = 0; i <= n; i += 1) {
    const x = xMin + ((xMax - xMin) * i) / n;
    const y = evalY(x);
    xs.push(x);
    ys.push(Math.abs(y) > 400 ? NaN : y);
    zs.push(0);
  }

  // Detect roots & local extrema when enabled
  if (obj.style.showKeyPoints !== false) {
    for (let i = 1; i < xs.length; i += 1) {
      const y0 = ys[i - 1]!;
      const y1 = ys[i]!;
      if (
        Number.isFinite(y0) &&
        Number.isFinite(y1) &&
        y0 * y1 <= 0 &&
        Math.abs(y1 - y0) < 12
      ) {
        const rootX = bisectRoot(evalY, xs[i - 1]!, xs[i]!);
        if (rootX !== null && keyPoints.length < 16) {
          keyPoints.push({
            x: rootX,
            y: 0,
            kind: 'root',
            label: `零点 (${fmtNum(rootX, 2)}, 0)`,
            objectId: obj.id,
            color: obj.color,
          });
        }
      }
      if (i >= 2) {
        const ym = ys[i - 1]!;
        const yl = ys[i - 2]!;
        const yr = ys[i]!;
        if (Number.isFinite(yl) && Number.isFinite(ym) && Number.isFinite(yr)) {
          const isMax = ym > yl && ym > yr && ym - Math.min(yl, yr) > 1e-4;
          const isMin = ym < yl && ym < yr && Math.max(yl, yr) - ym > 1e-4;
          if ((isMax || isMin) && keyPoints.length < 20) {
            keyPoints.push({
              x: xs[i - 1]!,
              y: ym,
              kind: 'extrema',
              label: `${isMax ? '极大' : '极小'} (${fmtNum(xs[i - 1]!, 2)}, ${fmtNum(ym, 2)})`,
              objectId: obj.id,
              color: obj.color,
            });
          }
        }
      }
    }
  }

  const strips = buildPolylineStrips(
    xs,
    ys,
    zs,
    Math.max(8, (xMax - xMin) * 1.4),
  );
  const readouts: string[] = [];

  // Optional symbolic derivative overlay
  let derivativeStrip: EvaluatedCurveStrip | undefined;
  let derivativeFn2d: ((x: number) => number) | undefined;
  if (obj.style.showDerivative && !sumMatch) {
    const sym = symbolicDifferentiate(targetExpr, 'x');
    if (sym.ok) {
      const dFn = compileMathExpression(sym.dsl, ['x', ...paramNames]);
      derivativeFn2d = (x: number) => dFn({ ...params, x });
      const dYs = xs.map((x) => {
        const v = derivativeFn2d!(x);
        return Math.abs(v) > 400 ? NaN : v;
      });
      const dStrips = buildPolylineStrips(xs, dYs, zs);
      derivativeStrip = dStrips[0];
      readouts.push(`f'(x) = ${sym.dsl}`);
    }
  }

  // Optional QUADPACK definite integral area fill
  let fillTriangles: Float32Array | undefined;
  if (obj.style.showIntegral) {
    const a = obj.style.integralA ?? 0;
    const b = obj.style.integralB ?? Math.PI;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const gkVal = gaussKronrod15(evalY, lo, hi, 1e-7);
    const integralVal = a <= b ? gkVal : -gkVal;
    readouts.push(
      `∫[${fmtNum(a, 2)}, ${fmtNum(b, 2)}] = ${fmtNum(integralVal, 4)}`,
    );
    const segs = 96;
    const tris: number[] = [];
    for (let i = 0; i < segs; i += 1) {
      const x0 = lo + ((hi - lo) * i) / segs;
      const x1 = lo + ((hi - lo) * (i + 1)) / segs;
      const y0 = evalY(x0);
      const y1 = evalY(x1);
      if (!Number.isFinite(y0) || !Number.isFinite(y1)) continue;
      tris.push(x0, 0, -0.01, x1, 0, -0.01, x1, y1, -0.01);
      tris.push(x0, 0, -0.01, x1, y1, -0.01, x0, y0, -0.01);
    }
    fillTriangles = new Float32Array(tris);
  }

  const hasXVar = /\bx\b/i.test(targetExpr);
  const midY = evalY(0.5 * (xMin + xMax));
  const isConstantScalar = !hasXVar && Number.isFinite(midY);
  if (isConstantScalar && !derivMatch && !sumMatch) {
    latex = `${exprToLatexSimple(targetExpr)} = ${fmtNum(midY, 6)}`;
  }

  if (readouts.length === 0) {
    if (isConstantScalar) {
      readouts.push(`= ${fmtNum(midY, 6)} · 常量线 y = ${fmtNum(midY, 3)}`);
    } else {
      readouts.push(
        `域 [${fmtNum(xMin, 2)}, ${fmtNum(xMax, 2)}] · 零点/极值 ${keyPoints.length} 处 · f(mid)=${fmtNum(midY, 2)}`,
      );
    }
  }

  return {
    object: obj,
    ok: true,
    latex,
    readout: readouts.join(' · '),
    strips,
    derivativeStrip,
    fillTriangles,
    keyPoints,
    probeFn2d: evalY,
    derivativeFn2d,
    scalarValue: isConstantScalar ? midY : undefined,
  };
}

/**
 * Fast zoom-adaptive 2D explicit curve sampler (GeoGebra-style):
 * Samples across the live visible horizontal bounds with adaptive midpoint
 * refinement wherever slope curvature spikes, and cleanly splits vertical asymptotes.
 */
export function sampleExplicitCurveForViewport(
  evalY: (x: number) => number,
  xMin: number,
  xMax: number,
  ySpan: number,
  baseSamples = 560,
): EvaluatedCurveStrip[] {
  if (!Number.isFinite(xMin) || !Number.isFinite(xMax) || xMax <= xMin) {
    return [];
  }
  const n = Math.max(120, Math.min(1100, Math.round(baseSamples)));
  const dx = (xMax - xMin) / n;
  const safeYSpan = Math.max(1e-13, ySpan);
  const yClip = safeYSpan * 8;
  const jumpThreshold = Math.max(safeYSpan * 1.65, (xMax - xMin) * 1.45);

  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];

  let prevX = xMin;
  let prevY = evalY(prevX);
  if (!Number.isFinite(prevY) || Math.abs(prevY) > yClip) prevY = NaN;
  xs.push(prevX);
  ys.push(prevY);
  zs.push(0);

  for (let i = 1; i <= n; i += 1) {
    const x = xMin + i * dx;
    let y = evalY(x);
    if (!Number.isFinite(y) || Math.abs(y) > yClip) y = NaN;

    // Adaptive local midpoint refinement on steep slopes / rapid oscillations
    if (
      Number.isFinite(prevY) &&
      Number.isFinite(y) &&
      Math.abs(y - prevY) > safeYSpan * 0.045 &&
      Math.abs(y - prevY) < jumpThreshold
    ) {
      const mx = 0.5 * (prevX + x);
      const my = evalY(mx);
      if (Number.isFinite(my) && Math.abs(my) <= yClip) {
        const linearMid = 0.5 * (prevY + y);
        if (Math.abs(my - linearMid) > safeYSpan * 0.0025) {
          const q1x = 0.5 * (prevX + mx);
          const q1y = evalY(q1x);
          if (Number.isFinite(q1y) && Math.abs(q1y) <= yClip) {
            xs.push(q1x);
            ys.push(q1y);
            zs.push(0);
          }
          xs.push(mx);
          ys.push(my);
          zs.push(0);
          const q3x = 0.5 * (mx + x);
          const q3y = evalY(q3x);
          if (Number.isFinite(q3y) && Math.abs(q3y) <= yClip) {
            xs.push(q3x);
            ys.push(q3y);
            zs.push(0);
          }
        }
      }
    }

    xs.push(x);
    ys.push(y);
    zs.push(0);
    prevX = x;
    prevY = y;
  }

  return buildPolylineStrips(xs, ys, zs, jumpThreshold);
}

/**
 * Fast zoom-adaptive Marching Squares contour sampler for implicit 2D equations F(x,y)=0.
 */
export function sampleImplicitSegmentsForViewport(
  evalF: (x: number, y: number) => number,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
  gridN = 84,
): Float32Array {
  const n = Math.max(32, Math.min(120, Math.round(gridN)));
  const field = new Float32Array((n + 1) * (n + 1));
  const dx = (xMax - xMin) / n;
  const dy = (yMax - yMin) / n;
  for (let j = 0; j <= n; j += 1) {
    const y = yMin + j * dy;
    for (let i = 0; i <= n; i += 1) {
      const x = xMin + i * dx;
      const v = evalF(x, y);
      field[j * (n + 1) + i] = Number.isFinite(v) ? v : NaN;
    }
  }
  const segs: number[] = [];
  const interp = (a: number, b: number, fa: number, fb: number) => {
    const d = fb - fa;
    if (Math.abs(d) < 1e-12) return 0.5 * (a + b);
    return a + (-fa / d) * (b - a);
  };
  for (let j = 0; j < n; j += 1) {
    const y0 = yMin + j * dy;
    const y1 = y0 + dy;
    for (let i = 0; i < n; i += 1) {
      const x0 = xMin + i * dx;
      const x1 = x0 + dx;
      const f00 = field[j * (n + 1) + i]!;
      const f10 = field[j * (n + 1) + (i + 1)]!;
      const f11 = field[(j + 1) * (n + 1) + (i + 1)]!;
      const f01 = field[(j + 1) * (n + 1) + i]!;
      if (
        !Number.isFinite(f00) ||
        !Number.isFinite(f10) ||
        !Number.isFinite(f11) ||
        !Number.isFinite(f01)
      ) {
        continue;
      }
      const crossings: Array<[number, number]> = [];
      if (f00 < 0 !== f10 < 0) crossings.push([interp(x0, x1, f00, f10), y0]);
      if (f10 < 0 !== f11 < 0) crossings.push([x1, interp(y0, y1, f10, f11)]);
      if (f11 < 0 !== f01 < 0) crossings.push([interp(x1, x0, f11, f01), y1]);
      if (f01 < 0 !== f00 < 0) crossings.push([x0, interp(y1, y0, f01, f00)]);
      if (crossings.length >= 2) {
        segs.push(
          crossings[0]![0],
          crossings[0]![1],
          0,
          crossings[1]![0],
          crossings[1]![1],
          0,
        );
      }
      if (crossings.length === 4) {
        segs.push(
          crossings[2]![0],
          crossings[2]![1],
          0,
          crossings[3]![0],
          crossings[3]![1],
          0,
        );
      }
    }
  }
  return new Float32Array(segs);
}

function evaluateImplicit2d(
  obj: MathSceneObject,
  params: Record<string, number>,
): EvaluatedSceneObject {
  const dsl = normalizeLatexToDsl(obj.raw);
  const parts = dsl.split('=');
  const expr =
    parts.length >= 2
      ? `(${parts[0]!.trim()}) - (${parts.slice(1).join('=').trim()})`
      : dsl;
  const fn = compileMathExpression(expr || 'x^2 + y^2 - 1', [
    'x',
    'y',
    ...Object.keys(params),
  ]);

  const xMin = obj.domain.min ?? -4;
  const xMax = obj.domain.max ?? 4;
  const yMin = obj.domain.min2 ?? xMin;
  const yMax = obj.domain.max2 ?? xMax;
  const gridN = Math.max(
    28,
    Math.min(120, Math.round(obj.domain.samples || 72)),
  );

  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i <= gridN; i += 1) {
    xs.push(xMin + ((xMax - xMin) * i) / gridN);
    ys.push(yMin + ((yMax - yMin) * i) / gridN);
  }
  const grid = new Float64Array((gridN + 1) * (gridN + 1));
  for (let r = 0; r <= gridN; r += 1) {
    for (let c = 0; c <= gridN; c += 1) {
      grid[r * (gridN + 1) + c] = fn({ ...params, x: xs[c]!, y: ys[r]! });
    }
  }

  const segs: number[] = [];
  const interp = (
    x1: number,
    y1: number,
    v1: number,
    x2: number,
    y2: number,
    v2: number,
  ): [number, number] => {
    const denom = v2 - v1;
    const t =
      Math.abs(denom) < 1e-12 ? 0.5 : Math.max(0, Math.min(1, -v1 / denom));
    return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
  };

  const stride = gridN + 1;
  for (let r = 0; r < gridN; r += 1) {
    const y0 = ys[r]!;
    const y1 = ys[r + 1]!;
    for (let c = 0; c < gridN; c += 1) {
      const x0 = xs[c]!;
      const x1 = xs[c + 1]!;
      const v00 = grid[r * stride + c]!;
      const v10 = grid[r * stride + c + 1]!;
      const v11 = grid[(r + 1) * stride + c + 1]!;
      const v01 = grid[(r + 1) * stride + c]!;
      if (
        !Number.isFinite(v00) ||
        !Number.isFinite(v10) ||
        !Number.isFinite(v11) ||
        !Number.isFinite(v01)
      ) {
        continue;
      }
      const hits: Array<[number, number]> = [];
      if (v00 < 0 !== v10 < 0) hits.push(interp(x0, y0, v00, x1, y0, v10));
      if (v10 < 0 !== v11 < 0) hits.push(interp(x1, y0, v10, x1, y1, v11));
      if (v11 < 0 !== v01 < 0) hits.push(interp(x1, y1, v11, x0, y1, v01));
      if (v01 < 0 !== v00 < 0) hits.push(interp(x0, y1, v01, x0, y0, v00));
      if (hits.length === 2) {
        segs.push(hits[0]![0], hits[0]![1], 0, hits[1]![0], hits[1]![1], 0);
      } else if (hits.length === 4) {
        segs.push(hits[0]![0], hits[0]![1], 0, hits[1]![0], hits[1]![1], 0);
        segs.push(hits[2]![0], hits[2]![1], 0, hits[3]![0], hits[3]![1], 0);
      }
    }
  }

  return {
    object: obj,
    ok: true,
    latex: exprToLatexSimple(dsl),
    readout: `隐式等值线 · ${segs.length / 6} 线段`,
    segments: new Float32Array(segs),
    implicitFn2d: (x: number, y: number) => fn({ ...params, x, y }),
    keyPoints: [],
  };
}

function evaluatePolar2d(
  obj: MathSceneObject,
  params: Record<string, number>,
  view: MathCoordinateView,
): EvaluatedSceneObject {
  const dsl = normalizeLatexToDsl(obj.raw);
  const rhs =
    dsl.replace(/^r\s*(?:\(\s*theta\s*\))?\s*=\s*/i, '').trim() || '1';
  const fn = compileMathExpression(rhs, ['theta', 't', ...Object.keys(params)]);

  const tMin = obj.domain.min ?? 0;
  const tMax = obj.domain.max ?? 2 * Math.PI;
  const n = Math.max(80, Math.min(720, Math.round(obj.domain.samples || 300)));
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const usePolarDomain = view.space === 'polar';

  let maxR = 0;
  for (let i = 0; i <= n; i += 1) {
    const theta = tMin + ((tMax - tMin) * i) / n;
    const r = fn({ ...params, theta, t: theta });
    if (!Number.isFinite(r) || Math.abs(r) > 200) {
      xs.push(NaN);
      ys.push(NaN);
      zs.push(0);
      continue;
    }
    maxR = Math.max(maxR, Math.abs(r));
    if (usePolarDomain) {
      // Feed (theta, r, 0) into GPU polarBend shader so bend 0->1 smoothly unrolls/curls!
      xs.push(theta);
      ys.push(r);
      zs.push(0);
    } else {
      xs.push(r * Math.cos(theta));
      ys.push(r * Math.sin(theta));
      zs.push(0);
    }
  }

  return {
    object: obj,
    ok: true,
    latex: `r(\\theta) = ${exprToLatexSimple(rhs)}`,
    readout: `θ ∈ [${fmtNum(tMin, 2)}, ${fmtNum(tMax, 2)}] · max |r| = ${fmtNum(maxR, 2)}`,
    strips: buildPolylineStrips(xs, ys, zs, 25, usePolarDomain),
    keyPoints: [],
  };
}

function evaluateInequality2d(
  obj: MathSceneObject,
  params: Record<string, number>,
  view: MathCoordinateView,
): EvaluatedSceneObject {
  const dsl = normalizeLatexToDsl(obj.raw);
  const opMatch = dsl.match(/(<=|>=|≤|≥|<|>)/);
  const rawOp = opMatch?.[1] ?? obj.inequalityOp ?? '<=';
  const isUpper = rawOp === '>=' || rawOp === '≥' || rawOp === '>';
  const rhs =
    opMatch && opMatch.index !== undefined
      ? dsl.slice(opMatch.index + rawOp.length).trim()
      : dsl.replace(/^y\s*=\s*/i, '').trim();

  const fn = compileMathExpression(rhs || '0', ['x', ...Object.keys(params)]);
  const xMin = obj.domain.min ?? view.range[0][0];
  const xMax = obj.domain.max ?? view.range[0][1];
  const yFloor = isUpper ? view.range[1][1] : view.range[1][0];
  const n = Math.max(48, Math.min(280, Math.round(obj.domain.samples || 140)));

  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const tris: number[] = [];

  for (let i = 0; i <= n; i += 1) {
    const x = xMin + ((xMax - xMin) * i) / n;
    const y = fn({ ...params, x });
    xs.push(x);
    ys.push(Math.abs(y) > 200 ? NaN : y);
    zs.push(0);
    if (i > 0) {
      const x0 = xs[i - 1]!;
      const y0 = ys[i - 1]!;
      if (Number.isFinite(y0) && Number.isFinite(y)) {
        tris.push(x0, yFloor, -0.02, x, yFloor, -0.02, x, y, -0.02);
        tris.push(x0, yFloor, -0.02, x, y, -0.02, x0, y0, -0.02);
      }
    }
  }

  const opTex =
    rawOp === '<=' || rawOp === '≤'
      ? '\\le'
      : rawOp === '>=' || rawOp === '≥'
        ? '\\ge'
        : rawOp;

  return {
    object: obj,
    ok: true,
    latex: `y ${opTex} ${exprToLatexSimple(rhs)}`,
    readout: `不等式可行域 [${fmtNum(xMin, 2)}, ${fmtNum(xMax, 2)}]`,
    strips: buildPolylineStrips(xs, ys, zs),
    fillTriangles: new Float32Array(tris),
    keyPoints: [],
    probeFn2d: (x) => fn({ ...params, x }),
  };
}

function evaluateParametricCurve(
  obj: MathSceneObject,
  params: Record<string, number>,
): EvaluatedSceneObject {
  const dsl = normalizeLatexToDsl(obj.raw);
  const rhs = dsl.replace(/^[a-zA-Z]\s*\(\s*[a-zA-Z]\s*\)\s*=\s*/i, '').trim();
  const parenMatch = rhs.match(/\(([\s\S]+)\)/);
  const parts = parenMatch
    ? splitTopLevelCommas(parenMatch[1]!)
    : ['cos(t)', 'sin(t)', '0'];
  const paramNames = Object.keys(params);
  const fx = compileMathExpression(parts[0] ?? 'cos(t)', ['t', ...paramNames]);
  const fy = compileMathExpression(parts[1] ?? 'sin(t)', ['t', ...paramNames]);
  const fz = compileMathExpression(parts[2] ?? '0', ['t', ...paramNames]);

  const tMin = obj.domain.min ?? 0;
  const tMax = obj.domain.max ?? 4 * Math.PI;
  const n = Math.max(80, Math.min(800, Math.round(obj.domain.samples || 260)));

  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i <= n; i += 1) {
    const t = tMin + ((tMax - tMin) * i) / n;
    xs.push(fx({ ...params, t }));
    ys.push(fy({ ...params, t }));
    zs.push(fz({ ...params, t }));
  }

  return {
    object: obj,
    ok: true,
    latex: `\\mathbf{r}(t) = (${parts.map(exprToLatexSimple).join(',\\; ')})`,
    readout: `t ∈ [${fmtNum(tMin, 2)}, ${fmtNum(tMax, 2)}] · ${n} 点`,
    strips: buildPolylineStrips(xs, ys, zs, 40),
    keyPoints: [],
  };
}

function evaluateSurface3d(
  obj: MathSceneObject,
  params: Record<string, number>,
): EvaluatedSceneObject {
  const dsl = normalizeLatexToDsl(obj.raw);
  const rhs =
    dsl.replace(/^(?:z|f\s*\(\s*x\s*,\s*y\s*\))\s*=\s*/i, '').trim() ||
    '0.25 * (x^2 - y^2)';
  const fn = compileMathExpression(rhs, ['x', 'y', ...Object.keys(params)]);

  const xMin = obj.domain.min ?? -3.2;
  const xMax = obj.domain.max ?? 3.2;
  const yMin = obj.domain.min2 ?? xMin;
  const yMax = obj.domain.max2 ?? xMax;
  const res = Math.max(16, Math.min(72, Math.round(obj.domain.samples || 44)));

  const count = (res + 1) * (res + 1);
  const positions = new Float32Array(count * 3);
  const rawZ = new Float32Array(count);
  let zMin = Infinity;
  let zMax = -Infinity;

  let idx = 0;
  for (let r = 0; r <= res; r += 1) {
    const y = yMin + ((yMax - yMin) * r) / res;
    for (let c = 0; c <= res; c += 1) {
      const x = xMin + ((xMax - xMin) * c) / res;
      const raw = fn({ ...params, x, y });
      const z = Number.isFinite(raw) ? Math.max(-24, Math.min(24, raw)) : 0;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      rawZ[idx] = z;
      if (z < zMin) zMin = z;
      if (z > zMax) zMax = z;
      idx += 1;
    }
  }
  if (!Number.isFinite(zMin)) {
    zMin = -1;
    zMax = 1;
  }

  return {
    object: obj,
    ok: true,
    latex: `z = ${exprToLatexSimple(rhs)}`,
    readout: `z ∈ [${fmtNum(zMin, 2)}, ${fmtNum(zMax, 2)}] · ${res}×${res} 网格`,
    surface: { nx: res + 1, ny: res + 1, positions, rawZ, zMin, zMax },
    keyPoints: [],
  };
}

function matrixExprToLatex(expr: string): string {
  return expr
    .trim()
    .replace(/\*\*/g, '^')
    .replace(/\*/g, ' \\cdot ')
    .replace(/\^\s*\(\s*-1\s*\)/g, '^{-1}')
    .replace(/\^\s*-1\b/g, '^{-1}')
    .replace(/\^\s*T\b/g, '^{T}')
    .replace(/\^\s*\(([^()]+)\)/g, '^{$1}')
    .replace(/\brref\s*\(/gi, '\\operatorname{rref}(')
    .replace(/\btrace\s*\(/gi, '\\operatorname{trace}(')
    .replace(/\bdet\s*\(/gi, '\\det(')
    .replace(/\bsqrt\b/g, '\\sqrt');
}

function toVisualMatrixResult(
  mat: NumericMatrix,
  obj: MathSceneObject,
): LinearAlgebraResult | undefined {
  const rows = matRows(mat);
  const cols = matCols(mat);
  if ((rows === 2 && cols === 2) || (rows === 3 && cols === 3)) {
    const dim: 2 | 3 = rows === 3 ? 3 : 2;
    const mat3: Matrix3x3 = [
      [mat[0]?.[0] ?? 0, mat[0]?.[1] ?? 0, dim === 3 ? (mat[0]?.[2] ?? 0) : 0],
      [mat[1]?.[0] ?? 0, mat[1]?.[1] ?? 0, dim === 3 ? (mat[1]?.[2] ?? 0) : 0],
      [
        dim === 3 ? (mat[2]?.[0] ?? 0) : 0,
        dim === 3 ? (mat[2]?.[1] ?? 0) : 0,
        dim === 3 ? (mat[2]?.[2] ?? 1) : 1,
      ],
    ];
    return solveLinearAlgebra({
      dimension: dim,
      matrix: mat3,
      t: obj.matrixData?.t ?? 1,
      showGrid: obj.matrixData?.showGrid ?? true,
      showUnitRegion: obj.matrixData?.showUnitRegion ?? true,
      showEigenvectors: obj.matrixData?.showEigen ?? true,
      showSvdEllipse: obj.matrixData?.showSvd ?? true,
      vectors: [],
    });
  }
  return undefined;
}

function evaluateNamedMatrixDefObject(
  obj: MathSceneObject,
  params: Record<string, number>,
): EvaluatedSceneObject | null {
  const def = parseNamedMatrixDef(obj.raw);
  if (!def) return null;
  const mat = evaluateMatrixCells(def.cells, params);
  const rows = matRows(mat);
  const cols = matCols(mat);
  const matrixResult = toVisualMatrixResult(mat, obj);
  const { rank } = matRref(mat);
  const readoutParts = [`${rows}×${cols} 矩阵`, `rank = ${rank}`];
  if (rows === cols) {
    readoutParts.push(`det = ${formatMatrixNumber(matDet(mat), 3)}`);
    readoutParts.push(`tr = ${formatMatrixNumber(matTrace(mat), 3)}`);
  }
  return {
    object: obj,
    ok: true,
    latex: `${def.name} = ${matrixToLatex(mat, 4)}`,
    readout: readoutParts.join(' · '),
    matrixResult,
    keyPoints: [],
  };
}

function evaluateMatrixAlgebraObject(
  obj: MathSceneObject,
  definedMatrices: Readonly<Record<string, NumericMatrix>>,
  params: Record<string, number>,
): EvaluatedSceneObject {
  const evalRes = evaluateMatrixExpression(obj.raw, definedMatrices, params);
  const exprLatex = matrixExprToLatex(obj.raw);
  if (evalRes.kind === 'scalar') {
    const formatted = formatMatrixNumber(evalRes.value, 6);
    return {
      object: obj,
      ok: true,
      latex: exprLatex,
      resultLatex: `= ${formatted}`,
      readout: `= ${formatted}`,
      scalarValue: evalRes.value,
      keyPoints: [],
    };
  }
  const mat = evalRes.value;
  const rows = matRows(mat);
  const cols = matCols(mat);
  const matrixResult = toVisualMatrixResult(mat, obj);
  const readoutParts = [`${rows}×${cols} 结果矩阵`];
  if (rows === cols) {
    readoutParts.push(`det = ${formatMatrixNumber(matDet(mat), 3)}`);
    readoutParts.push(`tr = ${formatMatrixNumber(matTrace(mat), 3)}`);
  } else {
    readoutParts.push(`rank = ${matRref(mat).rank}`);
  }
  return {
    object: obj,
    ok: true,
    latex: exprLatex,
    resultLatex: `= ${matrixToLatex(mat, 4)}`,
    readout: readoutParts.join(' · '),
    matrixResult,
    keyPoints: [],
  };
}

function evaluateMatrixObject(
  obj: MathSceneObject,
  params: Record<string, number>,
  definedMatrices: Readonly<Record<string, NumericMatrix>> = {},
): EvaluatedSceneObject {
  const named = evaluateNamedMatrixDefObject(obj, params);
  if (named) return named;
  if (isMatrixAlgebraExpression(obj.raw, definedMatrices)) {
    return evaluateMatrixAlgebraObject(obj, definedMatrices, params);
  }
  const parsed = parseMatrixFromRaw(obj.raw, params);
  const dim = obj.matrixData?.dimension ?? parsed?.dimension ?? 2;
  const mat: Matrix3x3 = obj.matrixData?.matrix ??
    parsed?.matrix ?? [
      [1.6, 0.5, 0],
      [0.2, 1.2, 0],
      [0, 0, 1],
    ];
  const t = obj.matrixData?.t ?? 1;
  const result = solveLinearAlgebra({
    dimension: dim,
    matrix: mat,
    t,
    showGrid: obj.matrixData?.showGrid ?? true,
    showUnitRegion: obj.matrixData?.showUnitRegion ?? true,
    showEigenvectors: obj.matrixData?.showEigen ?? true,
    showSvdEllipse: obj.matrixData?.showSvd ?? true,
    vectors: [],
  });

  const rowsTex = mat
    .slice(0, dim)
    .map((row) =>
      row
        .slice(0, dim)
        .map((v) => fmtNum(v, 2))
        .join(' & '),
    )
    .join(' \\\\ ');
  const svdStr = result.svd2d
    ? ` · σ=(${result.svd2d.sigma1.toFixed(2)}, ${result.svd2d.sigma2.toFixed(2)})`
    : '';

  return {
    object: obj,
    ok: true,
    latex: `A = \\begin{bmatrix} ${rowsTex} \\end{bmatrix}`,
    readout: `det = ${result.determinant.toFixed(2)} · tr = ${result.trace.toFixed(2)}${svdStr}`,
    matrixResult: result,
    keyPoints: [],
  };
}

function evaluateVectorObject(
  obj: MathSceneObject,
  params: Record<string, number>,
): EvaluatedSceneObject {
  const origin: [number, number, number] = obj.vectorData?.origin ?? [0, 0, 0];
  const parsedTip = parseTupleExpr(obj.raw, params);
  const tip: [number, number, number] = obj.vectorData?.tip ??
    parsedTip ?? [2, 1.5, 0];
  const dx = tip[0] - origin[0];
  const dy = tip[1] - origin[1];
  const dz = tip[2] - origin[2];
  const mag = Math.hypot(dx, dy, dz);
  const is3d =
    obj.vectorData?.is3d || Math.abs(dz) > 1e-6 || Math.abs(origin[2]) > 1e-6;
  const angDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

  const coordLatex = is3d
    ? `(${fmtNum(tip[0], 2)},\\; ${fmtNum(tip[1], 2)},\\; ${fmtNum(tip[2], 2)})`
    : `(${fmtNum(tip[0], 2)},\\; ${fmtNum(tip[1], 2)})`;

  return {
    object: obj,
    ok: true,
    latex: `\\vec{v} = ${coordLatex}`,
    readout: `|v| = ${mag.toFixed(3)} · θ = ${angDeg.toFixed(1)}°`,
    vectorResolved: { origin, tip, magnitude: mag },
    keyPoints: [],
  };
}

function evaluatePointPlaneObject(obj: MathSceneObject): EvaluatedSceneObject {
  const d = obj.pointPlaneData ?? {
    mode: 'plane',
    coords: [1, 1, 1],
    normal: [1, 1, 1],
    rhs: 1,
  };
  if (d.mode === 'point') {
    const [x, y, z] = d.coords;
    return {
      object: obj,
      ok: true,
      latex: `P = (${fmtNum(x, 2)},\\; ${fmtNum(y, 2)},\\; ${fmtNum(z, 2)})`,
      readout: `空间控制点 · |OP| = ${Math.hypot(x, y, z).toFixed(2)}`,
      pointPlaneResolved: d,
      keyPoints: [],
    };
  }
  const [a, b, c] = d.normal;
  const nLen = Math.hypot(a, b, c);
  const distOrigin = nLen > 1e-6 ? Math.abs(d.rhs) / nLen : 0;
  const fmtSignedTerm = (coeff: number, varName: string, isFirst: boolean) => {
    const absStr = fmtNum(Math.abs(coeff), 2);
    if (isFirst) return `${coeff < 0 ? '-' : ''}${absStr}${varName}`;
    return coeff < 0 ? ` - ${absStr}${varName}` : ` + ${absStr}${varName}`;
  };
  const eqLatex = `${fmtSignedTerm(a, 'x', true)}${fmtSignedTerm(b, 'y', false)}${fmtSignedTerm(c, 'z', false)} = ${fmtNum(d.rhs, 2)}`;
  return {
    object: obj,
    ok: true,
    latex: eqLatex,
    readout: `空间平面 · 法向量 (${fmtNum(a, 2)}, ${fmtNum(b, 2)}, ${fmtNum(c, 2)}) · 距原点 ${fmtNum(distOrigin, 2)}`,
    pointPlaneResolved: { ...d, showNormal: d.showNormal !== false },
    keyPoints: [],
  };
}

function evaluateVectorFieldObject(
  obj: MathSceneObject,
  params: Record<string, number>,
): EvaluatedSceneObject {
  const dsl = normalizeLatexToDsl(obj.raw);
  const parenMatch = dsl.match(/=\s*\(([\s\S]+)\)$/);
  const parts = parenMatch
    ? splitTopLevelCommas(parenMatch[1]!)
    : ['-y', 'x', '0.35 * sin(x) * cos(y) - 0.15 * z'];
  const subParams = (expr: string) => {
    let out = expr;
    for (const [k, v] of Object.entries(params)) {
      out = out.replace(new RegExp(`\\b${k}\\b`, 'g'), `(${v})`);
    }
    return out;
  };
  const uExpr = subParams(parts[0] ?? '-y');
  const vExpr = subParams(parts[1] ?? 'x');
  const wExpr = subParams(parts[2] ?? '0');

  const bound = Math.max(1.2, Math.min(6, Math.abs(obj.domain.max || 2.4)));
  const density = Math.max(3, Math.min(7, Math.round(obj.domain.samples || 5)));
  const vf = solveVectorField3d({
    uExpr,
    vExpr,
    wExpr,
    bound,
    density,
    showStreamlines: true,
  });

  return {
    object: obj,
    ok: vf.ok,
    latex: `\\mathbf{F}(x,y,z) = (${parts.map(exprToLatexSimple).join(',\\; ')})`,
    readout: vf.ok
      ? `${vf.arrows.length} 采样矢量 · max|F|=${vf.maxMagnitude.toFixed(2)}`
      : (vf.error ?? '向量场解析失败'),
    vectorFieldResult: vf,
    error: vf.error,
    keyPoints: [],
  };
}

function evaluateOdeSystem(
  obj: MathSceneObject,
  params: Record<string, number>,
): EvaluatedSceneObject {
  const ode = obj.odeData ?? {
    dxExpr: '10 * (y - x)',
    dyExpr: 'x * (28 - z) - y',
    dzExpr: 'x * y - (8 / 3) * z',
    initial: [0.1, 0, 0] as [number, number, number],
    dt: 0.008,
    steps: 2200,
    trailFraction: 0.72,
    is3d: true,
  };

  // Optional shorthand override: lorenz(sigma, rho, beta)
  let dxExpr = ode.dxExpr;
  let dyExpr = ode.dyExpr;
  let dzExpr = ode.dzExpr;
  const lorMatch = obj.raw.trim().match(/^lorenz\s*\(([^)]+)\)$/i);
  if (lorMatch) {
    const parts = splitTopLevelCommas(lorMatch[1]!);
    if (parts.length === 3) {
      dxExpr = `(${parts[0]}) * (y - x)`;
      dyExpr = `x * ((${parts[1]}) - z) - y`;
      dzExpr = `x * y - (${parts[2]}) * z`;
    }
  }

  const pNames = Object.keys(params);
  const fdx = compileMathExpression(dxExpr, ['x', 'y', 'z', ...pNames]);
  const fdy = compileMathExpression(dyExpr, ['x', 'y', 'z', ...pNames]);
  const fdz = compileMathExpression(dzExpr, ['x', 'y', 'z', ...pNames]);

  const dt = Math.max(0.001, Math.min(0.05, ode.dt || 0.008));
  const steps = Math.max(100, Math.min(5000, Math.round(ode.steps || 2200)));
  const rawPts = new Float32Array((steps + 1) * 3);

  let x = ode.initial[0];
  let y = ode.initial[1];
  let z = ode.initial[2];
  let minX = x;
  let maxX = x;
  let minY = y;
  let maxY = y;
  let minZ = z;
  let maxZ = z;

  const evalDeriv = (
    px: number,
    py: number,
    pz: number,
  ): [number, number, number] => {
    const scope = { ...params, x: px, y: py, z: pz };
    return [fdx(scope), fdy(scope), fdz(scope)];
  };

  rawPts[0] = x;
  rawPts[1] = y;
  rawPts[2] = z;

  let actualSteps = 0;
  for (let i = 1; i <= steps; i += 1) {
    const [k1x, k1y, k1z] = evalDeriv(x, y, z);
    const [k2x, k2y, k2z] = evalDeriv(
      x + 0.5 * dt * k1x,
      y + 0.5 * dt * k1y,
      z + 0.5 * dt * k1z,
    );
    const [k3x, k3y, k3z] = evalDeriv(
      x + 0.5 * dt * k2x,
      y + 0.5 * dt * k2y,
      z + 0.5 * dt * k2z,
    );
    const [k4x, k4y, k4z] = evalDeriv(x + dt * k3x, y + dt * k3y, z + dt * k3z);
    const nx = x + (dt / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
    const ny = y + (dt / 6) * (k1y + 2 * k2y + 2 * k3y + k4y);
    const nz = z + (dt / 6) * (k1z + 2 * k2z + 2 * k3z + k4z);
    if (
      !Number.isFinite(nx) ||
      !Number.isFinite(ny) ||
      !Number.isFinite(nz) ||
      Math.hypot(nx, ny, nz) > 1e5
    ) {
      break;
    }
    x = nx;
    y = ny;
    z = nz;
    actualSteps = i;
    rawPts[i * 3] = x;
    rawPts[i * 3 + 1] = y;
    rawPts[i * 3 + 2] = z;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const cx = 0.5 * (minX + maxX);
  const cy = 0.5 * (minY + maxY);
  const cz = 0.5 * (minZ + maxZ);
  const maxSpan = Math.max(1e-4, maxX - minX, maxY - minY, maxZ - minZ);
  // Fit nicely into [-3.2, 3.2] when attractor coordinates are huge (e.g. Lorenz)
  const scale = maxSpan > 10 ? 5.6 / maxSpan : 1.0;

  const count = actualSteps + 1;
  const pts = new Float32Array(count * 3);
  const alphas = new Float32Array(count);
  const trailFrac = Math.max(0.08, Math.min(1, ode.trailFraction || 0.72));
  const reveal = Math.max(0.02, Math.min(1, obj.revealProgress ?? 1));
  const headIdx = Math.max(1, Math.floor((count - 1) * reveal));
  const tailStart = Math.max(0, Math.floor(headIdx - count * trailFrac));

  for (let i = 0; i < count; i += 1) {
    pts[i * 3] = (rawPts[i * 3]! - (scale < 1 ? cx : 0)) * scale;
    pts[i * 3 + 1] = (rawPts[i * 3 + 1]! - (scale < 1 ? cy : 0)) * scale;
    pts[i * 3 + 2] = (rawPts[i * 3 + 2]! - (scale < 1 ? cz : 0)) * scale;

    if (i > headIdx) {
      alphas[i] = 0;
    } else if (i < tailStart) {
      alphas[i] = 0.08;
    } else {
      const u = (i - tailStart) / Math.max(1, headIdx - tailStart);
      alphas[i] = 0.12 + 0.88 * u * u;
    }
  }

  return {
    object: obj,
    ok: true,
    latex: `\\dot{\\mathbf{r}} = \\left(${exprToLatexSimple(dxExpr)},\\; ${exprToLatexSimple(dyExpr)},\\; ${exprToLatexSimple(dzExpr)}\\right)`,
    readout: `RK4 ${actualSteps} 步 · 初值 (${ode.initial.map((v) => fmtNum(v, 2)).join(', ')})`,
    strips: [
      {
        points: pts.subarray(0, (headIdx + 1) * 3),
        alphas: alphas.subarray(0, headIdx + 1),
      },
    ],
    odeMeta: {
      scale,
      center: [cx, cy, cz],
      endPoint: [
        pts[headIdx * 3]!,
        pts[headIdx * 3 + 1]!,
        pts[headIdx * 3 + 2]!,
      ],
    },
    keyPoints: [],
  };
}

export function evaluateMathScene(
  objects: readonly MathSceneObject[],
  paramsList: readonly FormulaParameterItem[],
  view: MathCoordinateView,
): EvaluatedMathScene {
  const params: Record<string, number> = {};
  for (const free of extractFreeParameters(objects.map((o) => o.raw))) {
    params[free] = 1;
  }
  for (const p of paramsList) {
    if (Number.isFinite(p.value)) params[p.name] = p.value;
  }

  // Pass 1: Collect named matrix definitions (A..H = [[...]]) across all objects
  const definedMatrices: Record<string, NumericMatrix> = {};
  for (const obj of objects) {
    const def = parseNamedMatrixDef(obj.raw);
    if (def) {
      try {
        definedMatrices[def.name] = evaluateMatrixCells(def.cells, params);
      } catch {
        // Defer cell error reporting to per-object evaluation below
      }
    } else if (
      obj.kind === 'matrix-transform' &&
      obj.matrixData &&
      !definedMatrices.A
    ) {
      const dim = obj.matrixData.dimension;
      definedMatrices.A = obj.matrixData.matrix
        .slice(0, dim)
        .map((row) => row.slice(0, dim));
    }
  }

  const items: EvaluatedSceneObject[] = objects.map((obj) => {
    try {
      switch (obj.kind) {
        case 'explicit-2d': {
          const namedMat = evaluateNamedMatrixDefObject(obj, params);
          if (namedMat) return namedMat;
          if (isMatrixAlgebraExpression(obj.raw, definedMatrices)) {
            return evaluateMatrixAlgebraObject(obj, definedMatrices, params);
          }
          return evaluateExplicit2d(obj, params, view);
        }
        case 'implicit-2d':
          return evaluateImplicit2d(obj, params);
        case 'polar-2d':
          return evaluatePolar2d(obj, params, view);
        case 'inequality-2d':
          return evaluateInequality2d(obj, params, view);
        case 'parametric-curve':
          return evaluateParametricCurve(obj, params);
        case 'surface-3d':
          return evaluateSurface3d(obj, params);
        case 'matrix-transform':
          return evaluateMatrixObject(obj, params, definedMatrices);
        case 'vector':
          return evaluateVectorObject(obj, params);
        case 'point-plane':
          return evaluatePointPlaneObject(obj);
        case 'vector-field':
          return evaluateVectorFieldObject(obj, params);
        case 'ode-system':
          return evaluateOdeSystem(obj, params);
      }
    } catch (err) {
      return {
        object: obj,
        ok: false,
        latex: exprToLatexSimple(obj.raw || obj.label),
        readout: '表达式有误',
        error: err instanceof Error ? err.message : '解析失败',
        keyPoints: [],
      };
    }
  });

  // Compute pairwise intersections among visible explicit-2d curves
  const intersections: EvaluatedKeyPoint[] = [];
  const visible2d = items.filter(
    (it) => it.object.visible && it.ok && typeof it.probeFn2d === 'function',
  );
  if (visible2d.length >= 2) {
    const xMin = view.range[0][0];
    const xMax = view.range[0][1];
    const steps = 160;
    for (let a = 0; a < visible2d.length; a += 1) {
      for (let b = a + 1; b < visible2d.length; b += 1) {
        const fa = visible2d[a]!.probeFn2d!;
        const fb = visible2d[b]!.probeFn2d!;
        const diff = (x: number) => fa(x) - fb(x);
        let prevX = xMin;
        let prevD = diff(prevX);
        for (let i = 1; i <= steps; i += 1) {
          const cx = xMin + ((xMax - xMin) * i) / steps;
          const cd = diff(cx);
          if (
            Number.isFinite(prevD) &&
            Number.isFinite(cd) &&
            prevD * cd <= 0 &&
            Math.abs(cd - prevD) < 15
          ) {
            const ix = bisectRoot(diff, prevX, cx);
            if (ix !== null && intersections.length < 16) {
              const iy = fa(ix);
              if (Number.isFinite(iy)) {
                intersections.push({
                  x: ix,
                  y: iy,
                  kind: 'intersection',
                  label: `交点 (${fmtNum(ix, 2)}, ${fmtNum(iy, 2)})`,
                  objectId: visible2d[a]!.object.id,
                  color: '#f59e0b',
                });
              }
            }
          }
          prevX = cx;
          prevD = cd;
        }
      }
    }
  }

  const has3dObj =
    objects.some(
      (o) =>
        o.visible &&
        (o.kind === 'surface-3d' ||
          o.kind === 'vector-field' ||
          o.kind === 'ode-system' ||
          o.kind === 'parametric-curve' ||
          o.kind === 'point-plane' ||
          (o.kind === 'matrix-transform' && o.matrixData?.dimension === 3) ||
          (o.kind === 'vector' && o.vectorData?.is3d)),
    ) ||
    items.some(
      (it) => it.object.visible && it.ok && it.matrixResult?.dimension === 3,
    );
  const is3d =
    view.space === 'cartesian-3d' ||
    view.space === 'spherical' ||
    view.space === 'stereographic' ||
    has3dObj;

  let maxExtent = Math.max(
    4,
    Math.abs(view.range[0][0]),
    Math.abs(view.range[0][1]),
    Math.abs(view.range[1][0]),
    Math.abs(view.range[1][1]),
  );
  for (const it of items) {
    if (!it.object.visible || !it.ok) continue;
    if (it.vectorResolved) {
      const [tx, ty, tz] = it.vectorResolved.tip;
      maxExtent = Math.max(maxExtent, Math.hypot(tx, ty, tz) * 1.35);
    }
    if (it.matrixResult) {
      const m = it.matrixResult.interpolated;
      const c1 = Math.hypot(m[0][0], m[1][0], m[2][0]);
      const c2 = Math.hypot(m[0][1], m[1][1], m[2][1]);
      if (it.matrixResult.dimension === 3) {
        const c3 = Math.hypot(m[0][2], m[1][2], m[2][2]);
        const cSum = Math.hypot(
          m[0][0] + m[0][1] + m[0][2],
          m[1][0] + m[1][1] + m[1][2],
          m[2][0] + m[2][1] + m[2][2],
        );
        maxExtent = Math.max(
          maxExtent,
          c1 * 1.35,
          c2 * 1.35,
          c3 * 1.35,
          cSum * 1.15,
        );
      } else {
        const cSum = Math.hypot(m[0][0] + m[0][1], m[1][0] + m[1][1]);
        maxExtent = Math.max(maxExtent, c1 * 1.3, c2 * 1.3, cSum * 1.25);
      }
    }
  }

  return {
    items,
    intersections,
    is3d,
    recommendedExtent: Math.min(48, Math.max(4, maxExtent)),
  };
}

/**
 * Interactive Math Probe: snaps to nearest root/extrema/intersection or evaluates
 * exact (x, f(x)) + numerical slope f'(x) on the closest 2D curve.
 */
export function evaluateSceneProbe(
  scene: EvaluatedMathScene,
  worldX: number,
  worldY: number,
  snapRadius = 0.28,
): MathProbeHit | null {
  // 1. Check key points & intersections first for magnetic snapping
  const allKeyPoints: EvaluatedKeyPoint[] = [...scene.intersections];
  for (const item of scene.items) {
    if (item.object.visible && item.ok) {
      allKeyPoints.push(...item.keyPoints);
    }
  }
  let bestKp: EvaluatedKeyPoint | null = null;
  let bestKpDist = snapRadius;
  for (const kp of allKeyPoints) {
    const d = Math.hypot(kp.x - worldX, kp.y - worldY);
    if (d < bestKpDist) {
      bestKpDist = d;
      bestKp = kp;
    }
  }
  if (bestKp) {
    return {
      worldX: bestKp.x,
      worldY: bestKp.y,
      label: bestKp.label,
      sublabel:
        bestKp.kind === 'root'
          ? '磁吸零点 f(x) = 0'
          : bestKp.kind === 'extrema'
            ? "磁吸极值点 f'(x) = 0"
            : '磁吸多曲线交点',
      color: bestKp.color,
      snappedKeyPoint: bestKp,
    };
  }

  // 2. Closest explicit 2D curve point + slope f'(x)
  let bestHit: MathProbeHit | null = null;
  let bestDist = snapRadius * 2.2;
  for (const item of scene.items) {
    if (!item.object.visible || !item.ok || !item.probeFn2d) continue;
    const y = item.probeFn2d(worldX);
    if (!Number.isFinite(y)) continue;
    const dist = Math.abs(y - worldY);
    if (dist < bestDist) {
      bestDist = dist;
      const h = 1e-4;
      const slope =
        (item.probeFn2d(worldX + h) - item.probeFn2d(worldX - h)) / (2 * h);
      bestHit = {
        worldX,
        worldY: y,
        slope: Number.isFinite(slope) ? slope : undefined,
        label: `${item.object.label}: (${fmtNum(worldX, 3)}, ${fmtNum(y, 3)})`,
        sublabel: Number.isFinite(slope)
          ? `切线斜率 f'(x) = ${fmtNum(slope, 3)}`
          : undefined,
        color: item.object.color,
      };
    }
  }
  return bestHit;
}
