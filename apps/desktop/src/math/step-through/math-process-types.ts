/* ==========================================================================
   Math Step-Through — Pure Metacognitive Process Protocol (Zero DOM / React)
   Unified across Matrix Multiplication, Integral Accumulation, Taylor Series,
   Gaussian Elimination, and extensible to future higher-math workflows.
   ========================================================================== */

import type { MatrixChainProcessConfig } from './story-deck-types';

export type MathProcessKind =
  | 'story-deck'
  | 'matrix-chain'
  | 'matrix-multiply'
  | 'svd-decompose'
  | 'integral-process'
  | 'taylor-expansion'
  | 'gaussian-elimination';

export type Matrix3x3 = [
  [number, number, number],
  [number, number, number],
  [number, number, number],
];

export interface MatrixMultiplyProcessConfig {
  dimension: 2 | 3;
  matrixA: Matrix3x3;
  matrixB: Matrix3x3;
  showCommutativeCompare: boolean;
}

export interface SvdProcessConfig {
  matrix: Matrix3x3;
}

export interface IntegralProcessConfig {
  expression: string;
  a: number;
  b: number;
  subintervals: number;
  method: 'left' | 'midpoint' | 'right';
}

export interface TaylorProcessConfig {
  expression: string;
  center: number;
  maxOrder: number;
  xMin: number;
  xMax: number;
}

export interface GaussEliminationConfig {
  dimension: 2 | 3;
  /** Augmented rows [a1, a2, (a3), rhs] — always stored as 3x4 for simplicity */
  augmented: [
    [number, number, number, number],
    [number, number, number, number],
    [number, number, number, number],
  ];
}

export interface MathProcessConfig {
  kind: MathProcessKind;
  currentStep: number;
  matrixChain?: MatrixChainProcessConfig;
  matrixMultiply: MatrixMultiplyProcessConfig;
  svdDecompose?: SvdProcessConfig;
  integralProcess: IntegralProcessConfig;
  taylorExpansion: TaylorProcessConfig;
  gaussianElimination: GaussEliminationConfig;
}

export interface MathProcessPhase {
  id: string;
  label: string;
  startStep: number;
  endStep: number;
  accent: string;
}

export interface MathGuessChallenge {
  id: string;
  prompt: string;
  hint: string;
  expectedNumber?: number;
  tolerance?: number;
  expectedChoice?: string;
  choices?: string[];
  answerDisplay: string;
}

export type MathProcessAlgebraPayload =
  | {
      kind: 'matrix-multiply';
      dimension: 2 | 3;
      matrixA: Matrix3x3;
      matrixB: Matrix3x3;
      /** Partially or fully filled result matrix C (null = not computed yet) */
      matrixC: Array<Array<number | null>>;
      highlightRowA?: number;
      highlightColB?: number;
      activeCellC?: { row: number; col: number };
      dotExpansion?: string;
      detA: number;
      detB: number;
      detAB: number;
      compareBA?: Matrix3x3;
    }
  | {
      kind: 'svd-decompose';
      matrixA: Matrix3x3;
      matrixU: Matrix3x3;
      matrixSigma: Matrix3x3;
      matrixVt: Matrix3x3;
      stageMatrix: Matrix3x3;
      sigma1: number;
      sigma2: number;
      conditionNumber: number;
      detA: number;
      stageTag: 'I' | 'Vt' | 'SigmaVt' | 'USigmaVt';
    }
  | {
      kind: 'integral-process';
      a: number;
      b: number;
      n: number;
      dx: number;
      activeIndex: number | null;
      runningSum: number;
      exactIntegral: number;
      error: number;
      recentBlocks: Array<{
        index: number;
        sampleX: number;
        height: number;
        area: number;
      }>;
    }
  | {
      kind: 'taylor-expansion';
      center: number;
      order: number;
      terms: Array<{
        k: number;
        coeff: number;
        derivAtCenter: number;
        termLatex: string;
        isNew: boolean;
      }>;
      maxError: number;
      prevMaxError: number | null;
    }
  | {
      kind: 'gaussian-elimination';
      dimension: 2 | 3;
      augmented: number[][];
      pivotRow?: number;
      pivotCol?: number;
      changedRow?: number;
      opLabel: string;
      solution?: number[] | null;
    };

export type MathProcessGeometryPayload =
  | {
      kind: 'matrix-3d';
      dimension: 2 | 3;
      /** Matrix at start of step (tau = 0) */
      fromMatrix: Matrix3x3;
      /** Matrix at end of step (tau = 1) */
      toMatrix: Matrix3x3;
      /** Optional ghost outline of the prior transformation stage (e.g. B when applying A) */
      ghostMatrix?: Matrix3x3;
      ghostLabel?: string;
      /** Optional comparison ghost for B*A non-commutativity check */
      compareMatrix?: Matrix3x3;
      compareLabel?: string;
      /** Column index highlighted during dot-product micro-step */
      highlightCol?: number;
      highlightRow?: number;
      /** Global max coordinate extent across the whole trace for stable Auto-Fit camera */
      autoFitExtent: number;
      /** Draw unit circle transformed by M(tau) (e.g. for SVD U Σ V^T) */
      showUnitCircle?: boolean;
      /** Optional floating stage tag shown inside 3D canvas HUD */
      stageLabel?: string;
    }
  | {
      kind: 'integral-2d';
      xMin: number;
      xMax: number;
      curvePoints: Array<[number, number | null]>;
      accumulatedRects: Array<{ x0: number; x1: number; height: number }>;
      activeRect?: { x0: number; x1: number; height: number; sampleX: number };
      antiderivativePoints: Array<[number, number]>;
      a: number;
      b: number;
    }
  | {
      kind: 'taylor-2d';
      xMin: number;
      xMax: number;
      targetPoints: Array<[number, number | null]>;
      prevApproxPoints?: Array<[number, number | null]>;
      currApproxPoints: Array<[number, number | null]>;
      centerPoint: { x: number; y: number } | null;
      order: number;
    }
  | {
      kind: 'gauss-2d';
      xMin: number;
      xMax: number;
      lines: Array<{
        rowIndex: number;
        label: string;
        points: Array<[number, number]>;
        isActive: boolean;
        color: string;
      }>;
      intersection: { x: number; y: number } | null;
    }
  | {
      kind: 'gauss-3d';
      planes: Array<{
        rowIndex: number;
        label: string;
        normal: [number, number, number];
        rhs: number;
        isActive: boolean;
        colorHex: number;
      }>;
      intersection: [number, number, number] | null;
      autoFitExtent: number;
    };

export interface MathProcessStep {
  index: number;
  phaseId: string;
  title: string;
  narration: string;
  formulaLatex: string;
  diffBadge?: string;
  /** True when the step has a continuous geometric morph tau in [0, 1] */
  supportsMorph: boolean;
  algebra: MathProcessAlgebraPayload;
  geometry: MathProcessGeometryPayload;
  guess?: MathGuessChallenge;
}

export interface MathProcessTrace {
  kind: MathProcessKind;
  title: string;
  phases: MathProcessPhase[];
  steps: MathProcessStep[];
}

export function createDefaultMathProcessConfig(): MathProcessConfig {
  return {
    kind: 'matrix-multiply',
    currentStep: 0,
    matrixChain: {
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
    },
    matrixMultiply: {
      dimension: 2,
      matrixA: [
        [1, 2, 0],
        [3, 4, 0],
        [0, 0, 1],
      ],
      matrixB: [
        [2, 0, 0],
        [1, 3, 0],
        [0, 0, 1],
      ],
      showCommutativeCompare: true,
    },
    svdDecompose: {
      matrix: [
        [1.9, 0.9, 0],
        [0.3, 0.85, 0],
        [0, 0, 1],
      ],
    },
    integralProcess: {
      expression: 'sin(x) + 0.15 * x^2 + 0.9',
      a: 0,
      b: 4,
      subintervals: 8,
      method: 'midpoint',
    },
    taylorExpansion: {
      expression: 'sin(x)',
      center: 0,
      maxOrder: 7,
      xMin: -4.5,
      xMax: 4.5,
    },
    gaussianElimination: {
      dimension: 2,
      augmented: [
        [2, 1, 0, 5],
        [1, -1, 0, 1],
        [0, 0, 1, 1],
      ],
    },
  };
}
