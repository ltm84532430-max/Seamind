import { compileMathExpression } from '../../solvers/math-solvers';
import { symbolicDifferentiateNth } from '../../solvers/symbolic-math';
import type {
  GaussEliminationConfig,
  MathProcessPhase,
  MathProcessStep,
  MathProcessTrace,
  TaylorProcessConfig,
} from '../math-process-types';

/* ============================================================================
 * 1. Taylor Series Step-by-Step Approximation Tracer
 * ============================================================================ */

function factorial(k: number): number {
  let r = 1;
  for (let i = 2; i <= k; i += 1) r *= i;
  return r;
}

/**
 * Computes k-th derivative at x0 using stable central finite differences
 * with adaptive step size (accurate up to order 7 for smooth analytic functions).
 */
function nthDerivativeAt(
  fn: (vars: Record<string, number>) => number,
  x0: number,
  order: number,
): number {
  if (order === 0) return fn({ x: x0 });
  const h = order <= 2 ? 1e-3 : order <= 4 ? 1.5e-2 : 6e-2;
  // Binomial central difference: sum_{j=0}^k (-1)^j C(k,j) f(x0 + (k/2 - j)h) / h^k
  let sum = 0;
  let binom = 1;
  for (let j = 0; j <= order; j += 1) {
    if (j > 0) binom = (binom * (order - j + 1)) / j;
    const sign = j % 2 === 0 ? 1 : -1;
    const x = x0 + (order / 2 - j) * h;
    const y = fn({ x });
    if (!Number.isFinite(y)) return 0;
    sum += sign * binom * y;
  }
  const res = sum / Math.pow(h, order);
  return Math.abs(res) < 1e-5 ? 0 : res;
}

function fmtNum(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return Number.isInteger(r) ? String(r) : r.toFixed(3);
}

export function traceTaylorExpansion(
  config: TaylorProcessConfig,
): MathProcessTrace {
  let fn: (vars: Record<string, number>) => number;
  try {
    fn = compileMathExpression(config.expression, ['x']);
  } catch {
    fn = ({ x }) => Math.sin(x);
  }

  const x0 = config.center;
  const maxOrder = Math.max(1, Math.min(7, Math.round(config.maxOrder)));
  const xMin = Math.min(config.xMin, config.xMax - 1);
  const xMax = Math.max(config.xMax, xMin + 1);

  const xs: number[] = [];
  const targetPoints: Array<[number, number | null]> = [];
  const samples = 180;
  for (let i = 0; i <= samples; i += 1) {
    const x = xMin + ((xMax - xMin) * i) / samples;
    xs.push(x);
    const y = fn({ x });
    targetPoints.push([x, Number.isFinite(y) && Math.abs(y) < 1e3 ? y : null]);
  }

  const centerY = fn({ x: x0 });
  const centerPoint = Number.isFinite(centerY) ? { x: x0, y: centerY } : null;

  const symChain = symbolicDifferentiateNth(config.expression, 'x', maxOrder);

  const coeffs: Array<{
    k: number;
    deriv: number;
    derivLatex: string | null;
    coeff: number;
    termLatex: string;
  }> = [];

  for (let k = 0; k <= maxOrder; k += 1) {
    const symEntry = symChain.ok ? symChain.chain[k] : undefined;
    const symVal = symEntry ? symEntry.evaluate({ x: x0 }) : NaN;
    const d = Number.isFinite(symVal)
      ? Math.abs(symVal) < 1e-10
        ? 0
        : symVal
      : nthDerivativeAt(fn, x0, k);
    const coeff = d / factorial(k);
    const dxLatex =
      Math.abs(x0) < 1e-6
        ? 'x'
        : x0 > 0
          ? `(x - ${x0.toFixed(1)})`
          : `(x + ${Math.abs(x0).toFixed(1)})`;
    const termLatex =
      Math.abs(coeff) < 1e-5
        ? '0'
        : k === 0
          ? fmtNum(coeff)
          : k === 1
            ? `${fmtNum(coeff)}${dxLatex}`
            : `${fmtNum(coeff)}${dxLatex}^{${k}}`;
    coeffs.push({
      k,
      deriv: d,
      derivLatex: symEntry ? symEntry.latex : null,
      coeff,
      termLatex,
    });
  }

  const evalPoly = (order: number, x: number) => {
    let acc = 0;
    const dx = x - x0;
    let pow = 1;
    for (let k = 0; k <= order; k += 1) {
      acc += coeffs[k]!.coeff * pow;
      pow *= dx;
    }
    return acc;
  };

  const steps: MathProcessStep[] = [];
  let prevPts: Array<[number, number | null]> | undefined;
  let prevErr: number | null = null;

  for (let order = 0; order <= maxOrder; order += 1) {
    const currPts: Array<[number, number | null]> = [];
    let localMaxErr = 0;
    for (let i = 0; i < xs.length; i += 1) {
      const x = xs[i]!;
      const y = evalPoly(order, x);
      currPts.push([x, Number.isFinite(y) && Math.abs(y) < 50 ? y : null]);
      if (Math.abs(x - x0) <= 1.8 && targetPoints[i]?.[1] != null) {
        localMaxErr = Math.max(localMaxErr, Math.abs(y - targetPoints[i]![1]!));
      }
    }

    const activeTerms = coeffs.slice(0, order + 1).map((c) => ({
      k: c.k,
      coeff: c.coeff,
      derivAtCenter: c.deriv,
      termLatex: c.termLatex,
      isNew: c.k === order,
    }));
    const nonZeroLatex = activeTerms
      .filter((t) => Math.abs(t.coeff) >= 1e-5)
      .map((t) => (t.isNew ? `\\color{#f59e0b}{${t.termLatex}}` : t.termLatex))
      .join(' + ')
      .replace(/\+ -/g, '- ');

    const stageDesc =
      order === 0
        ? `0 阶仅对齐展开点 x₀=${x0.toFixed(1)} 处的函数高度 f(x₀) = ${fmtNum(coeffs[0]!.deriv)}。`
        : order === 1
          ? `1 阶加入一次项，匹配一阶导数斜率 f'(x₀) = ${fmtNum(coeffs[1]!.deriv)}，形成切线逼近。`
          : order === 2
            ? `2 阶加入二次曲率项，匹配二阶导数弯曲度 f''(x₀) = ${fmtNum(coeffs[2]!.deriv)}，形成抛物线贴合。`
            : `第 ${order} 阶引入高阶项 ${coeffs[order]!.termLatex}（保留灰色虚线 T_${order - 1}(x) 虚影），邻域 [x₀±1.8] 最大误差由 ${prevErr?.toFixed(4) ?? '—'} 降至 ${localMaxErr.toFixed(4)}。`;

    steps.push({
      index: order,
      phaseId: order <= 1 ? 'linear' : order === 2 ? 'quadratic' : 'higher',
      title: `T_${order}(x) · ${order} 阶泰勒多项式`,
      narration: stageDesc,
      formulaLatex: `T_{${order}}(x) = ${nonZeroLatex || '0'}`,
      diffBadge: `邻域误差 ${localMaxErr.toFixed(4)}`,
      supportsMorph: false,
      algebra: {
        kind: 'taylor-expansion',
        center: x0,
        order,
        terms: activeTerms,
        maxError: localMaxErr,
        prevMaxError: prevErr,
      },
      geometry: {
        kind: 'taylor-2d',
        xMin,
        xMax,
        targetPoints,
        prevApproxPoints: prevPts,
        currApproxPoints: currPts,
        centerPoint,
        order,
      },
    });

    prevPts = currPts;
    prevErr = localMaxErr;
  }

  const phases: MathProcessPhase[] = [
    {
      id: 'linear',
      label: '0-1 阶 · 值与切线',
      startStep: 0,
      endStep: Math.min(1, maxOrder),
      accent: '#3b82f6',
    },
    ...(maxOrder >= 2
      ? [
          {
            id: 'quadratic',
            label: '2 阶 · 曲率贴合',
            startStep: 2,
            endStep: 2,
            accent: '#f59e0b',
          },
        ]
      : []),
    ...(maxOrder >= 3
      ? [
          {
            id: 'higher',
            label: `3-${maxOrder} 阶 · 高阶收敛`,
            startStep: 3,
            endStep: maxOrder,
            accent: '#10b981',
          },
        ]
      : []),
  ];

  return {
    kind: 'taylor-expansion',
    title: '泰勒级数逐阶逼近推演',
    phases,
    steps,
  };
}

/* ============================================================================
 * 2. Gaussian Elimination Step-by-Step Row Operations Tracer
 * ============================================================================ */

const ROW_COLORS = ['#0ea5e9', '#f59e0b', '#10b981'] as const;

function cloneAug(mat: number[][]): number[][] {
  return mat.map((r) => [...r]);
}

function augToLatex(mat: number[][], dim: 2 | 3): string {
  const rows = mat.slice(0, dim).map((r) => {
    const left = r
      .slice(0, dim)
      .map((v) => fmtNum(v))
      .join(' & ');
    return `${left} & ${fmtNum(r[dim]!)}`;
  });
  const colsSpec = `${'c'.repeat(dim)}|c`;
  return `\\left[\\begin{array}{${colsSpec}} ${rows.join(' \\\\ ')} \\end{array}\\right]`;
}

function buildGaussGeometry(
  mat: number[][],
  dim: 2 | 3,
  activeRow: number | undefined,
  solution: number[] | null,
): MathProcessStep['geometry'] {
  if (dim === 3) {
    const planeHex = [0x0ea5e9, 0xf59e0b, 0x10b981] as const;
    const solVec: [number, number, number] | null =
      solution && solution.length >= 3
        ? [solution[0]!, solution[1]!, solution[2]!]
        : null;
    const maxCoord = solVec
      ? Math.max(Math.abs(solVec[0]), Math.abs(solVec[1]), Math.abs(solVec[2]))
      : 3;
    const autoFitExtent = Math.max(4, Math.ceil(maxCoord * 1.65));
    const planes = [0, 1, 2].map((i) => {
      const a = mat[i]![0]!;
      const b = mat[i]![1]!;
      const c = mat[i]![2]!;
      const rhs = mat[i]![3]!;
      return {
        rowIndex: i,
        label: `R${i + 1}: ${fmtNum(a)}x + ${fmtNum(b)}y + ${fmtNum(c)}z = ${fmtNum(rhs)}`,
        normal: [a, b, c] as [number, number, number],
        rhs,
        isActive: activeRow === i,
        colorHex: planeHex[i]!,
      };
    });
    return {
      kind: 'gauss-3d',
      planes,
      intersection: solVec,
      autoFitExtent,
    };
  }

  const xMin = solution ? Math.min(-4, solution[0]! - 4) : -5;
  const xMax = solution ? Math.max(4, solution[0]! + 4) : 5;
  const lines: Array<{
    rowIndex: number;
    label: string;
    points: Array<[number, number]>;
    isActive: boolean;
    color: string;
  }> = [];

  for (let i = 0; i < 2; i += 1) {
    const a = mat[i]![0]!;
    const b = mat[i]![1]!;
    const rhs = mat[i]![2]!;
    const pts: Array<[number, number]> = [];
    if (Math.abs(b) > 1e-6) {
      pts.push([xMin, (rhs - a * xMin) / b], [xMax, (rhs - a * xMax) / b]);
    } else if (Math.abs(a) > 1e-6) {
      const xv = rhs / a;
      pts.push([xv, xMin], [xv, xMax]);
    }
    lines.push({
      rowIndex: i,
      label: `R${i + 1}: ${fmtNum(a)}x + ${fmtNum(b)}y = ${fmtNum(rhs)}`,
      points: pts,
      isActive: activeRow === i,
      color: ROW_COLORS[i]!,
    });
  }

  return {
    kind: 'gauss-2d',
    xMin,
    xMax,
    lines,
    intersection:
      solution && solution.length >= 2
        ? { x: solution[0]!, y: solution[1]! }
        : null,
  };
}

export function traceGaussianElimination(
  config: GaussEliminationConfig,
): MathProcessTrace {
  const dim = config.dimension;
  const M: number[][] = [];
  for (let i = 0; i < dim; i += 1) {
    const src = config.augmented[i]!;
    M.push(
      dim === 2 ? [src[0], src[1], src[3]] : [src[0], src[1], src[2], src[3]],
    );
  }

  // Pre-compute exact solution for invariant intersection display
  const copyForSolve = cloneAug(M);
  let solvedVec: number[] | null = null;
  try {
    for (let col = 0; col < dim; col += 1) {
      let piv = col;
      for (let r = col + 1; r < dim; r += 1) {
        if (
          Math.abs(copyForSolve[r]![col]!) > Math.abs(copyForSolve[piv]![col]!)
        ) {
          piv = r;
        }
      }
      if (Math.abs(copyForSolve[piv]![col]!) < 1e-9)
        throw new Error('singular');
      if (piv !== col) {
        const tmp = copyForSolve[col]!;
        copyForSolve[col] = copyForSolve[piv]!;
        copyForSolve[piv] = tmp;
      }
      const pVal = copyForSolve[col]![col]!;
      for (let j = col; j <= dim; j += 1) copyForSolve[col]![j] /= pVal;
      for (let r = 0; r < dim; r += 1) {
        if (r === col) continue;
        const f = copyForSolve[r]![col]!;
        for (let j = col; j <= dim; j += 1) {
          copyForSolve[r]![j] -= f * copyForSolve[col]![j]!;
        }
      }
    }
    solvedVec = copyForSolve.map((r) => Number(r[dim]!.toFixed(5)));
  } catch {
    solvedVec = null;
  }

  const steps: MathProcessStep[] = [];
  const pushStep = (opts: {
    phaseId: string;
    title: string;
    narration: string;
    opLabel: string;
    diffBadge?: string;
    pivotRow?: number;
    pivotCol?: number;
    changedRow?: number;
    showSol?: boolean;
  }) => {
    const snap = cloneAug(M);
    steps.push({
      index: steps.length,
      phaseId: opts.phaseId,
      title: opts.title,
      narration: opts.narration,
      formulaLatex: augToLatex(snap, dim),
      diffBadge: opts.diffBadge ?? opts.opLabel,
      supportsMorph: false,
      algebra: {
        kind: 'gaussian-elimination',
        dimension: dim,
        augmented: snap,
        pivotRow: opts.pivotRow,
        pivotCol: opts.pivotCol,
        changedRow: opts.changedRow,
        opLabel: opts.opLabel,
        solution: opts.showSol ? solvedVec : null,
      },
      geometry: buildGaussGeometry(snap, dim, opts.changedRow, solvedVec),
    });
  };

  pushStep({
    phaseId: 'init',
    title: '初始增广矩阵 [A | b]',
    narration:
      '每一行代表一个线性方程（在二维平面中是一条直线）。初等行变换会把方程逐步化简为坐标轴平行线 x = x*、y = y*，但交点解始终保持不变！',
    opLabel: '初始状态',
  });

  const forwardStart = steps.length;
  for (let col = 0; col < dim; col += 1) {
    let piv = col;
    for (let r = col + 1; r < dim; r += 1) {
      if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    }
    if (Math.abs(M[piv]![col]!) < 1e-9) continue;

    if (piv !== col) {
      const tmp = M[col]!;
      M[col] = M[piv]!;
      M[piv] = tmp;
      pushStep({
        phaseId: 'forward',
        title: `选主元交换 R${col + 1} ↔ R${piv + 1}`,
        narration: `将第 ${col + 1} 列绝对值最大的行换到主元位置，提高数值稳定性。`,
        opLabel: `R${col + 1} ↔ R${piv + 1}`,
        pivotRow: col,
        pivotCol: col,
        changedRow: col,
      });
    }

    const pVal = M[col]![col]!;
    if (Math.abs(pVal - 1) > 1e-6) {
      for (let j = col; j <= dim; j += 1) M[col]![j] /= pVal;
      pushStep({
        phaseId: 'forward',
        title: `主元归一化 R${col + 1} ← R${col + 1} / ${fmtNum(pVal)}`,
        narration: `将第 ${col + 1} 行同除以主元 ${fmtNum(pVal)}，使主对角线位置化为 1（同一条直线，方程等价）。`,
        opLabel: `R${col + 1} ÷ ${fmtNum(pVal)}`,
        pivotRow: col,
        pivotCol: col,
        changedRow: col,
      });
    }

    for (let r = col + 1; r < dim; r += 1) {
      const factor = M[r]![col]!;
      if (Math.abs(factor) < 1e-6) continue;
      for (let j = col; j <= dim; j += 1) {
        M[r]![j] -= factor * M[col]![j]!;
      }
      pushStep({
        phaseId: 'forward',
        title: `向下消元 R${r + 1} ← R${r + 1} − (${fmtNum(factor)})·R${col + 1}`,
        narration: `用主元行消去第 ${r + 1} 行的第 ${col + 1} 列系数，观察右侧对应直线发生旋转，但仍严格穿过同一个交点解！`,
        opLabel: `R${r + 1} -= ${fmtNum(factor)}·R${col + 1}`,
        pivotRow: col,
        pivotCol: col,
        changedRow: r,
      });
    }
  }
  const forwardEnd = Math.max(forwardStart, steps.length - 1);

  const backStart = steps.length;
  for (let col = dim - 1; col >= 1; col -= 1) {
    if (Math.abs(M[col]![col]!) < 1e-9) continue;
    for (let r = col - 1; r >= 0; r -= 1) {
      const factor = M[r]![col]!;
      if (Math.abs(factor) < 1e-6) continue;
      for (let j = col; j <= dim; j += 1) {
        M[r]![j] -= factor * M[col]![j]!;
      }
      pushStep({
        phaseId: 'backsub',
        title: `回代消元 R${r + 1} ← R${r + 1} − (${fmtNum(factor)})·R${col + 1}`,
        narration: `向上清零主元上方元素，将增广矩阵化为简化行阶梯形 [I | x*]，方程直线旋转为垂直/水平坐标线，直接读出唯一解！`,
        opLabel: `R${r + 1} -= ${fmtNum(factor)}·R${col + 1}`,
        pivotRow: col,
        pivotCol: col,
        changedRow: r,
        showSol: r === 0 && col === 1,
      });
    }
  }

  // Ensure final step shows the solution cleanly
  const lastStepAlgebra = steps[steps.length - 1]!.algebra;
  if (
    lastStepAlgebra.kind === 'gaussian-elimination' &&
    !lastStepAlgebra.solution
  ) {
    pushStep({
      phaseId: 'backsub',
      title: '完成化简 · 读出解向量',
      narration: solvedVec
        ? `增广矩阵已化为最简形式，直接读出精确解 (${solvedVec.map((v) => fmtNum(v)).join(', ')})。`
        : '系数矩阵奇异（行列式为 0），方程组无唯一解。',
      opLabel: solvedVec
        ? `解 = (${solvedVec.map((v) => fmtNum(v)).join(', ')})`
        : '奇异矩阵',
      showSol: true,
    });
  }
  const backEnd = steps.length - 1;

  const phases: MathProcessPhase[] = [
    {
      id: 'init',
      label: '0. 增广矩阵',
      startStep: 0,
      endStep: 0,
      accent: '#64748b',
    },
    {
      id: 'forward',
      label: '1. 前向消元',
      startStep: Math.min(forwardStart, steps.length - 1),
      endStep: Math.min(forwardEnd, steps.length - 1),
      accent: '#f59e0b',
    },
    {
      id: 'backsub',
      label: '2. 回代求解',
      startStep: Math.min(backStart, steps.length - 1),
      endStep: backEnd,
      accent: '#10b981',
    },
  ];

  return {
    kind: 'gaussian-elimination',
    title: '高斯消元初等行变换推演',
    phases,
    steps,
  };
}
