import type {
  MathProcessPhase,
  MathProcessStep,
  MathProcessTrace,
  Matrix3x3,
} from '../math-process-types';
import type { MatrixChainProcessConfig } from '../story-deck-types';

const IDENTITY_3X3: Matrix3x3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

function matMul(a: Matrix3x3, b: Matrix3x3, dim: 2 | 3): Matrix3x3 {
  const out: Matrix3x3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, dim === 2 ? 1 : 0],
  ];
  for (let r = 0; r < dim; r += 1) {
    for (let c = 0; c < dim; c += 1) {
      let sum = 0;
      for (let k = 0; k < dim; k += 1) sum += a[r]![k]! * b[k]![c]!;
      out[r]![c] = sum;
    }
  }
  return out;
}

function matDet(m: Matrix3x3, dim: 2 | 3): number {
  if (dim === 2) return m[0][0] * m[1][1] - m[0][1] * m[1][0];
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

function fmt(v: number): string {
  const r = Math.round(v * 100) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

function toLatexMat(m: Matrix3x3, dim: 2 | 3): string {
  const rows = m
    .slice(0, dim)
    .map((r) => r.slice(0, dim).map(fmt).join(' & '))
    .join(' \\\\ ');
  return `\\begin{bmatrix} ${rows} \\end{bmatrix}`;
}

function computeAutoFitExtent(matrices: Matrix3x3[], dim: 2 | 3): number {
  let maxVal = 3.2;
  const corners: Array<[number, number, number]> =
    dim === 2
      ? [
          [1, 0, 0],
          [0, 1, 0],
          [1, 1, 0],
        ]
      : [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
          [1, 1, 1],
        ];
  for (const m of matrices) {
    for (const [x, y, z] of corners) {
      const vx = m[0][0] * x + m[0][1] * y + m[0][2] * z;
      const vy = m[1][0] * x + m[1][1] * y + m[1][2] * z;
      const vz = m[2][0] * x + m[2][1] * y + m[2][2] * z;
      maxVal = Math.max(maxVal, Math.abs(vx), Math.abs(vy), Math.abs(vz));
    }
  }
  return Math.min(48, Math.max(3.6, maxVal * 1.28));
}

export function createDefaultMatrixChainConfig(): MatrixChainProcessConfig {
  return {
    dimension: 2,
    showReverseCompare: true,
    factors: [
      {
        id: 'mc-1',
        label: 'M₁ (旋转)',
        color: '#10b981',
        matrix: [
          [0.71, -0.71, 0],
          [0.71, 0.71, 0],
          [0, 0, 1],
        ],
      },
      {
        id: 'mc-2',
        label: 'M₂ (拉伸)',
        color: '#0ea5e9',
        matrix: [
          [2.0, 0, 0],
          [0, 0.8, 0],
          [0, 0, 1],
        ],
      },
      {
        id: 'mc-3',
        label: 'M₃ (剪切)',
        color: '#f59e0b',
        matrix: [
          [1, 0.8, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
      },
    ],
  };
}

/**
 * Arbitrary K-factor Matrix Chain Step-Through Tracer:
 * Computes P_0 = I -> P_1 = M_1 -> P_2 = M_2 M_1 -> ... -> P_K = M_K ... M_1
 * with stage-by-stage ghost comparison, determinant product check, and reverse-order check.
 */
export function traceMatrixChain(
  config: MatrixChainProcessConfig,
): MathProcessTrace {
  const dim = config.dimension;
  const factors =
    config.factors.length > 0
      ? config.factors
      : createDefaultMatrixChainConfig().factors;

  // Build cumulative right-to-left products: P_0 = I, P_k = M_k * P_{k-1}
  const cumulatives: Matrix3x3[] = [IDENTITY_3X3];
  for (const f of factors) {
    cumulatives.push(
      matMul(f.matrix, cumulatives[cumulatives.length - 1]!, dim),
    );
  }

  // Reverse order product for commutativity comparison
  let revProduct: Matrix3x3 = IDENTITY_3X3;
  for (let i = factors.length - 1; i >= 0; i -= 1) {
    revProduct = matMul(factors[i]!.matrix, revProduct, dim);
  }

  const autoFitExtent = computeAutoFitExtent([...cumulatives, revProduct], dim);
  const steps: MathProcessStep[] = [];
  const phases: MathProcessPhase[] = [];

  const chainNames = [...factors]
    .reverse()
    .map((f) => f.label.split(' ')[0]!)
    .join(' \\cdot ');

  // Step 0: Standard Basis I
  phases.push({
    id: 'chain-0',
    label: '初始单位空间 I',
    startStep: 0,
    endStep: 0,
    accent: '#94a3b8',
  });
  steps.push({
    index: 0,
    phaseId: 'chain-0',
    title: 'Step 0 · 单位基准空间 I',
    narration: `准备执行 ${factors.length} 步矩阵复合变换 ${chainNames}：按矩阵右乘向量的法则，最右侧因子先作用在空间基向量上。`,
    formulaLatex: `P_0 = I = ${toLatexMat(IDENTITY_3X3, dim)},\\quad \\det(I) = 1`,
    diffBadge: `${factors.length} 个矩阵因子`,
    supportsMorph: false,
    algebra: {
      kind: 'matrix-multiply',
      dimension: dim,
      matrixA: factors[factors.length - 1]!.matrix,
      matrixB: factors[0]!.matrix,
      matrixC: Array.from({ length: dim }, () =>
        Array.from({ length: dim }, () => null),
      ),
      detA: matDet(factors[factors.length - 1]!.matrix, dim),
      detB: matDet(factors[0]!.matrix, dim),
      detAB: matDet(cumulatives[cumulatives.length - 1]!, dim),
    },
    geometry: {
      kind: 'matrix-3d',
      dimension: dim,
      fromMatrix: IDENTITY_3X3,
      toMatrix: IDENTITY_3X3,
      autoFitExtent,
      showUnitCircle: dim === 2,
      stageLabel: 'I (基准)',
    },
  });

  // Steps 1..K: Progressive application of each factor M_1, M_2, ..., M_K
  for (let k = 1; k <= factors.length; k += 1) {
    const f = factors[k - 1]!;
    const prevMat = cumulatives[k - 1]!;
    const currMat = cumulatives[k]!;
    const detF = matDet(f.matrix, dim);
    const detPrev = matDet(prevMat, dim);
    const detCurr = matDet(currMat, dim);

    const appliedExpr = factors
      .slice(0, k)
      .reverse()
      .map((item) => item.label.split(' ')[0]!)
      .join(' \\cdot ');

    const phaseId = `chain-${k}`;
    phases.push({
      id: phaseId,
      label: `× ${f.label}`,
      startStep: steps.length,
      endStep: steps.length,
      accent: f.color,
    });

    steps.push({
      index: steps.length,
      phaseId,
      title: `Step ${k} · 左乘施加「${f.label}」`,
      narration: `在上一步空间状态（虚线残影）的基础上施加 ${f.label}（det = ${fmt(detF)}），当前累计面积/体积缩放因子变为 det = ${fmt(detPrev)} × ${fmt(detF)} = ${fmt(detCurr)}。`,
      formulaLatex: `P_${k} = ${appliedExpr} = ${toLatexMat(currMat, dim)}`,
      diffBadge: `det × ${fmt(detF)} → ${fmt(detCurr)}`,
      supportsMorph: true,
      algebra: {
        kind: 'matrix-multiply',
        dimension: dim,
        matrixA: f.matrix,
        matrixB: prevMat,
        matrixC: currMat.slice(0, dim).map((r) => r.slice(0, dim)),
        detA: detF,
        detB: detPrev,
        detAB: detCurr,
      },
      geometry: {
        kind: 'matrix-3d',
        dimension: dim,
        fromMatrix: prevMat,
        toMatrix: currMat,
        ghostMatrix: k > 1 ? prevMat : undefined,
        ghostLabel: k > 1 ? `P_${k - 1}` : undefined,
        autoFitExtent,
        showUnitCircle: dim === 2,
        stageLabel: `${f.label}`,
      },
      guess:
        k === factors.length
          ? {
              id: `mc-guess-det-${k}`,
              prompt: `经过全部 ${factors.length} 步复合变换后，最终行列式 det(P_${k}) 等于多少？`,
              hint: `行列式满足乘法公式 det(M_${k}⋯M_1) = ∏ det(M_i)。`,
              expectedNumber: Number(detCurr.toFixed(2)),
              tolerance: 0.15,
              answerDisplay: fmt(detCurr),
            }
          : undefined,
    });
  }

  // Optional final commutativity check
  if (config.showReverseCompare && factors.length >= 2) {
    const finalMat = cumulatives[cumulatives.length - 1]!;
    let diffNorm = 0;
    for (let r = 0; r < dim; r += 1) {
      for (let c = 0; c < dim; c += 1) {
        diffNorm += Math.abs(finalMat[r]![c]! - revProduct[r]![c]!);
      }
    }
    const revNames = factors
      .map((f) => f.label.split(' ')[0]!)
      .join(' \\cdot ');
    const phaseId = 'chain-comm';
    phases.push({
      id: phaseId,
      label: '逆序交换对比',
      startStep: steps.length,
      endStep: steps.length,
      accent: '#a855f7',
    });
    steps.push({
      index: steps.length,
      phaseId,
      title: `Step ${steps.length} · 交换顺序对比 (${revNames})`,
      narration:
        diffNorm < 1e-3
          ? '本组矩阵连乘与逆序乘积几乎完全重合——它们恰好构成可交换变换族！'
          : '紫色虚影展示了反序连乘的结果：与原复合空间明显错开，直观揭示高维线性变换对作用顺序的敏感性。',
      formulaLatex: `${chainNames} ${diffNorm < 1e-3 ? '=' : '\\neq'} ${revNames}`,
      diffBadge: diffNorm < 1e-3 ? '恰好可交换' : '不可交换',
      supportsMorph: false,
      algebra: {
        kind: 'matrix-multiply',
        dimension: dim,
        matrixA: factors[factors.length - 1]!.matrix,
        matrixB: cumulatives[cumulatives.length - 2]!,
        matrixC: finalMat.slice(0, dim).map((r) => r.slice(0, dim)),
        detA: matDet(factors[factors.length - 1]!.matrix, dim),
        detB: matDet(cumulatives[cumulatives.length - 2]!, dim),
        detAB: matDet(finalMat, dim),
        compareBA: revProduct,
      },
      geometry: {
        kind: 'matrix-3d',
        dimension: dim,
        fromMatrix: finalMat,
        toMatrix: finalMat,
        compareMatrix: revProduct,
        compareLabel: '逆序乘积',
        autoFitExtent,
        showUnitCircle: dim === 2,
        stageLabel: '交换律检验',
      },
    });
  }

  return {
    kind: 'matrix-chain',
    title: `${dim}×${dim} 矩阵连乘链（${factors.length} 因子）`,
    phases,
    steps,
  };
}
