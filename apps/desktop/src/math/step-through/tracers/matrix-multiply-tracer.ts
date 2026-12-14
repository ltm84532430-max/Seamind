import type {
  MathProcessPhase,
  MathProcessStep,
  MathProcessTrace,
  Matrix3x3,
  MatrixMultiplyProcessConfig,
} from '../math-process-types';

const IDENTITY_3X3: Matrix3x3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

function padMatrix(m: Matrix3x3, dim: 2 | 3): Matrix3x3 {
  if (dim === 3) {
    return [
      [m[0][0], m[0][1], m[0][2]],
      [m[1][0], m[1][1], m[1][2]],
      [m[2][0], m[2][1], m[2][2]],
    ];
  }
  return [
    [m[0][0], m[0][1], 0],
    [m[1][0], m[1][1], 0],
    [0, 0, 1],
  ];
}

export function multiplyMat3(a: Matrix3x3, b: Matrix3x3): Matrix3x3 {
  const out: Matrix3x3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      let s = 0;
      for (let k = 0; k < 3; k += 1) {
        s += a[i]![k]! * b[k]![j]!;
      }
      out[i]![j] = Number(s.toFixed(6));
    }
  }
  return out;
}

export function detMat(m: Matrix3x3, dim: 2 | 3): number {
  if (dim === 2) {
    return m[0][0] * m[1][1] - m[0][1] * m[1][0];
  }
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

function fmt(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
}

function matToLatex(m: Matrix3x3, dim: 2 | 3): string {
  const rows: string[] = [];
  for (let i = 0; i < dim; i += 1) {
    const cols: string[] = [];
    for (let j = 0; j < dim; j += 1) {
      cols.push(fmt(m[i]![j]!));
    }
    rows.push(cols.join(' & '));
  }
  return `\\begin{bmatrix} ${rows.join(' \\\\ ')} \\end{bmatrix}`;
}

function computeAutoFitExtent(matrices: Matrix3x3[], dim: 2 | 3): number {
  let maxVal = 2.4;
  for (const m of matrices) {
    // Check unit square/cube corners: (1,0), (0,1), (1,1), (-1,-1), etc.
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
    for (const [x, y, z] of corners) {
      const tx = m[0][0] * x + m[0][1] * y + m[0][2] * z;
      const ty = m[1][0] * x + m[1][1] * y + m[1][2] * z;
      const tz = m[2][0] * x + m[2][1] * y + m[2][2] * z;
      maxVal = Math.max(maxVal, Math.abs(tx), Math.abs(ty), Math.abs(tz));
    }
  }
  return Math.max(3, Math.ceil(maxVal * 1.15));
}

function makeEmptyC(dim: 2 | 3): Array<Array<number | null>> {
  return Array.from({ length: dim }, () =>
    Array.from({ length: dim }, () => null),
  );
}

function cloneC(c: Array<Array<number | null>>): Array<Array<number | null>> {
  return c.map((r) => [...r]);
}

/**
 * Generates the complete metacognitive step-by-step trace for Matrix Multiplication C = A · B:
 * Phase 0: Standard identity basis I
 * Phase 1: Step 1 — apply right factor B (I -> B)
 * Phase 2: Step 2 — apply left factor A on top of B (B -> A·B) with B ghost retained
 * Phase 3: Cell-by-cell dot products C_ij = Row_i(A) · Col_j(B) with Guess Mode challenges
 * Phase 4: Final comparison & B · A non-commutativity check
 */
export function traceMatrixMultiply(
  config: MatrixMultiplyProcessConfig,
): MathProcessTrace {
  const dim = config.dimension;
  const A = padMatrix(config.matrixA, dim);
  const B = padMatrix(config.matrixB, dim);
  const AB = multiplyMat3(A, B);
  const BA = multiplyMat3(B, A);

  const detA = detMat(A, dim);
  const detB = detMat(B, dim);
  const detAB = detMat(AB, dim);
  const autoFitExtent = computeAutoFitExtent(
    config.showCommutativeCompare
      ? [IDENTITY_3X3, B, AB, BA]
      : [IDENTITY_3X3, B, AB],
    dim,
  );

  const steps: MathProcessStep[] = [];
  const partialC = makeEmptyC(dim);

  // Step 0: Standard Space I
  steps.push({
    index: 0,
    phaseId: 'init',
    title: '准备标准空间与输入矩阵',
    narration: `矩阵乘法 C = A · B 代表复合线性变换 A(B(v))——按照函数复合顺序，必须「先作用右乘矩阵 B，再作用左乘矩阵 A」。当前处于初始标准空间 I，单位${dim === 2 ? '正方形面积' : '立方体体积'} = 1。`,
    formulaLatex: `C = A \\cdot B = ${matToLatex(A, dim)} \\cdot ${matToLatex(B, dim)}`,
    diffBadge: `${dim === 2 ? '面积' : '体积'} = 1`,
    supportsMorph: false,
    algebra: {
      kind: 'matrix-multiply',
      dimension: dim,
      matrixA: A,
      matrixB: B,
      matrixC: cloneC(partialC),
      detA,
      detB,
      detAB,
    },
    geometry: {
      kind: 'matrix-3d',
      dimension: dim,
      fromMatrix: IDENTITY_3X3,
      toMatrix: IDENTITY_3X3,
      autoFitExtent,
    },
  });

  // Step 1: Apply Right Factor B (I -> B)
  const step1Idx = steps.length;
  steps.push({
    index: step1Idx,
    phaseId: 'apply-b',
    title: '第一步：作用右乘因子矩阵 B (I → B)',
    narration: `先将标准空间 I 通过右乘矩阵 B 变换。观察基向量如何精确落到 B 的各列向量位置（b₁ = [${fmt(B[0][0])}, ${fmt(B[1][0])}${dim === 3 ? `, ${fmt(B[2][0])}` : ''}]ᵀ），空间${dim === 2 ? '面积' : '体积'}由 1 变为 |det(B)| = ${fmt(Math.abs(detB))}${detB < 0 ? '（发生定向翻转）' : ''}。`,
    formulaLatex: `\\text{Step 1: } I \\xrightarrow{\\;B\\;} ${matToLatex(B, dim)}, \\quad \\det(B) = ${fmt(detB)}`,
    diffBadge: `${dim === 2 ? '面积' : '体积'} 1 → ${fmt(detB)}`,
    supportsMorph: true,
    algebra: {
      kind: 'matrix-multiply',
      dimension: dim,
      matrixA: A,
      matrixB: B,
      matrixC: cloneC(partialC),
      detA,
      detB,
      detAB,
    },
    geometry: {
      kind: 'matrix-3d',
      dimension: dim,
      fromMatrix: IDENTITY_3X3,
      toMatrix: B,
      ghostMatrix: IDENTITY_3X3,
      ghostLabel: '原始单位空间 I',
      autoFitExtent,
    },
  });

  // Step 2: Apply Left Factor A onto B (B -> A·B)
  const step2Idx = steps.length;
  steps.push({
    index: step2Idx,
    phaseId: 'apply-a',
    title: '第二步：在 B 空间上叠加左乘矩阵 A (B → A·B)',
    narration: `保留浅色 B 空间虚影作为参照，现在再将左乘矩阵 A 施加到整个 B 空间上！每一列满足 cⱼ = A · bⱼ，因此复合面积倍率满足乘法定理 det(AB) = det(A)·det(B) = (${fmt(detA)}) × (${fmt(detB)}) = ${fmt(detAB)}。`,
    formulaLatex: `\\text{Step 2: } B \\xrightarrow{\\;A\\;} A \\cdot B, \\quad \\det(AB) = (${fmt(detA)}) \\cdot (${fmt(detB)}) = ${fmt(detAB)}`,
    diffBadge: `det: ${fmt(detB)} → ${fmt(detAB)}${detAB < 0 ? '（翻转）' : ''}`,
    supportsMorph: true,
    algebra: {
      kind: 'matrix-multiply',
      dimension: dim,
      matrixA: A,
      matrixB: B,
      matrixC: cloneC(partialC),
      detA,
      detB,
      detAB,
    },
    geometry: {
      kind: 'matrix-3d',
      dimension: dim,
      fromMatrix: B,
      toMatrix: AB,
      ghostMatrix: B,
      ghostLabel: '第一步 B 空间虚影',
      autoFitExtent,
    },
    guess: {
      id: 'guess-det-ab',
      prompt: `已知 det(A) = ${fmt(detA)}，det(B) = ${fmt(detB)}，连续施加两次变换后 det(A·B) 等于多少？`,
      hint: '复合变换的行列式等于两次变换行列式的乘积：det(AB) = det(A) × det(B)',
      expectedNumber: Number(detAB.toFixed(4)),
      tolerance: 0.05,
      answerDisplay: fmt(detAB),
    },
  });

  // Stage 3: Cell-by-cell dot product C_ij = Row_i(A) · Col_j(B)
  const dotStartIdx = steps.length;
  for (let i = 0; i < dim; i += 1) {
    for (let j = 0; j < dim; j += 1) {
      const val = AB[i]![j]!;
      partialC[i]![j] = val;
      const terms: string[] = [];
      for (let k = 0; k < dim; k += 1) {
        terms.push(`(${fmt(A[i]![k]!)})\\cdot(${fmt(B[k]![j]!)})`);
      }
      const plainTerms: string[] = [];
      for (let k = 0; k < dim; k += 1) {
        plainTerms.push(`${fmt(A[i]![k]!)}×${fmt(B[k]![j]!)}`);
      }
      const expansionText = `${plainTerms.join(' + ')} = ${fmt(val)}`;
      const isGuessCell =
        (dim === 2 && i === 1 && j === 0) || (dim === 3 && i === 1 && j === 1);

      steps.push({
        index: steps.length,
        phaseId: 'dot-cells',
        title: `逐格点积：计算 C[${i + 1},${j + 1}]`,
        narration: `用左矩阵 A 的第 ${i + 1} 行与右矩阵 B 的第 ${j + 1} 列做内积，得到结果矩阵第 ${j + 1} 列向量 c${j + 1} 在第 ${i + 1} 坐标轴上的分量 C[${i + 1},${j + 1}] = ${fmt(val)}。`,
        formulaLatex: `C_{${i + 1}${j + 1}} = \\text{Row}_{${i + 1}}(A) \\cdot \\text{Col}_{${j + 1}}(B) = ${terms.join(' + ')} = \\color{#f59e0b}{${fmt(val)}}`,
        diffBadge: `写入 C[${i + 1},${j + 1}] = ${fmt(val)}`,
        supportsMorph: false,
        algebra: {
          kind: 'matrix-multiply',
          dimension: dim,
          matrixA: A,
          matrixB: B,
          matrixC: cloneC(partialC),
          highlightRowA: i,
          highlightColB: j,
          activeCellC: { row: i, col: j },
          dotExpansion: expansionText,
          detA,
          detB,
          detAB,
        },
        geometry: {
          kind: 'matrix-3d',
          dimension: dim,
          fromMatrix: AB,
          toMatrix: AB,
          ghostMatrix: B,
          ghostLabel: '第一步 B 空间虚影',
          highlightCol: j,
          highlightRow: i,
          autoFitExtent,
        },
        guess: isGuessCell
          ? {
              id: `guess-cell-${i}-${j}`,
              prompt: `按「A 第 ${i + 1} 行 · B 第 ${j + 1} 列」点积规则，C[${i + 1},${j + 1}] 应等于多少？`,
              hint: `展开计算：${plainTerms.join(' + ')}`,
              expectedNumber: Number(val.toFixed(4)),
              tolerance: 0.05,
              answerDisplay: fmt(val),
            }
          : undefined,
      });
    }
  }
  const dotEndIdx = steps.length - 1;

  // Stage 4: Final Result & Optional B·A Non-Commutative Comparison
  const finalIdx = steps.length;
  let commutes = true;
  for (let i = 0; i < dim; i += 1) {
    for (let j = 0; j < dim; j += 1) {
      if (Math.abs(AB[i]![j]! - BA[i]![j]!) > 1e-4) commutes = false;
    }
  }

  steps.push({
    index: finalIdx,
    phaseId: 'compare',
    title: config.showCommutativeCompare
      ? '终态总览 & B·A 反序不可交换对比'
      : '矩阵乘法 C = A·B 终态总览',
    narration: config.showCommutativeCompare
      ? commutes
        ? `当前特殊矩阵恰好满足 A·B = B·A（交换后落在同一空间）。通常情况下矩阵乘法不满足交换律，因为先做 B 再做 A 与先做 A 再做 B 路径不同。`
        : `右侧紫色虚线叠加了反序乘积 B·A（先作用 A 再作用 B）的空间轮廓。两者面积相同（det 均为 ${fmt(detAB)}），但基向量落点完全不同，直观印证了 A·B ≠ B·A！`
      : `全部元素与复合几何空间已收敛完成：C = A·B，det(C) = ${fmt(detAB)}。`,
    formulaLatex: config.showCommutativeCompare
      ? `A \\cdot B = ${matToLatex(AB, dim)} ${commutes ? '=' : '\\neq'} ${matToLatex(BA, dim)} = B \\cdot A`
      : `A \\cdot B = ${matToLatex(AB, dim)}, \\quad \\det(A \\cdot B) = ${fmt(detAB)}`,
    diffBadge: commutes ? 'A·B = B·A' : 'A·B ≠ B·A',
    supportsMorph: false,
    algebra: {
      kind: 'matrix-multiply',
      dimension: dim,
      matrixA: A,
      matrixB: B,
      matrixC: cloneC(partialC),
      detA,
      detB,
      detAB,
      compareBA: config.showCommutativeCompare ? BA : undefined,
    },
    geometry: {
      kind: 'matrix-3d',
      dimension: dim,
      fromMatrix: AB,
      toMatrix: AB,
      ghostMatrix: B,
      ghostLabel: '第一步 B 空间虚影',
      compareMatrix: config.showCommutativeCompare ? BA : undefined,
      compareLabel: '反序 B·A 对照轮廓',
      autoFitExtent,
    },
  });

  const phases: MathProcessPhase[] = [
    {
      id: 'init',
      label: '0. 标准空间 I',
      startStep: 0,
      endStep: 0,
      accent: '#64748b',
    },
    {
      id: 'apply-b',
      label: '1. 作用 B',
      startStep: step1Idx,
      endStep: step1Idx,
      accent: '#3b82f6',
    },
    {
      id: 'apply-a',
      label: '2. 叠加 A',
      startStep: step2Idx,
      endStep: step2Idx,
      accent: '#0ea5e9',
    },
    {
      id: 'dot-cells',
      label: '3. 逐格点积',
      startStep: dotStartIdx,
      endStep: dotEndIdx,
      accent: '#f59e0b',
    },
    {
      id: 'compare',
      label: '4. 终态与对比',
      startStep: finalIdx,
      endStep: finalIdx,
      accent: '#10b981',
    },
  ];

  return {
    kind: 'matrix-multiply',
    title: `${dim}×${dim} 矩阵乘法 A·B 分步推演`,
    phases,
    steps,
  };
}
