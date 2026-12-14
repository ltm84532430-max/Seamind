import type {
  MathProcessPhase,
  MathProcessStep,
  MathProcessTrace,
  Matrix3x3,
  SvdProcessConfig,
} from '../math-process-types';
import { multiplyMat3 } from './matrix-multiply-tracer';

const IDENTITY_3X3: Matrix3x3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

function fmt(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

function mat2ToLatex(m: Matrix3x3): string {
  return `\\begin{bmatrix} ${fmt(m[0][0])} & ${fmt(m[0][1])} \\\\ ${fmt(m[1][0])} & ${fmt(m[1][1])} \\end{bmatrix}`;
}

function compute2x2Svd(m: Matrix3x3): {
  U: Matrix3x3;
  Sigma: Matrix3x3;
  Vt: Matrix3x3;
  sigma1: number;
  sigma2: number;
  detA: number;
  conditionNumber: number;
} {
  const a = m[0][0];
  const b = m[0][1];
  const c = m[1][0];
  const d = m[1][1];
  const detA = a * d - b * c;

  // Gram matrix G = A^T A = [[g11, g12], [g12, g22]]
  const g11 = a * a + c * c;
  const g12 = a * b + c * d;
  const g22 = b * b + d * d;
  const trG = g11 + g22;
  const diffG = g11 - g22;
  const rad = Math.hypot(diffG, 2 * g12);
  const l1 = Math.max(0, 0.5 * (trG + rad));
  const l2 = Math.max(0, 0.5 * (trG - rad));
  const sigma1 = Math.sqrt(l1);
  const sigma2 = Math.sqrt(l2);
  const theta = 0.5 * Math.atan2(2 * g12, diffG);

  // V = [[v1x, v2x], [v1y, v2y]] => V^T has rows v1^T, v2^T
  const v1x = Math.cos(theta);
  const v1y = Math.sin(theta);
  const v2x = -Math.sin(theta);
  const v2y = Math.cos(theta);

  const Vt: Matrix3x3 = [
    [v1x, v1y, 0],
    [v2x, v2y, 0],
    [0, 0, 1],
  ];

  const av1x = a * v1x + b * v1y;
  const av1y = c * v1x + d * v1y;
  const u1x = sigma1 > 1e-8 ? av1x / sigma1 : 1;
  const u1y = sigma1 > 1e-8 ? av1y / sigma1 : 0;

  // Preserve orientation if sigma2 == 0 or det < 0
  const av2x = a * v2x + b * v2y;
  const av2y = c * v2x + d * v2y;
  const u2x = sigma2 > 1e-8 ? av2x / sigma2 : -u1y;
  const u2y = sigma2 > 1e-8 ? av2y / sigma2 : u1x;

  const U: Matrix3x3 = [
    [u1x, u2x, 0],
    [u1y, u2y, 0],
    [0, 0, 1],
  ];

  const Sigma: Matrix3x3 = [
    [sigma1, 0, 0],
    [0, sigma2, 0],
    [0, 0, 1],
  ];

  return {
    U,
    Sigma,
    Vt,
    sigma1,
    sigma2,
    detA,
    conditionNumber: sigma2 > 1e-6 ? sigma1 / sigma2 : Infinity,
  };
}

/**
 * Generates the 3Blue1Brown-aligned 4-stage SVD Decomposition trace:
 * Phase 0: Standard unit circle & basis I
 * Phase 1: Orthogonal alignment V^T (I -> V^T)
 * Phase 2: Principal singular scaling Σ (V^T -> Σ V^T, with V^T ghost)
 * Phase 3: Left orthogonal rotation/reflection U (Σ V^T -> U Σ V^T = A)
 */
export function traceSvdDecomposition(
  config: SvdProcessConfig,
): MathProcessTrace {
  const A: Matrix3x3 = [
    [config.matrix[0][0], config.matrix[0][1], 0],
    [config.matrix[1][0], config.matrix[1][1], 0],
    [0, 0, 1],
  ];
  const { U, Sigma, Vt, sigma1, sigma2, detA, conditionNumber } =
    compute2x2Svd(A);
  const sigmaVt = multiplyMat3(Sigma, Vt);
  const reconstructed = multiplyMat3(U, sigmaVt);

  const maxCorner = Math.max(
    3,
    Math.ceil(
      Math.max(
        Math.hypot(A[0][0], A[1][0]),
        Math.hypot(A[0][1], A[1][1]),
        Math.hypot(A[0][0] + A[0][1], A[1][0] + A[1][1]),
        sigma1,
      ) * 1.25,
    ),
  );

  const steps: MathProcessStep[] = [
    {
      index: 0,
      phaseId: 'identity',
      title: '单位圆与标准正交空间 I',
      narration: `任一 2×2 线性变换都可精确拆解为「正交旋转 Vᵀ → 主轴拉伸 Σ → 正交旋转 U」三幕剧：A = U Σ Vᵀ。当前主奇异值为 σ₁=${fmt(sigma1)}, σ₂=${fmt(sigma2)}。`,
      formulaLatex: `A = U\\Sigma V^T = ${mat2ToLatex(A)}`,
      diffBadge: `κ(A) = ${Number.isFinite(conditionNumber) ? fmt(conditionNumber) : '∞'}`,
      supportsMorph: false,
      algebra: {
        kind: 'svd-decompose',
        matrixA: A,
        matrixU: U,
        matrixSigma: Sigma,
        matrixVt: Vt,
        stageMatrix: IDENTITY_3X3,
        sigma1,
        sigma2,
        conditionNumber,
        detA,
        stageTag: 'I',
      },
      geometry: {
        kind: 'matrix-3d',
        dimension: 2,
        fromMatrix: IDENTITY_3X3,
        toMatrix: IDENTITY_3X3,
        autoFitExtent: maxCorner,
        showUnitCircle: true,
        stageLabel: '初始单位圆 I',
      },
    },
    {
      index: 1,
      phaseId: 'vt',
      title: '第一幕：施加右奇异旋转 Vᵀ（刚体对齐主轴）',
      narration: `将单位圆绕原点正交旋转（|det Vᵀ| = 1），把输入空间的主奇异正交基 v₁、v₂ 转到水平与竖直坐标轴上，单位圆形状与面积保持 100% 不变。`,
      formulaLatex: `M_1 = V^T = ${mat2ToLatex(Vt)}`,
      diffBadge: '正交保距旋转 |det|=1',
      supportsMorph: true,
      algebra: {
        kind: 'svd-decompose',
        matrixA: A,
        matrixU: U,
        matrixSigma: Sigma,
        matrixVt: Vt,
        stageMatrix: Vt,
        sigma1,
        sigma2,
        conditionNumber,
        detA,
        stageTag: 'Vt',
      },
      geometry: {
        kind: 'matrix-3d',
        dimension: 2,
        fromMatrix: IDENTITY_3X3,
        toMatrix: Vt,
        ghostMatrix: IDENTITY_3X3,
        ghostLabel: 'I',
        autoFitExtent: maxCorner,
        showUnitCircle: true,
        stageLabel: '第 1 步 · Vᵀ 对齐',
      },
    },
    {
      index: 2,
      phaseId: 'sigma',
      title: '第二幕：沿主轴奇异拉伸 Σ = diag(σ₁, σ₂)',
      narration: `保留青色虚线 Vᵀ 残影，沿 X 轴缩放 σ₁=${fmt(sigma1)} 倍、沿 Y 轴缩放 σ₂=${fmt(sigma2)} 倍，单位圆拉成半轴为 σ₁、σ₂ 的标准椭圆！奇异值之比 κ = σ₁/σ₂ 度量空间的偏心畸变程度。`,
      formulaLatex: `M_2 = \\Sigma V^T = ${mat2ToLatex(Sigma)}${mat2ToLatex(Vt)} = ${mat2ToLatex(sigmaVt)}`,
      diffBadge: `面积倍率 σ₁σ₂ = ${fmt(sigma1 * sigma2)}`,
      supportsMorph: true,
      algebra: {
        kind: 'svd-decompose',
        matrixA: A,
        matrixU: U,
        matrixSigma: Sigma,
        matrixVt: Vt,
        stageMatrix: sigmaVt,
        sigma1,
        sigma2,
        conditionNumber,
        detA,
        stageTag: 'SigmaVt',
      },
      geometry: {
        kind: 'matrix-3d',
        dimension: 2,
        fromMatrix: Vt,
        toMatrix: sigmaVt,
        ghostMatrix: Vt,
        ghostLabel: 'Vᵀ',
        autoFitExtent: maxCorner,
        showUnitCircle: true,
        stageLabel: '第 2 步 · Σ 拉伸成椭圆',
      },
      guess: {
        id: 'svd-area',
        prompt: `经过奇异拉伸 Σ = diag(${fmt(sigma1)}, ${fmt(sigma2)}) 后，椭圆面积相对单位圆放大为原来的多少倍（|det A| = σ₁ · σ₂）？`,
        hint: `正交矩阵不改变面积（|det U|=|det Vᵀ|=1），全部面积缩放均来自对角矩阵 Σ 的对角乘积 σ₁ × σ₂。`,
        expectedNumber: Number((sigma1 * sigma2).toFixed(2)),
        tolerance: 0.15,
        answerDisplay: fmt(sigma1 * sigma2),
      },
    },
    {
      index: 3,
      phaseId: 'u',
      title: '第三幕：左乘正交矩阵 U 完成重构 A = U Σ Vᵀ',
      narration: `在保留 ΣVᵀ 残影的基础上，再施加左正交矩阵 U 将椭圆主轴旋转/反射到最终方向 u₁、u₂，与原矩阵 A 完全重合！`,
      formulaLatex: `U\\Sigma V^T = ${mat2ToLatex(U)}${mat2ToLatex(sigmaVt)} = ${mat2ToLatex(reconstructed)} = A`,
      diffBadge: `det(A) = ${fmt(detA)}`,
      supportsMorph: true,
      algebra: {
        kind: 'svd-decompose',
        matrixA: A,
        matrixU: U,
        matrixSigma: Sigma,
        matrixVt: Vt,
        stageMatrix: reconstructed,
        sigma1,
        sigma2,
        conditionNumber,
        detA,
        stageTag: 'USigmaVt',
      },
      geometry: {
        kind: 'matrix-3d',
        dimension: 2,
        fromMatrix: sigmaVt,
        toMatrix: reconstructed,
        ghostMatrix: sigmaVt,
        ghostLabel: 'ΣVᵀ',
        autoFitExtent: maxCorner,
        showUnitCircle: true,
        stageLabel: '第 3 步 · U Σ Vᵀ = A',
      },
    },
  ];

  const phases: MathProcessPhase[] = [
    {
      id: 'identity',
      label: '0. 单位圆 I',
      startStep: 0,
      endStep: 0,
      accent: '#64748b',
    },
    {
      id: 'vt',
      label: '1. 对齐 Vᵀ',
      startStep: 1,
      endStep: 1,
      accent: '#0ea5e9',
    },
    {
      id: 'sigma',
      label: '2. 拉伸 Σ',
      startStep: 2,
      endStep: 2,
      accent: '#f59e0b',
    },
    {
      id: 'u',
      label: '3. 终态 UΣVᵀ',
      startStep: 3,
      endStep: 3,
      accent: '#10b981',
    },
  ];

  return {
    kind: 'svd-decompose',
    title: 'SVD 奇异值分解 UΣVᵀ 三阶段推演',
    phases,
    steps,
  };
}
