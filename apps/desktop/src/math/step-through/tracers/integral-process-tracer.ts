import { gaussKronrod15 } from '../../engines/math-bytecode-vm';
import { compileMathExpression } from '../../solvers/math-solvers';
import type {
  IntegralProcessConfig,
  MathProcessPhase,
  MathProcessStep,
  MathProcessTrace,
} from '../math-process-types';

function fmt(n: number): string {
  return Number.isFinite(n) ? n.toFixed(4) : 'NaN';
}

/**
 * Generates the 4-stage metacognitive trace for Definite Integrals:
 * Phase 0: Anchor curve & interval [a, b]
 * Phase 1: Partition into n equal subintervals dx = (b-a)/n
 * Phase 2: Accumulate block-by-block ΔA_k = f(ξ_k)Δx + build antiderivative curve F(x)
 * Phase 3: Limit refinement cascade n -> 2n -> 4n -> 64 showing error -> 0
 */
export function traceIntegralProcess(
  config: IntegralProcessConfig,
): MathProcessTrace {
  let fn: (vars: Record<string, number>) => number;
  try {
    fn = compileMathExpression(config.expression, ['x']);
  } catch {
    fn = ({ x }) => Math.sin(x) + 1;
  }

  const a = Math.min(config.a, config.b);
  const b = Math.max(config.a, config.b === config.a ? config.a + 1 : config.b);
  const n = Math.max(3, Math.min(14, Math.round(config.subintervals)));
  const span = b - a;
  const pad = Math.max(0.8, span * 0.25);
  const xMin = a - pad;
  const xMax = b + pad;

  const curvePoints: Array<[number, number | null]> = [];
  for (let i = 0; i <= 180; i += 1) {
    const x = xMin + ((xMax - xMin) * i) / 180;
    const y = fn({ x });
    curvePoints.push([x, Number.isFinite(y) ? y : null]);
  }

  const exact = gaussKronrod15((x) => fn({ x }), a, b, 1e-9, 10);
  const sampleAt = (x0: number, x1: number) =>
    config.method === 'left'
      ? x0
      : config.method === 'right'
        ? x1
        : (x0 + x1) * 0.5;

  const steps: MathProcessStep[] = [];

  // Phase 0: Anchor function & interval
  steps.push({
    index: 0,
    phaseId: 'anchor',
    title: '确立被积函数与积分区间 [a, b]',
    narration: `我们要计算 f(x) 在闭区间 [${a.toFixed(2)}, ${b.toFixed(2)}] 上的有向曲边梯形面积。定积分的核心思维是「以直代曲」：先切分、再求和、最后取极限。`,
    formulaLatex: `I = \\int_{${a.toFixed(2)}}^{${b.toFixed(2)}} f(x)\\,dx`,
    diffBadge: `区间宽度 = ${span.toFixed(2)}`,
    supportsMorph: false,
    algebra: {
      kind: 'integral-process',
      a,
      b,
      n,
      dx: span / n,
      activeIndex: null,
      runningSum: 0,
      exactIntegral: exact,
      error: Math.abs(exact),
      recentBlocks: [],
    },
    geometry: {
      kind: 'integral-2d',
      xMin,
      xMax,
      curvePoints,
      accumulatedRects: [],
      antiderivativePoints: [[a, 0]],
      a,
      b,
    },
  });

  // Phase 1: Partition dx = (b-a)/n
  const dx = span / n;
  const partitionIdx = steps.length;
  steps.push({
    index: partitionIdx,
    phaseId: 'partition',
    title: `区间切分为 ${n} 个等宽微元 Δx`,
    narration: `将 [${a.toFixed(2)}, ${b.toFixed(2)}] 均匀切分为 n = ${n} 段，每段微元宽度 Δx = (${b.toFixed(2)} - ${a.toFixed(2)}) / ${n} = ${dx.toFixed(4)}，采用${config.method === 'left' ? '左端点' : config.method === 'right' ? '右端点' : '中点'}高度近似每段曲线。`,
    formulaLatex: `\\Delta x = \\frac{b - a}{n} = \\frac{${span.toFixed(2)}}{${n}} = ${dx.toFixed(4)}`,
    diffBadge: `Δx = ${dx.toFixed(4)}`,
    supportsMorph: false,
    algebra: {
      kind: 'integral-process',
      a,
      b,
      n,
      dx,
      activeIndex: null,
      runningSum: 0,
      exactIntegral: exact,
      error: Math.abs(exact),
      recentBlocks: [],
    },
    geometry: {
      kind: 'integral-2d',
      xMin,
      xMax,
      curvePoints,
      accumulatedRects: [],
      antiderivativePoints: [[a, 0]],
      a,
      b,
    },
  });

  // Phase 2: Block-by-block accumulation
  const accumStart = steps.length;
  const accumulated: Array<{ x0: number; x1: number; height: number }> = [];
  const antideriv: Array<[number, number]> = [[a, 0]];
  const allBlocks: Array<{
    index: number;
    sampleX: number;
    height: number;
    area: number;
  }> = [];
  let runningSum = 0;

  for (let k = 0; k < n; k += 1) {
    const x0 = a + k * dx;
    const x1 = x0 + dx;
    const sx = sampleAt(x0, x1);
    const h = fn({ x: sx });
    const safeH = Number.isFinite(h) ? h : 0;
    const area = safeH * dx;
    const prevSum = runningSum;
    runningSum += area;
    const rect = { x0, x1, height: safeH };
    accumulated.push(rect);
    antideriv.push([x1, runningSum]);
    allBlocks.push({ index: k + 1, sampleX: sx, height: safeH, area });

    const isMidGuess = k === Math.floor(n / 2);
    steps.push({
      index: steps.length,
      phaseId: 'accumulate',
      title: `累加第 ${k + 1}/${n} 块微元面积 ΔA${k + 1}`,
      narration: `在子区间 [${x0.toFixed(2)}, ${x1.toFixed(2)}] 取样 f(${sx.toFixed(2)}) = ${safeH.toFixed(3)}，微元面积 ΔA = ${area.toFixed(4)}。同时在曲线上标记累计面积函数 F(${x1.toFixed(2)}) = ${runningSum.toFixed(4)}（揭示微积分基本定理）。`,
      formulaLatex: `S_{${k + 1}} = ${prevSum.toFixed(4)} + \\color{#f59e0b}{(${safeH.toFixed(3)} \\cdot ${dx.toFixed(3)})} = ${runningSum.toFixed(4)}`,
      diffBadge: `ΔA = ${area >= 0 ? '+' : ''}${area.toFixed(4)}`,
      supportsMorph: false,
      algebra: {
        kind: 'integral-process',
        a,
        b,
        n,
        dx,
        activeIndex: k + 1,
        runningSum,
        exactIntegral: exact,
        error: Math.abs(runningSum - exact),
        recentBlocks: allBlocks.slice(-6),
      },
      geometry: {
        kind: 'integral-2d',
        xMin,
        xMax,
        curvePoints,
        accumulatedRects: [...accumulated],
        activeRect: { ...rect, sampleX: sx },
        antiderivativePoints: [...antideriv],
        a,
        b,
      },
      guess: isMidGuess
        ? {
            id: `guess-int-block-${k}`,
            prompt: `当前子区间取样高度 f(${sx.toFixed(2)}) ≈ ${safeH.toFixed(2)}，宽 Δx ≈ ${dx.toFixed(2)}，本块面积增量 ΔA 约为？`,
            hint: `矩形面积 ΔA = 高度 × 宽度 ≈ ${safeH.toFixed(2)} × ${dx.toFixed(2)}`,
            expectedNumber: Number(area.toFixed(3)),
            tolerance: Math.max(0.08, Math.abs(area) * 0.12),
            answerDisplay: area.toFixed(3),
          }
        : undefined,
    });
  }
  const accumEnd = steps.length - 1;

  // Phase 3: Limit refinement cascade (2n -> 4n -> 64)
  const limitStart = steps.length;
  const refinementSteps = [Math.min(24, n * 2), Math.min(48, n * 4), 80].filter(
    (v, idx, arr) => v > n && arr.indexOf(v) === idx,
  );

  for (const refN of refinementSteps) {
    const rdx = span / refN;
    const rects: Array<{ x0: number; x1: number; height: number }> = [];
    const anti: Array<[number, number]> = [[a, 0]];
    let rSum = 0;
    for (let k = 0; k < refN; k += 1) {
      const x0 = a + k * rdx;
      const x1 = x0 + rdx;
      const sx = sampleAt(x0, x1);
      const h = fn({ x: sx });
      const safeH = Number.isFinite(h) ? h : 0;
      rSum += safeH * rdx;
      rects.push({ x0, x1, height: safeH });
      anti.push([x1, rSum]);
    }
    const err = Math.abs(rSum - exact);
    steps.push({
      index: steps.length,
      phaseId: 'limit',
      title: `极限细分：n = ${refN}（Δx → 0）`,
      narration: `加密切分至 n = ${refN} 块（Δx = ${rdx.toFixed(4)}），矩形锯齿紧贴真实曲线，黎曼和 S_${refN} = ${fmt(rSum)} 与精确积分 ${fmt(exact)} 的误差已降至 ${err.toFixed(5)}。`,
      formulaLatex: `\\lim_{n \\to \\infty} S_n \\;\\big(n=${refN}\\big) = ${fmt(rSum)}, \\quad |S_n - I| = ${err.toFixed(5)}`,
      diffBadge: `误差 ${err.toFixed(5)}`,
      supportsMorph: false,
      algebra: {
        kind: 'integral-process',
        a,
        b,
        n: refN,
        dx: rdx,
        activeIndex: null,
        runningSum: rSum,
        exactIntegral: exact,
        error: err,
        recentBlocks: [],
      },
      geometry: {
        kind: 'integral-2d',
        xMin,
        xMax,
        curvePoints,
        accumulatedRects: rects,
        antiderivativePoints: anti,
        a,
        b,
      },
    });
  }
  const limitEnd = steps.length - 1;

  const phases: MathProcessPhase[] = [
    {
      id: 'anchor',
      label: '0. 区间锚定',
      startStep: 0,
      endStep: 0,
      accent: '#64748b',
    },
    {
      id: 'partition',
      label: '1. 切分微元',
      startStep: partitionIdx,
      endStep: partitionIdx,
      accent: '#3b82f6',
    },
    {
      id: 'accumulate',
      label: '2. 逐块累积',
      startStep: accumStart,
      endStep: accumEnd,
      accent: '#f59e0b',
    },
    {
      id: 'limit',
      label: '3. 极限收敛',
      startStep: limitStart,
      endStep: limitEnd,
      accent: '#10b981',
    },
  ];

  return {
    kind: 'integral-process',
    title: '定积分四阶段微元推演',
    phases,
    steps,
  };
}
