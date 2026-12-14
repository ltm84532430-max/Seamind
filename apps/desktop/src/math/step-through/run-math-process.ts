import {
  createDefaultMathProcessConfig,
  type MathProcessConfig,
  type MathProcessTrace,
} from './math-process-types';
import { traceIntegralProcess } from './tracers/integral-process-tracer';
import {
  createDefaultMatrixChainConfig,
  traceMatrixChain,
} from './tracers/matrix-chain-tracer';
import { traceMatrixMultiply } from './tracers/matrix-multiply-tracer';
import { traceSvdDecomposition } from './tracers/svd-process-tracer';
import {
  traceGaussianElimination,
  traceTaylorExpansion,
} from './tracers/taylor-and-gauss-tracers';

export function runMathProcess(config: MathProcessConfig): MathProcessTrace {
  switch (config.kind) {
    case 'matrix-chain':
      return traceMatrixChain(
        config.matrixChain ?? createDefaultMatrixChainConfig(),
      );
    case 'matrix-multiply':
      return traceMatrixMultiply(config.matrixMultiply);
    case 'svd-decompose':
      return traceSvdDecomposition(
        config.svdDecompose ?? createDefaultMathProcessConfig().svdDecompose!,
      );
    case 'integral-process':
      return traceIntegralProcess(config.integralProcess);
    case 'taylor-expansion':
      return traceTaylorExpansion(config.taylorExpansion);
    case 'gaussian-elimination':
      return traceGaussianElimination(config.gaussianElimination);
    case 'story-deck':
    default:
      return traceMatrixMultiply(config.matrixMultiply);
  }
}
