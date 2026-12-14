import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  agentToolCatalog,
  agentToolCatalogForWorkspace,
  executeAgentTool,
} from '../src/agent/capabilities';
import {
  createFallbackTerminalCapabilities,
  resolveWorkspaceToolNames,
} from '../src/agent/tools/terminal-bridge';
import {
  createDefaultCalculusConfig,
  createDefaultGradient3dConfig,
  createDefaultGraphTheoryConfig,
  createDefaultLinearAlgebraConfig,
  createDefaultProbabilityConfig,
  createDefaultVectorField3dConfig,
} from '../src/math/domain/math-studio-types';
import {
  addMathFavorite,
  addMathFavoriteFromRaw,
  createMathExperiment,
  createMathFolder,
  deleteMathExperiment,
  deleteMathFolder,
  doesFavoriteRequire3d,
  duplicateMathExperiment,
  findMatchingMathFavorite,
  instantiateFavoriteObject,
  loadMathFavorites,
  loadMathStudioVault,
  moveMathExperiment,
  removeMathFavorite,
  renameMathFolder,
  resetMathFavoritesForTest,
  resetMathStudioVaultForTest,
  updateMathExperiment,
  updateMathFavorite,
} from '../src/math/persistence/math-studio-store';
import {
  compileMathExpression,
  solveCalculus,
  solveCltSimulation,
  solveGradient3d,
  solveGraphTheory,
  solveLinearAlgebra,
  solveProbability,
  solveVectorField3d,
} from '../src/math/solvers/math-solvers';
import {
  evaluateFormulaStack,
  extractFreeParameters,
  interpretHighOrderFormula,
} from '../src/math/solvers/formula-interpreter';
import { symbolicDifferentiate } from '../src/math/solvers/symbolic-math';
import { getCatQuickActionsForWorkspace } from '../src/pet/cat-quick-actions';
import {
  generateManimCeScript,
  generatePythonCodeForExperiment,
  generatePythonForSceneObjects,
} from '../src/math/solvers/python-codegen';
import { symbolicDifferentiateNth } from '../src/math/solvers/symbolic-math';
import {
  compileToBytecode,
  evaluateBytecodeGrid2D,
  gaussKronrod15,
} from '../src/math/engines/math-bytecode-vm';
import { createDefaultMathProcessConfig } from '../src/math/step-through/math-process-types';
import { runMathProcess } from '../src/math/step-through/run-math-process';
import {
  computeAdaptiveGridAxis,
  formatPiMultiple,
  generateFormattedAxisTicks,
  generateLinearTicks,
  pickGeoGebraMajorStep,
} from '../src/math/scene-graph/math-ticks';
import {
  createDefaultCoordinateView,
  createSceneObjectByKind,
  migrateLegacyExpressionToSceneObject,
} from '../src/math/scene-graph/math-scene-types';
import {
  evaluateMathScene,
  evaluateSceneProbe,
  sampleExplicitCurveForViewport,
  sampleImplicitSegmentsForViewport,
} from '../src/math/scene-graph/math-scene-evaluator';
import {
  composeStoryDeckFromScene,
  createBuiltinStoryDeck,
  evaluateStoryDeckAt,
} from '../src/math/step-through/story-deck-runtime';
import {
  createDefaultMatrixChainConfig,
  traceMatrixChain,
} from '../src/math/step-through/tracers/matrix-chain-tracer';
import {
  evaluateMatrixExpression,
  matDet,
  matInverse,
  matRref,
  matTrace,
  parseNamedMatrixDef,
  resizeMatrixCells,
  serializeNamedMatrixDef,
} from '../src/math/solvers/matrix-algebra';

describe('Math Studio — Solvers, Independent Store & Agent Tools', () => {
  beforeEach(() => {
    resetMathStudioVaultForTest();
  });

  it('parses and evaluates math expressions with implicit multiplication and functions', () => {
    const fn = compileMathExpression('2x^2 + 3sin(pi / 2) - (x + 1)(x - 1)', [
      'x',
    ]);
    // 2*9 + 3*1 - (4*2) = 18 + 3 - 8 = 13
    expect(fn({ x: 3 })).toBeCloseTo(13, 8);
    expect(() => compileMathExpression('unknownFn(x)', ['x'])).toThrow();
  });

  it('solves calculus definite integrals, tangent derivatives, and Fourier partial sums accurately', () => {
    const integralRes = solveCalculus({
      ...createDefaultCalculusConfig(),
      mode: 'integral',
      expression: 'x^2',
      xMin: 0,
      xMax: 4,
      integralA: 0,
      integralB: 3,
      riemannSteps: 60,
      riemannMethod: 'midpoint',
    });
    expect(integralRes.ok).toBe(true);
    // ∫_0^3 x^2 dx = 9
    expect(integralRes.simpsonIntegral).toBeCloseTo(9, 4);
    expect(Math.abs(integralRes.riemannSum - 9)).toBeLessThan(0.01);

    const tangentRes = solveCalculus({
      ...createDefaultCalculusConfig(),
      mode: 'tangent',
      expression: 'x^3',
      xMin: -3,
      xMax: 3,
      tangentX: 2,
    });
    expect(tangentRes.ok).toBe(true);
    expect(tangentRes.tangentPoint?.y).toBeCloseTo(8, 5);
    expect(tangentRes.tangentPoint?.slope).toBeCloseTo(12, 3);
    expect(tangentRes.tangentPoint?.secondDeriv).toBeCloseTo(12, 1);

    const fourierLow = solveCalculus({
      ...createDefaultCalculusConfig(),
      mode: 'fourier',
      fourierWave: 'square',
      fourierTerms: 2,
    });
    const fourierHigh = solveCalculus({
      ...createDefaultCalculusConfig(),
      mode: 'fourier',
      fourierWave: 'square',
      fourierTerms: 15,
    });
    expect(fourierHigh.fourierL2Error).toBeLessThan(fourierLow.fourierL2Error);
  });

  it('solves 2x2 and 3x3 linear algebra determinants, real eigenvalues/eigenvectors, and complex rotations', () => {
    // Symmetric matrix [[2, 1], [1, 2]] has eigenvalues 3 and 1, det = 3, trace = 4
    const sym = solveLinearAlgebra({
      ...createDefaultLinearAlgebraConfig(),
      dimension: 2,
      matrix: [
        [2, 1, 0],
        [1, 2, 0],
        [0, 0, 1],
      ],
      t: 1,
    });
    expect(sym.determinant).toBeCloseTo(3, 6);
    expect(sym.trace).toBeCloseTo(4, 6);
    const eigs = sym.eigen.map((e) => e.real).sort((a, b) => b - a);
    expect(eigs[0]).toBeCloseTo(3, 5);
    expect(eigs[1]).toBeCloseTo(1, 5);
    expect(sym.eigen[0]?.vector).toBeDefined();

    // 90-degree rotation [[0, -1], [1, 0]] has complex eigenvalues ±i
    const rot = solveLinearAlgebra({
      ...createDefaultLinearAlgebraConfig(),
      dimension: 2,
      matrix: [
        [0, -1, 0],
        [1, 0, 0],
        [0, 0, 1],
      ],
    });
    expect(rot.determinant).toBeCloseTo(1, 6);
    expect(Math.abs(rot.eigen[0]!.imag)).toBeCloseTo(1, 5);

    // 3x3 diagonal matrix diag(4, 2, -1) -> det = -8, eigenvalues 4, 2, -1
    const m3 = solveLinearAlgebra({
      ...createDefaultLinearAlgebraConfig(),
      dimension: 3,
      matrix: [
        [4, 0, 0],
        [0, 2, 0],
        [0, 0, -1],
      ],
    });
    expect(m3.determinant).toBeCloseTo(-8, 5);
    const e3 = m3.eigen.map((e) => e.real).sort((a, b) => b - a);
    expect(e3[0]).toBeCloseTo(4, 4);
    expect(e3[1]).toBeCloseTo(2, 4);
    expect(e3[2]).toBeCloseTo(-1, 4);
  });

  it('converges SGD, Momentum, and Adam on a convex 3D paraboloid loss surface', () => {
    const res = solveGradient3d({
      ...createDefaultGradient3dConfig(),
      expression: 'x^2 + y^2',
      startX: 2.5,
      startY: -2.0,
      learningRate: 0.12,
      steps: 45,
      currentStep: 45,
    });
    expect(res.ok).toBe(true);
    for (const opt of ['sgd', 'momentum', 'adam'] as const) {
      const path = res.trajectories[opt];
      expect(path.length).toBe(46);
      const startLoss = path[0]!.z;
      const endLoss = path[path.length - 1]!.z;
      expect(endLoss).toBeLessThan(startLoss * 0.1);
    }
  });

  it('computes Probability PDF/CDF, P(a<=X<=b), and Monte Carlo sample mean accurately across distributions', () => {
    // Standard Normal P(-1 <= X <= 1) ≈ 0.6827
    const norm = solveProbability({
      ...createDefaultProbabilityConfig(),
      distribution: 'normal',
      mu: 0,
      sigma: 1,
      rangeA: -1,
      rangeB: 1,
      monteCarloSamples: 3000,
      monteCarloSeed: 123,
    });
    expect(norm.intervalProb).toBeCloseTo(0.6827, 2);
    expect(Math.abs(norm.sampleMean)).toBeLessThan(0.08);
    expect(Math.abs(norm.sampleStd - 1)).toBeLessThan(0.08);

    // Binomial(20, 0.5) mean = 10
    const bin = solveProbability({
      ...createDefaultProbabilityConfig(),
      distribution: 'binomial',
      trials: 20,
      prob: 0.5,
      rangeA: 0,
      rangeB: 20,
      monteCarloSamples: 1000,
    });
    expect(bin.discrete).toBe(true);
    expect(bin.intervalProb).toBeCloseTo(1, 4);
    expect(bin.theoreticalMean).toBeCloseTo(10, 5);

    // Beta(4, 2) mean = 4/6 = 0.6667
    const beta = solveProbability({
      ...createDefaultProbabilityConfig(),
      distribution: 'beta',
      alpha: 4,
      beta: 2,
      rangeA: 0,
      rangeB: 1,
      monteCarloSamples: 1500,
    });
    expect(beta.theoreticalMean).toBeCloseTo(4 / 6, 4);
    expect(Math.abs(beta.sampleMean - 4 / 6)).toBeLessThan(0.04);
  });

  it('generates accurate step traces for Dijkstra shortest paths and Prim MST', () => {
    const dijkstra = solveGraphTheory({
      ...createDefaultGraphTheoryConfig(),
      algorithm: 'dijkstra',
      startNode: 'A',
      directed: false,
      edgesText: 'A B 4\nA C 2\nB C 1\nB D 5\nC D 8\nD E 2',
    });
    const lastD = dijkstra.frames[dijkstra.frames.length - 1]!;
    // A->C = 2, A->C->B = 3, A->C->B->D = 8, A->C->B->D->E = 10
    expect(lastD.distances['C']).toBe(2);
    expect(lastD.distances['B']).toBe(3);
    expect(lastD.distances['D']).toBe(8);
    expect(lastD.distances['E']).toBe(10);

    const prim = solveGraphTheory({
      ...createDefaultGraphTheoryConfig(),
      algorithm: 'prim',
      startNode: 'A',
      edgesText: 'A B 4\nA C 2\nB C 1\nB D 5\nC D 8\nD E 2',
    });
    const lastP = prim.frames[prim.frames.length - 1]!;
    // MST edges: A-C(2), C-B(1), B-D(5), D-E(2) => total 10
    expect(lastP.totalTreeWeight).toBe(10);
    expect(lastP.treeEdges.length).toBe(4);
  });

  it('computes 3D vector field lattice arrows and RK4 streamlines', () => {
    const vf = solveVectorField3d(createDefaultVectorField3dConfig());
    expect(vf.ok).toBe(true);
    expect(vf.arrows.length).toBe(125); // 5^3
    expect(vf.streamlines.length).toBeGreaterThan(0);
    expect(vf.maxMagnitude).toBeGreaterThan(0);
  });

  it('maintains independent Math Studio vault CRUD and generates runnable Python code for all 6 domains', () => {
    const initial = loadMathStudioVault();
    expect(initial.folders.length).toBe(6);
    expect(initial.experiments.length).toBeGreaterThanOrEqual(10);

    const folder = createMathFolder('机器学习专题');
    expect(renameMathFolder(folder.id, 'ML 数学推导')).toBe(true);
    const created = createMathExperiment({
      title: '测试线性变换',
      domain: 'linear-algebra',
      folderId: folder.id,
    });
    expect(created.pythonCode).toContain('np.linalg.eig');

    const updated = updateMathExperiment(created.id, (prev) => ({
      ...prev,
      domain: 'gradient-3d',
    }));
    expect(updated?.pythonCode).toContain('def loss(x, y):');

    for (const exp of loadMathStudioVault().experiments) {
      const code = generatePythonCodeForExperiment(exp);
      expect(code.length).toBeGreaterThan(80);
    }

    expect(deleteMathExperiment(created.id)).toBe(true);
    expect(deleteMathFolder(folder.id)).toBe(true);
  });

  it('registers and executes Math Studio Agent tools and maps them to math workspace', async () => {
    const wsTools = resolveWorkspaceToolNames('math');
    expect(wsTools).toContain('math_studio_list');
    expect(wsTools).toContain('math_studio_create_experiment');
    expect(wsTools).toContain('math_studio_update_experiment');

    const catalog = agentToolCatalogForWorkspace('math');
    expect(catalog?.map((t) => t.name)).toContain(
      'math_studio_create_experiment',
    );

    const caps = createFallbackTerminalCapabilities();
    const createRes = await executeAgentTool(
      'math_studio_create_experiment',
      JSON.stringify({
        title: 'Agent 特征值演示',
        domain: 'linear-algebra',
        linearAlgebra: {
          dimension: 2,
          matrix: [
            [3, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ],
        },
        openWorkspace: false,
      }),
      caps,
    );
    expect(createRes.name).toBe('math_studio_create_experiment');
    const createdId = (createRes.result as { experimentId: string })
      .experimentId;

    const updateRes = await executeAgentTool(
      'math_studio_update_experiment',
      JSON.stringify({
        experimentId: createdId,
        title: 'Agent 特征值演示（已更新）',
        openWorkspace: false,
      }),
      caps,
    );
    expect((updateRes.result as { title: string }).title).toBe(
      'Agent 特征值演示（已更新）',
    );

    const listRes = await executeAgentTool('math_studio_list', '{}', caps);
    const listData = listRes.result as {
      experiments: Array<{ id: string; title: string }>;
    };
    expect(listData.experiments.some((e) => e.id === createdId)).toBe(true);
  });

  it('interprets high-order formulas and LaTeX into live outputs and geometric visualizations', () => {
    // Definite integral (LaTeX syntax)
    const intRes = interpretHighOrderFormula('\\int_{0}^{\\pi} \\sin(x) dx');
    expect(intRes.ok).toBe(true);
    expect(intRes.visualizable).toBe(true);
    expect(intRes.visual?.kind).toBe('calculus');
    expect(intRes.outputLabel).toContain('2.0000');

    // Second-order derivative
    const d2 = interpretHighOrderFormula('d^2/dx^2 (x^3) @ x=2');
    expect(d2.ok).toBe(true);
    expect(d2.visual?.kind).toBe('curve-2d');
    expect(d2.symbolicLatex).toContain('6x');
    expect(d2.outputLabel).toContain('12.');

    // Limit lim(x->0, sin(x)/x) = 1
    const lim = interpretHighOrderFormula('lim(x->0, sin(x)/x)');
    expect(lim.ok).toBe(true);
    expect(lim.visual?.kind).toBe('curve-2d');
    expect(lim.outputLabel).toContain('1.0000');

    // LaTeX matrix -> 2x2 Linear Algebra 3D transform
    const mat = interpretHighOrderFormula(
      '\\begin{bmatrix} 2 & 1 \\\\ 1 & 2 \\end{bmatrix}',
    );
    expect(mat.ok).toBe(true);
    expect(mat.visual?.kind).toBe('linear-algebra');
    expect(mat.outputLabel).toContain('det(A) = 3.000');

    // 3D parametric curve r(t)
    const helix = interpretHighOrderFormula('r(t) = (cos(t), sin(t), 0.2*t)');
    expect(helix.ok).toBe(true);
    expect(helix.visual?.kind).toBe('parametric-3d');

    // 3D vector field
    const vf = interpretHighOrderFormula('F(x,y,z) = (-y, x, 0.2*z)');
    expect(vf.ok).toBe(true);
    expect(vf.visual?.kind).toBe('vector-field-3d');

    // Probability shorthand
    const prob = interpretHighOrderFormula('X ~ Beta(4, 2)');
    expect(prob.ok).toBe(true);
    expect(prob.visual?.kind).toBe('probability');

    // Scalar calculation (non-geometric)
    const scalar = interpretHighOrderFormula('2^10 + 3*4');
    expect(scalar.ok).toBe(true);
    expect(scalar.visualizable).toBe(false);
    expect(scalar.outputLabel).toContain('1036');
  });

  it('performs AST symbolic differentiation, free-parameter extraction, polar/implicit geometry, SVD, CLT, and folder moves', () => {
    // 1. Symbolic differentiation with chain & product rules
    const dSin = symbolicDifferentiate('sin(x^2)', 'x', 1);
    expect(dSin.ok).toBe(true);
    expect(dSin.latex).toContain('\\cos');
    expect(dSin.latex).toContain('2x');

    const dPoly = symbolicDifferentiate('3*x^4 - 2*x^2 + 5', 'x', 2);
    expect(dPoly.ok).toBe(true);
    expect(dPoly.latex).toContain('36');

    // 2. Desmos-style free parameter extraction
    const freeParams = extractFreeParameters([
      'a * sin(k * x + phi)',
      'd/dx (a * sin(k * x + phi))',
    ]);
    expect(freeParams).toEqual(['a', 'k', 'phi']);

    // 3. Multi-expression stack with Polar + Implicit Marching Squares
    const stack = evaluateFormulaStack(
      [
        {
          id: 'e1',
          raw: '(x^2 + y^2 - a)^3 - x^2 * y^3 = 0',
          color: '#ec4899',
          visible: true,
        },
        {
          id: 'e2',
          raw: 'r(theta) = 1.5 * cos(k * theta)',
          color: '#0ea5e9',
          visible: true,
        },
      ],
      { a: 1.0, k: 3 },
    );
    expect(stack.primaryVisual?.kind).toBe('multi-curve-2d');
    if (stack.primaryVisual?.kind === 'multi-curve-2d') {
      expect(stack.primaryVisual.scene.curves.length).toBe(2);
      expect(
        stack.primaryVisual.scene.curves[0]!.points.length,
      ).toBeGreaterThan(20);
      expect(
        stack.primaryVisual.scene.curves[1]!.points.length,
      ).toBeGreaterThan(100);
    }

    // 4. 2x2 Analytic SVD: diag(3, 1.5) -> sigma1=3, sigma2=1.5, cond=2
    const svdRes = solveLinearAlgebra({
      ...createDefaultLinearAlgebraConfig(),
      dimension: 2,
      matrix: [
        [3, 0, 0],
        [0, 1.5, 0],
        [0, 0, 1],
      ],
      showSvdEllipse: true,
    });
    expect(svdRes.svd2d?.sigma1).toBeCloseTo(3, 5);
    expect(svdRes.svd2d?.sigma2).toBeCloseTo(1.5, 5);
    expect(svdRes.svd2d?.conditionNumber).toBeCloseTo(2, 5);
    expect(svdRes.svd2d?.transformedEllipse.length).toBeGreaterThan(60);

    // 5. Central Limit Theorem (CLT) convergence: Exp(1) with n=25 -> mean ≈ 1, SE = 0.2
    const clt = solveCltSimulation({
      ...createDefaultProbabilityConfig(),
      mode: 'clt',
      cltParent: 'exponential',
      cltSampleSize: 25,
      cltDraws: 2000,
      monteCarloSeed: 77,
    });
    expect(clt.seMean).toBeCloseTo(0.2, 5);
    expect(Math.abs(clt.empiricalMean - 1)).toBeLessThan(0.04);
    expect(Math.abs(clt.empiricalStd - 0.2)).toBeLessThan(0.03);

    // 6. Store move & duplicate
    const folderA = createMathFolder('目标分区');
    const exp = createMathExperiment({
      title: '可移动实验',
      domain: 'calculus',
    });
    expect(moveMathExperiment(exp.id, folderA.id)).toBe(true);
    const dup = duplicateMathExperiment(exp.id);
    expect(dup?.title).toContain('副本');
    expect(dup?.folderId).toBe(folderA.id);
  });

  it('executes all atomic and composite Math Agent tools, workflows, and Cat quick actions', async () => {
    const caps = createFallbackTerminalCapabilities();
    const wsTools = resolveWorkspaceToolNames('math');
    expect(wsTools.length).toBeGreaterThanOrEqual(12);
    expect(wsTools).toContain('math_symbolic_diff');
    expect(wsTools).toContain('math_solve_domain');
    expect(wsTools).toContain('math_interpret_formula');
    expect(wsTools).toContain('math_compose_formula_scene');
    expect(wsTools).toContain('math_run_workflow');

    // 1. Atomic symbolic differentiation
    const symRes = await executeAgentTool(
      'math_symbolic_diff',
      JSON.stringify({ expression: 'sin(x^2)', order: 1, evaluateAt: 1 }),
      caps,
    );
    const symData = symRes.result as {
      latex: string;
      numericCheck: { derivValue: number };
    };
    expect(symData.latex).toContain('\\cos');
    expect(symData.numericCheck.derivValue).toBeCloseTo(2 * Math.cos(1), 5);

    // 2. Atomic domain solver (linear-algebra SVD + CLT)
    const svdTool = await executeAgentTool(
      'math_solve_domain',
      JSON.stringify({
        solver: 'linear-algebra',
        config: {
          dimension: 2,
          matrix: [
            [4, 0, 0],
            [0, 2, 0],
            [0, 0, 1],
          ],
        },
      }),
      caps,
    );
    expect(
      (svdTool.result as { svd2d: { sigma1: number; sigma2: number } }).svd2d
        .sigma1,
    ).toBeCloseTo(4, 4);

    // 3. Atomic formula interpreter
    const interpTool = await executeAgentTool(
      'math_interpret_formula',
      JSON.stringify({
        expressions: ['a * sin(k * x)', 'A = [[1.2, -0.78], [0.78, 1.2]]'],
        params: { a: 2, k: 3 },
      }),
      caps,
    );
    const interpData = interpTool.result as {
      freeParameters: string[];
      items: Array<{ ok: boolean; output: string }>;
    };
    expect(interpData.freeParameters).toEqual(['a', 'k']);
    expect(interpData.items[1]?.output).toContain('+0.78i');
    expect(interpData.items[1]?.output).toContain('-0.78i');

    // 4. Composite multi-step workflow: symbolic_diff -> compose_formula_scene -> generate_python
    const wfRes = await executeAgentTool(
      'math_run_workflow',
      JSON.stringify({
        openWorkspace: false,
        steps: [
          {
            op: 'symbolic_diff',
            args: { expression: 'exp(-x^2)', order: 1 },
          },
          {
            op: 'compose_formula_scene',
            args: {
              title: '高斯函数与导数流水线实验',
              expressions: ['a * exp(-x^2)', 'd/dx (a * exp(-x^2))'],
              params: { a: 1.5 },
            },
          },
          {
            op: 'generate_python',
            args: { writeToExperiment: true },
          },
        ],
      }),
      caps,
    );
    const wfData = wfRes.result as {
      experimentId: string;
      steps: Array<{ op: string }>;
    };
    expect(wfData.steps.length).toBe(3);
    expect(wfData.experimentId).toBeTruthy();

    // 5. Vault management & experiment inspection
    const getRes = await executeAgentTool(
      'math_studio_get_experiment',
      JSON.stringify({ experimentId: wfData.experimentId }),
      caps,
    );
    expect(
      (getRes.result as { experiment: { title: string } }).experiment.title,
    ).toBe('高斯函数与导数流水线实验');

    const manageRes = await executeAgentTool(
      'math_studio_manage_vault',
      JSON.stringify({ action: 'create_folder', name: 'Agent 组合专题' }),
      caps,
    );
    expect((manageRes.result as { folder: { name: string } }).folder.name).toBe(
      'Agent 组合专题',
    );

    // 6. Seamind Cat Agent Math quick actions & #math context chip
    const catUi = getCatQuickActionsForWorkspace({
      targetWorkspace: 'math',
      targetSubView: 'default',
      primaryWorkspace: 'math',
      secondaryWorkspace: null,
      visibleWorkspaces: ['math'],
      splitActive: false,
    });
    expect(catUi.actions.length).toBe(4);
    expect(catUi.contextChips.some((c) => c.token === '#math')).toBe(true);

    // 7. Rust allowlist & MAX_AGENT_TOOLS sync guard
    const rustLib = fs.readFileSync(
      path.resolve(__dirname, '../src-tauri/src/lib.rs'),
      'utf-8',
    );
    const maxMatch = rustLib.match(
      /const MAX_AGENT_TOOLS:\s*usize\s*=\s*(\d+);/,
    );
    expect(Number(maxMatch?.[1] ?? 0)).toBeGreaterThanOrEqual(
      agentToolCatalog.length,
    );
    for (const tool of agentToolCatalog) {
      expect(rustLib).toContain(`"${tool.name}"`);
    }
  });

  it('traces metacognitive step-through processes for matrix multiplication, integrals, Taylor series, and Gaussian elimination, and exposes math_create_step_process', async () => {
    // 1. Matrix Multiplication A * B: [[1,2],[3,4]] * [[2,0],[1,3]] = [[4,6],[10,12]]
    const mmTrace = runMathProcess(createDefaultMathProcessConfig());
    expect(mmTrace.kind).toBe('matrix-multiply');
    expect(mmTrace.phases.length).toBe(5);
    expect(mmTrace.steps.length).toBeGreaterThanOrEqual(8);

    // Step 1 applies right factor B (I -> B)
    const stepB = mmTrace.steps[1]!;
    expect(stepB.supportsMorph).toBe(true);
    expect(stepB.geometry.kind).toBe('matrix-3d');
    if (stepB.geometry.kind === 'matrix-3d') {
      expect(stepB.geometry.toMatrix[0][0]).toBe(2);
      expect(stepB.geometry.toMatrix[1][1]).toBe(3);
      // Auto-Fit extent must fit (1,1) -> (10,22) so nothing clips
      expect(stepB.geometry.autoFitExtent).toBeGreaterThanOrEqual(24);
    }

    // Step 2 applies left factor A onto B (B -> AB) keeping B as ghost
    const stepAB = mmTrace.steps[2]!;
    expect(stepAB.supportsMorph).toBe(true);
    expect(stepAB.guess?.expectedNumber).toBeCloseTo(-12, 4);
    if (stepAB.geometry.kind === 'matrix-3d') {
      expect(stepAB.geometry.ghostMatrix?.[0][0]).toBe(2);
      expect(stepAB.geometry.toMatrix[0][0]).toBe(4);
      expect(stepAB.geometry.toMatrix[0][1]).toBe(6);
      expect(stepAB.geometry.toMatrix[1][0]).toBe(10);
      expect(stepAB.geometry.toMatrix[1][1]).toBe(12);
    }

    // Final step compares B * A = [[2,4],[10,14]]
    const finalMm = mmTrace.steps[mmTrace.steps.length - 1]!;
    if (finalMm.algebra.kind === 'matrix-multiply') {
      expect(finalMm.algebra.detA).toBeCloseTo(-2, 5);
      expect(finalMm.algebra.detB).toBeCloseTo(6, 5);
      expect(finalMm.algebra.detAB).toBeCloseTo(-12, 5);
      expect(finalMm.algebra.compareBA?.[0][0]).toBe(2);
      expect(finalMm.algebra.compareBA?.[0][1]).toBe(4);
      expect(finalMm.algebra.compareBA?.[1][0]).toBe(10);
      expect(finalMm.algebra.compareBA?.[1][1]).toBe(14);
    }

    // 2. Definite Integral 4-stage micro-element trace
    const intTrace = runMathProcess({
      ...createDefaultMathProcessConfig(),
      kind: 'integral-process',
      integralProcess: {
        expression: 'x^2',
        a: 0,
        b: 3,
        subintervals: 4,
        method: 'midpoint',
      },
    });
    expect(intTrace.phases.length).toBe(4);
    const lastInt = intTrace.steps[intTrace.steps.length - 1]!;
    if (lastInt.algebra.kind === 'integral-process') {
      expect(lastInt.algebra.exactIntegral).toBeCloseTo(9, 3);
      expect(lastInt.algebra.error).toBeLessThan(0.01);
    }

    // 3. Taylor Expansion trace: sin(x) error shrinks from order 1 to order 7
    const taylorTrace = runMathProcess({
      ...createDefaultMathProcessConfig(),
      kind: 'taylor-expansion',
      taylorExpansion: {
        expression: 'sin(x)',
        center: 0,
        maxOrder: 7,
        xMin: -3,
        xMax: 3,
      },
    });
    expect(taylorTrace.steps.length).toBeGreaterThanOrEqual(4);
    const firstT = taylorTrace.steps[0]!;
    const lastT = taylorTrace.steps[taylorTrace.steps.length - 1]!;
    if (
      firstT.algebra.kind === 'taylor-expansion' &&
      lastT.algebra.kind === 'taylor-expansion'
    ) {
      expect(lastT.algebra.maxError).toBeLessThan(firstT.algebra.maxError);
    }

    // 4. Gaussian Elimination trace: 2x+y=5, x-y=1 -> x=2, y=1 with invariant intersection
    const gaussTrace = runMathProcess({
      ...createDefaultMathProcessConfig(),
      kind: 'gaussian-elimination',
    });
    const lastGauss = gaussTrace.steps[gaussTrace.steps.length - 1]!;
    if (lastGauss.algebra.kind === 'gaussian-elimination') {
      expect(lastGauss.algebra.solution?.[0]).toBeCloseTo(2, 5);
      expect(lastGauss.algebra.solution?.[1]).toBeCloseTo(1, 5);
    }
    if (lastGauss.geometry.kind === 'gauss-2d') {
      expect(lastGauss.geometry.intersection?.x).toBeCloseTo(2, 5);
      expect(lastGauss.geometry.intersection?.y).toBeCloseTo(1, 5);
    }

    // 5. Agent tool math_create_step_process returns exact non-hallucinated matrices & dets
    const caps = createFallbackTerminalCapabilities();
    const procRes = await executeAgentTool(
      'math_create_step_process',
      JSON.stringify({
        title: 'Agent 矩阵乘法分步推演',
        kind: 'matrix-multiply',
        matrixMultiply: {
          dimension: 2,
          matrixA: [
            [1, 2],
            [3, 4],
          ],
          matrixB: [
            [2, 0],
            [1, 3],
          ],
          showCommutativeCompare: true,
        },
        openWorkspace: false,
      }),
      caps,
    );
    const procData = procRes.result as {
      experimentId: string;
      totalSteps: number;
      exact: {
        productAB: number[][];
        productBA: number[][];
        detA: number;
        detB: number;
        detAB: number;
        commutes: boolean;
      };
    };
    expect(procData.experimentId).toBeTruthy();
    expect(procData.totalSteps).toBeGreaterThanOrEqual(8);
    expect(procData.exact.productAB).toEqual([
      [4, 6],
      [10, 12],
    ]);
    expect(procData.exact.productBA).toEqual([
      [2, 4],
      [10, 14],
    ]);
    expect(procData.exact.detA).toBe(-2);
    expect(procData.exact.detB).toBe(6);
    expect(procData.exact.detAB).toBe(-12);
    expect(procData.exact.commutes).toBe(false);
  });

  it('aligns with institutional engines: Bytecode VM, QUADPACK G7-K15, Jacobi 3x3 orthogonal eigen, symbolic Taylor CAS, SVD step-through, 3x3 Gauss 3D planes & process Python codegen', async () => {
    // 1. Bytecode Stack VM with constant folding & zero-GC Float64Array grid sweep
    const prog = compileToBytecode('2 * sin(pi / 2) + x^2 - y', ['x', 'y']);
    expect(prog.opcodes.length).toBeGreaterThan(0);
    const gridOut = evaluateBytecodeGrid2D('x^2 + y^2', [0, 1, 2], [0, 3]);
    // (0,0)=0, (1,0)=1, (2,0)=4, (0,3)=9, (1,3)=10, (2,3)=13
    expect(Array.from(gridOut)).toEqual([0, 1, 4, 9, 10, 13]);

    // 2. QUADPACK Adaptive 15-Point Gauss-Kronrod Quadrature
    // ∫_0^pi sin(5x)^2 dx = pi / 2
    const gkVal = gaussKronrod15(
      (x) => Math.pow(Math.sin(5 * x), 2),
      0,
      Math.PI,
      1e-10,
      12,
    );
    expect(gkVal).toBeCloseTo(Math.PI / 2, 9);

    // 3. Symmetric 3x3 Jacobi eigensolver handles repeated roots with orthogonal eigenvectors
    const sym3 = solveLinearAlgebra({
      ...createDefaultLinearAlgebraConfig(),
      dimension: 3,
      matrix: [
        [2, 1, 0],
        [1, 2, 0],
        [0, 0, 1],
      ],
    });
    const v0 = sym3.eigen[0]!.vector!;
    const v1 = sym3.eigen[1]!.vector!;
    const v2 = sym3.eigen[2]!.vector!;
    const dot01 = v0[0] * v1[0] + v0[1] * v1[1] + v0[2] * v1[2];
    const dot02 = v0[0] * v2[0] + v0[1] * v2[1] + v0[2] * v2[2];
    expect(Math.abs(dot01)).toBeLessThan(1e-10);
    expect(Math.abs(dot02)).toBeLessThan(1e-10);

    // 4. Exact AST Symbolic CAS Differentiation up to order 7 for sin(x)
    const chain = symbolicDifferentiateNth('sin(x)', 'x', 7);
    expect(chain.ok).toBe(true);
    expect(chain.chain.length).toBe(8);
    expect(chain.chain[7]!.evaluate({ x: 0 })).toBeCloseTo(-1, 12);
    expect(chain.chain[6]!.evaluate({ x: 0 })).toBeCloseTo(0, 12);

    // 5. SVD Decomposition 4-stage Step-Through + math_create_step_process({ kind: 'svd-decompose' })
    const svdTrace = runMathProcess({
      ...createDefaultMathProcessConfig(),
      kind: 'svd-decompose',
      svdDecompose: {
        matrix: [
          [3, 0, 0],
          [0, 1.5, 0],
          [0, 0, 1],
        ],
      },
    });
    expect(svdTrace.phases.length).toBe(4);
    expect(svdTrace.steps[2]?.guess?.expectedNumber).toBeCloseTo(4.5, 4);
    if (svdTrace.steps[3]?.geometry.kind === 'matrix-3d') {
      expect(svdTrace.steps[3].geometry.showUnitCircle).toBe(true);
    }

    const caps = createFallbackTerminalCapabilities();
    const svdTool = await executeAgentTool(
      'math_create_step_process',
      JSON.stringify({
        kind: 'svd-decompose',
        svdDecompose: {
          matrix: [
            [1.9, 0.9],
            [0.3, 0.85],
          ],
        },
        openWorkspace: false,
      }),
      caps,
    );
    const svdExact = (
      svdTool.result as {
        exact: { sigma: [number, number]; detA: number };
      }
    ).exact;
    expect(svdExact.sigma[0]).toBeGreaterThan(svdExact.sigma[1]);
    expect(svdExact.sigma[0] * svdExact.sigma[1]).toBeCloseTo(
      Math.abs(svdExact.detA),
      4,
    );

    // 6. 3x3 Gaussian Elimination emits true 3D intersecting planes (gauss-3d)
    const gauss3d = runMathProcess({
      ...createDefaultMathProcessConfig(),
      kind: 'gaussian-elimination',
      gaussianElimination: {
        dimension: 3,
        augmented: [
          [1, 1, 1, 6],
          [0, 2, 5, -4],
          [2, 5, -1, 27],
        ],
      },
    });
    const lastG3 = gauss3d.steps[gauss3d.steps.length - 1]!;
    expect(lastG3.geometry.kind).toBe('gauss-3d');
    if (lastG3.geometry.kind === 'gauss-3d') {
      expect(lastG3.geometry.planes.length).toBe(3);
      expect(lastG3.geometry.intersection?.[0]).toBeCloseTo(5, 4);
      expect(lastG3.geometry.intersection?.[1]).toBeCloseTo(3, 4);
      expect(lastG3.geometry.intersection?.[2]).toBeCloseTo(-2, 4);
    }

    // 7. Process-mode Python codegen emits synced NumPy/SVD scripts
    const vault = loadMathStudioVault();
    const mmDoc = vault.experiments.find((e) => e.id === 'me-proc-matrix-mul')!;
    const svdDoc = vault.experiments.find((e) => e.id === 'me-proc-svd')!;
    expect(generatePythonCodeForExperiment(mmDoc)).toContain('C_ab = A @ B');
    expect(generatePythonCodeForExperiment(svdDoc)).toContain('np.linalg.svd');
  });

  it('implements MathBox-inspired Phase 1-2 scene graph: smart π/log ticks, 11-kind unified evaluator, RK4 ODE wake, pairwise intersections & magnetic curve probe', () => {
    // 1. Smart Ticks (decimal, rational π multiples, log10)
    const lin = generateLinearTicks({ min: -5, max: 5, targetCount: 10 });
    expect(lin.length).toBeGreaterThanOrEqual(5);
    expect(lin).toContain(0);
    expect(formatPiMultiple(0)).toBe('0');
    expect(formatPiMultiple(Math.PI / 2)).toBe('π/2');
    expect(formatPiMultiple(Math.PI)).toBe('π');
    expect(formatPiMultiple(-1.5 * Math.PI)).toBe('-3π/2');
    expect(formatPiMultiple(2 * Math.PI)).toBe('2π');

    const piTicks = generateFormattedAxisTicks({
      min: -Math.PI,
      max: Math.PI,
      tickUnit: 'pi',
      targetCount: 6,
      includeZero: true,
    });
    expect(piTicks.some((t) => t.label === 'π/2' || t.label === 'π')).toBe(
      true,
    );

    const logTicks = generateFormattedAxisTicks({
      min: 0.1,
      max: 1000,
      tickUnit: 'log',
    });
    expect(logTicks.map((t) => t.value)).toEqual([0.1, 1, 10, 100, 1000]);

    // 2. Lossless legacy expression migration
    const migExp = migrateLegacyExpressionToSceneObject(
      { id: 'f1', raw: 'y = sin(a * x)', color: '#3b82f6', visible: true },
      0,
    );
    expect(migExp.kind).toBe('explicit-2d');
    const migPolar = migrateLegacyExpressionToSceneObject(
      { id: 'f2', raw: 'r = 1 + cos(theta)', color: '#10b981', visible: true },
      1,
    );
    expect(migPolar.kind).toBe('polar-2d');
    const migImp = migrateLegacyExpressionToSceneObject(
      { id: 'f3', raw: 'x^2 + y^2 = 4', color: '#f59e0b', visible: true },
      2,
    );
    expect(migImp.kind).toBe('implicit-2d');

    // 3. Mixed 2D scene evaluation: explicit + derivative + QUADPACK integral + implicit + polar + inequality + vector + matrix + pairwise intersections
    const sinObj = createSceneObjectByKind('explicit-2d', 0);
    sinObj.id = 'obj-sin';
    sinObj.raw = 'y = sin(a * x)';
    sinObj.style.showDerivative = true;
    sinObj.style.showIntegral = true;
    sinObj.style.integralA = 0;
    sinObj.style.integralB = Math.PI;
    sinObj.style.showKeyPoints = true;

    const lineObj = createSceneObjectByKind('explicit-2d', 1);
    lineObj.id = 'obj-line';
    lineObj.raw = 'y = 0.5 * x';

    const circleObj = createSceneObjectByKind('implicit-2d', 2);
    circleObj.id = 'obj-circle';
    circleObj.raw = 'x^2 + y^2 = 4';

    const cardioidObj = createSceneObjectByKind('polar-2d', 3);
    cardioidObj.id = 'obj-polar';
    cardioidObj.raw = 'r = 1 + cos(theta)';

    const ineqObj = createSceneObjectByKind('inequality-2d', 4);
    ineqObj.id = 'obj-ineq';
    ineqObj.raw = 'y <= 1 - 0.25 * x^2';

    const vecObj = createSceneObjectByKind('vector', 5);
    vecObj.id = 'obj-vec';

    const matObj = createSceneObjectByKind('matrix-transform', 6);
    matObj.id = 'obj-mat';

    const view2d = createDefaultCoordinateView();
    const scene2d = evaluateMathScene(
      [sinObj, lineObj, circleObj, cardioidObj, ineqObj, vecObj, matObj],
      [{ name: 'a', value: 1, min: 0.2, max: 4, step: 0.1 }],
      view2d,
    );
    expect(scene2d.is3d).toBe(false);
    expect(scene2d.items.every((it) => it.ok)).toBe(true);

    const evalSin = scene2d.items.find((it) => it.object.id === 'obj-sin')!;
    expect(evalSin.strips && evalSin.strips.length > 0).toBe(true);
    expect(evalSin.derivativeStrip).toBeDefined();
    expect(evalSin.fillTriangles && evalSin.fillTriangles.length > 0).toBe(
      true,
    );
    expect(evalSin.readout).toContain('2'); // ∫_0^π sin(x) dx = 2
    expect(evalSin.keyPoints.some((kp) => kp.kind === 'root')).toBe(true);
    expect(evalSin.keyPoints.some((kp) => kp.kind === 'extrema')).toBe(true);

    const evalCircle = scene2d.items.find(
      (it) => it.object.id === 'obj-circle',
    )!;
    expect(evalCircle.segments && evalCircle.segments.length).toBeGreaterThan(
      24,
    );

    const evalPolar = scene2d.items.find((it) => it.object.id === 'obj-polar')!;
    expect(evalPolar.strips?.[0]?.points.length).toBeGreaterThan(100);
    expect(evalPolar.strips?.[0]?.polarDomain).toBe(false);

    // When view.space === 'polar', polar-2d emits raw (theta, r, 0) for GPU continuous bend!
    const scenePolar = evaluateMathScene(
      [cardioidObj],
      [],
      createDefaultCoordinateView('polar'),
    );
    expect(scenePolar.items[0]?.strips?.[0]?.polarDomain).toBe(true);

    const evalIneq = scene2d.items.find((it) => it.object.id === 'obj-ineq')!;
    expect(
      evalIneq.fillTriangles && evalIneq.fillTriangles.length,
    ).toBeGreaterThan(0);

    // Pairwise intersections between sin(x) and 0.5x include origin (0,0) and ±1.8955
    expect(scene2d.intersections.length).toBeGreaterThanOrEqual(3);
    expect(
      scene2d.intersections.some(
        (ix) =>
          Math.abs(ix.x - 1.8955) < 0.03 && Math.abs(ix.y - 0.9477) < 0.03,
      ),
    ).toBe(true);

    // 4. Magnetic Curve Probe: snaps to intersection & computes derivative slope f'(x)
    const snapHit = evaluateSceneProbe(scene2d, 1.88, 0.94, 0.25);
    expect(snapHit).not.toBeNull();
    expect(snapHit?.snappedKeyPoint?.kind).toBe('intersection');

    const curveHit = evaluateSceneProbe(
      scene2d,
      0.5,
      Math.sin(0.5) + 0.02,
      0.12,
    );
    expect(curveHit).not.toBeNull();
    expect(curveHit?.slope).toBeCloseTo(Math.cos(0.5), 2);

    // 5. 3D Lorenz RK4 ODE system + 3D surface + 3D parametric helix evaluation
    const odeObj = createSceneObjectByKind('ode-system', 0);
    odeObj.id = 'obj-lorenz';
    const surfObj = createSceneObjectByKind('surface-3d', 1);
    surfObj.id = 'obj-surf';
    const helixObj = createSceneObjectByKind('parametric-curve', 2);
    helixObj.id = 'obj-helix';
    helixObj.raw = 'r(t) = (2 * cos(t), 2 * sin(t), 0.16 * t)';
    const scene3d = evaluateMathScene([odeObj, surfObj, helixObj], [], {
      ...createDefaultCoordinateView(),
      space: 'cartesian-3d',
    });
    expect(scene3d.is3d).toBe(true);
    const evalOde = scene3d.items[0]!;
    expect(evalOde.ok).toBe(true);
    const trail = evalOde.strips?.[0];
    expect(trail && trail.points.length).toBeGreaterThan(300);
    expect(trail?.alphas && trail.alphas.length).toBeGreaterThan(100);
    expect(trail!.alphas![trail!.alphas!.length - 1]!).toBeGreaterThan(
      trail!.alphas![0]!,
    );
    expect(scene3d.items[1]?.surface?.positions.length).toBeGreaterThan(100);
    expect(scene3d.items[2]?.ok).toBe(true);
    expect(scene3d.items[2]?.strips?.[0]?.points.length).toBeGreaterThan(100);
  });

  it('implements MathBox-inspired Phase 3 StoryDeck director, K-factor Matrix Chain, Agent dynamic synthesis & ManimCE export', async () => {
    // 1. Built-in StoryDeck templates & cross-slide track accumulation
    const polarDeck = createBuiltinStoryDeck('polar-bend-story');
    expect(polarDeck.slides.length).toBeGreaterThanOrEqual(3);
    const frame0 = evaluateStoryDeckAt(polarDeck, 0, 1);
    expect(frame0.effectiveView.bend).toBeCloseTo(0, 3);
    const bendSlideIdx = polarDeck.slides.findIndex((s) =>
      s.tracks.some((t) => t.target === 'view:bend' && t.to > t.from),
    );
    expect(bendSlideIdx).toBeGreaterThan(0);
    const frameBendMid = evaluateStoryDeckAt(polarDeck, bendSlideIdx, 0.5);
    expect(frameBendMid.effectiveView.bend).toBeGreaterThan(0.2);
    expect(frameBendMid.effectiveView.bend).toBeLessThan(0.8);
    const frameBendEnd = evaluateStoryDeckAt(polarDeck, bendSlideIdx, 1);
    expect(frameBendEnd.effectiveView.bend).toBeCloseTo(1, 3);

    // Subsequent slide inherits accumulated bend=1 state
    if (bendSlideIdx + 1 < polarDeck.slides.length) {
      const frameNext = evaluateStoryDeckAt(polarDeck, bendSlideIdx + 1, 0);
      expect(frameNext.effectiveView.bend).toBeCloseTo(1, 3);
    }

    // Other two builtin StoryDeck starters evaluate cleanly
    const fourierDeck = createBuiltinStoryDeck('fourier-square-story');
    const lorenzDeck = createBuiltinStoryDeck('lorenz-butterfly-story');
    expect(
      evaluateStoryDeckAt(fourierDeck, 1, 0.5).evaluatedScene.items.length,
    ).toBeGreaterThan(0);
    expect(evaluateStoryDeckAt(lorenzDeck, 1, 1).evaluatedScene.is3d).toBe(
      true,
    );

    // Compose StoryDeck directly from arbitrary objects
    const customObj = createSceneObjectByKind('explicit-2d', 0);
    const composed = composeStoryDeckFromScene(
      '自定义推演',
      [customObj],
      createDefaultCoordinateView(),
      [{ name: 'a', value: 1, min: 0.5, max: 3, step: 0.1 }],
    );
    expect(composed.slides.length).toBeGreaterThanOrEqual(2);
    expect(
      evaluateStoryDeckAt(composed, 0, 1).evaluatedScene.items.length,
    ).toBe(1);

    // 2. Arbitrary K-factor Matrix Chain Tracer: exact cumulative products & det product identity
    const chainCfg = createDefaultMatrixChainConfig();
    const chainTrace = traceMatrixChain(chainCfg);
    expect(chainTrace.kind).toBe('matrix-chain');
    expect(chainTrace.phases.length).toBeGreaterThanOrEqual(4);
    expect(chainTrace.steps.length).toBeGreaterThanOrEqual(5);
    // Final product step must satisfy det(P_K) = det(M_1) * det(M_2) * det(M_3)
    const detM1 = 0.71 * 0.71 - -0.71 * 0.71;
    const detM2 = 2.0 * 0.8;
    const detM3 = 1 * 1;
    const expectedDetProd = detM1 * detM2 * detM3;
    const finalStep = chainTrace.steps.find(
      (s) => s.algebra.kind === 'matrix-multiply' && s.phaseId === 'chain-3',
    );
    expect(finalStep).toBeDefined();
    if (finalStep?.algebra.kind === 'matrix-multiply') {
      expect(finalStep.algebra.detAB).toBeCloseTo(expectedDetProd, 3);
    }

    // 3. Agent dynamic synthesis via whitelisted math_create_step_process (story-deck + matrix-chain)
    const caps = createFallbackTerminalCapabilities();
    const storyRes = await executeAgentTool(
      'math_create_step_process',
      JSON.stringify({
        title: 'Agent 动态合成：极坐标空间弯曲',
        kind: 'story-deck',
        storyDeck: {
          title: '极坐标空间弯曲',
          view: { space: 'polar', bend: 0, tickUnit: 'pi' },
          params: [{ name: 'k', value: 3, min: 1, max: 6, step: 1 }],
          objects: [
            {
              id: 'rose',
              kind: 'polar-2d',
              label: '玫瑰线',
              raw: 'r = 2 * cos(k * theta)',
            },
          ],
          slides: [
            {
              phaseLabel: '步骤 1',
              title: '直角坐标展开',
              narration: '先在笛卡尔坐标下观察 r(θ) 波形。',
              formulaLatex: 'r(\\theta) = 2\\cos(k\\theta)',
              visibleObjectIds: ['rose'],
              tracks: [],
            },
            {
              phaseLabel: '步骤 2',
              title: '连续弯曲为极坐标',
              narration: '将 Bend 从 0 连续插值到 1，波形自然卷曲为玫瑰线。',
              formulaLatex: 'x = r\\cos\\theta,\\; y = r\\sin\\theta',
              visibleObjectIds: ['rose'],
              tracks: [
                { target: 'view:bend', from: 0, to: 1, ease: 'cubicInOut' },
              ],
            },
          ],
        },
        openWorkspace: false,
      }),
      caps,
    );
    const storyData = storyRes.result as {
      experimentId: string;
      kind: string;
      slideCount: number;
      objectCount: number;
    };
    expect(storyData.experimentId).toBeTruthy();
    expect(storyData.kind).toBe('story-deck');
    expect(storyData.slideCount).toBe(2);
    expect(storyData.objectCount).toBe(1);

    const chainToolRes = await executeAgentTool(
      'math_create_step_process',
      JSON.stringify({
        title: 'Agent 3 因子矩阵链',
        kind: 'matrix-chain',
        matrixChain: {
          dimension: 2,
          showReverseCompare: true,
          factors: [
            {
              label: 'M1',
              matrix: [
                [2, 0],
                [0, 1],
              ],
            },
            {
              label: 'M2',
              matrix: [
                [1, 1],
                [0, 1],
              ],
            },
            {
              label: 'M3',
              matrix: [
                [0, -1],
                [1, 0],
              ],
            },
          ],
        },
        openWorkspace: false,
      }),
      caps,
    );
    const chainExact = (
      chainToolRes.result as {
        exact: {
          factorCount: number;
          finalDet: number;
          finalMatrix: number[][];
        };
      }
    ).exact;
    expect(chainExact.factorCount).toBe(3);
    expect(chainExact.finalDet).toBeCloseTo(2, 5);
    // M3 * M2 * M1 = [[0,-1],[1,0]] * [[1,1],[0,1]] * [[2,0],[0,1]] = [[0,-1],[2,1]]
    expect(chainExact.finalMatrix).toEqual([
      [0, -1],
      [2, 1],
    ]);

    // 4. Unified Python & ManimCE script export
    const pyScene = generatePythonForSceneObjects(
      '洛伦兹吸引子',
      lorenzDeck.objects,
      lorenzDeck.view,
      lorenzDeck.params,
    );
    expect(pyScene).toContain('import numpy as np');
    expect(pyScene).toContain('def ode_0');

    const manimCode = generateManimCeScript(
      '极坐标弯曲动画',
      polarDeck.objects,
      polarDeck.view,
      polarDeck,
    );
    expect(manimCode).toContain('from manim import *');
    expect(manimCode).toContain('class SeamindMathScene');
    expect(manimCode).toContain('self.play(');
  });

  it('evaluates Desmos scientific calculator postfix operators and statistical/combinatorial functions', () => {
    expect(compileMathExpression('5!', [])({})).toBeCloseTo(120, 8);
    expect(compileMathExpression('0.5!', [])({})).toBeCloseTo(
      Math.sqrt(Math.PI) / 2,
      6,
    );
    expect(compileMathExpression('200 * 15%', [])({})).toBeCloseTo(30, 8);
    expect(compileMathExpression('sin(30°) + cos(60°)', [])({})).toBeCloseTo(
      1,
      8,
    );
    expect(compileMathExpression('nthroot(3, -27)', [])({})).toBeCloseTo(-3, 8);
    expect(compileMathExpression('nPr(5, 2)', [])({})).toBeCloseTo(20, 8);
    expect(compileMathExpression('nCr(10, 3)', [])({})).toBeCloseTo(120, 8);
    expect(compileMathExpression('mean(2, 4, 6, 8)', [])({})).toBeCloseTo(5, 8);
    expect(compileMathExpression('stdev(2, 4, 6)', [])({})).toBeCloseTo(2, 8);
    expect(compileMathExpression('stdevp(2, 4, 6)', [])({})).toBeCloseTo(
      Math.sqrt(8 / 3),
      8,
    );

    // Constant scalar expression exposes exact scalarValue for `ans` key
    const view = createDefaultCoordinateView('cartesian-2d');
    const obj = createSceneObjectByKind('explicit-2d', 0, {
      raw: 'sin(30°) + nCr(5, 2)',
    });
    const scene = evaluateMathScene([obj], [], view);
    expect(scene.items[0]!.ok).toBe(true);
    expect(scene.items[0]!.scalarValue).toBeCloseTo(10.5, 6);
    expect(scene.items[0]!.readout).toContain('10.5');
    // Built-in scientific functions must not spawn bogus free parameters
    expect(
      extractFreeParameters(['nPr(5, 2) + mean(1, 2, 3) + nthroot(3, x)']),
    ).toEqual([]);
  });

  it('evaluates arbitrary-dimension Desmos matrix calculator definitions, algebra, rref, det, trace, inverse, and transpose', () => {
    const parsed = parseNamedMatrixDef('A = [[781, 4], [4, 9]]');
    expect(parsed).toEqual({
      name: 'A',
      cells: [
        ['781', '4'],
        ['4', '9'],
      ],
    });

    const resized = resizeMatrixCells(parsed!.cells, 3, 2);
    expect(resized).toEqual([
      ['781', '4'],
      ['4', '9'],
      ['0', '0'],
    ]);
    expect(serializeNamedMatrixDef('B', resized)).toBe(
      'B = [[781, 4], [4, 9], [0, 0]]',
    );

    const env = {
      A: [
        [2, 1],
        [5, 3],
      ],
      B: [
        [1, 2, 3],
        [0, 1, 4],
      ],
    };

    expect(matDet(env.A)).toBeCloseTo(1, 8);
    expect(matTrace(env.A)).toBeCloseTo(5, 8);
    expect(matInverse(env.A)).toEqual([
      [3, -1],
      [-5, 2],
    ]);

    const prod = evaluateMatrixExpression('A * B', env);
    expect(prod).toEqual({
      kind: 'matrix',
      value: [
        [2, 5, 10],
        [5, 13, 27],
      ],
    });

    const invCheck = evaluateMatrixExpression('A * A^(-1)', env);
    expect(invCheck).toEqual({
      kind: 'matrix',
      value: [
        [1, 0],
        [0, 1],
      ],
    });

    const transRes = evaluateMatrixExpression('B^T', env);
    expect(transRes).toEqual({
      kind: 'matrix',
      value: [
        [1, 0],
        [2, 1],
        [3, 4],
      ],
    });

    const rrefRes = matRref([
      [1, 2, -1, -4],
      [2, 3, -1, -11],
      [-2, 0, -3, 22],
    ]);
    expect(rrefRes.rank).toBe(3);
    expect(rrefRes.rref).toEqual([
      [1, 0, 0, -8],
      [0, 1, 0, 1],
      [0, 0, 1, -2],
    ]);

    expect(evaluateMatrixExpression('det(A^2) + trace(A)', env)).toEqual({
      kind: 'scalar',
      value: 6,
    });

    // End-to-end integration inside Math Scene Graph (with right-aligned KaTeX result & 2D matrix visual)
    const view = createDefaultCoordinateView('cartesian-2d');
    const objA = createSceneObjectByKind('matrix-transform', 0, {
      raw: 'A = [[781, 4], [4, 9]]',
    });
    const objRef = createSceneObjectByKind('explicit-2d', 1, {
      raw: 'A',
    });
    const objDet = createSceneObjectByKind('explicit-2d', 2, {
      raw: 'det(A)',
    });
    const scene = evaluateMathScene([objA, objRef, objDet], [], view);
    expect(scene.items[0]!.ok).toBe(true);
    expect(scene.items[0]!.latex).toContain('A = \\begin{bmatrix}');
    expect(scene.items[1]!.ok).toBe(true);
    expect(scene.items[1]!.resultLatex).toContain('781 & 4');
    expect(scene.items[1]!.matrixResult).toBeDefined();
    expect(scene.items[2]!.ok).toBe(true);
    expect(scene.items[2]!.scalarValue).toBeCloseTo(7013, 6);
    expect(scene.items[2]!.resultLatex).toBe('= 7013');
    // Matrix definitions and A^T references must not create bogus scalar sliders
    expect(
      extractFreeParameters(['A = [[781, 4], [4, 9]]', 'A^T + det(A)']),
    ).toEqual([]);
  });

  it('cascades GeoGebra 1-2-5 adaptive grid steps with 5 minor subdivisions and resamples curves dynamically on deep zoom', () => {
    // 1. GeoGebra zoom cascade across 4 orders of magnitude (matching 1 -> 0.2 -> 0.02 -> 0.002)
    expect(pickGeoGebraMajorStep(20, 1100, 72)).toBeCloseTo(1, 10);
    expect(pickGeoGebraMajorStep(3.2, 1100, 72)).toBeCloseTo(0.2, 10);
    expect(pickGeoGebraMajorStep(0.32, 1100, 72)).toBeCloseTo(0.02, 10);
    expect(pickGeoGebraMajorStep(0.032, 1100, 72)).toBeCloseTo(0.002, 10);
    expect(pickGeoGebraMajorStep(160, 1100, 72)).toBeCloseTo(10, 10);

    // 2. 5-subdivision minor grid & formatted ticks at deep 0.02 zoom
    const deepAxis = computeAdaptiveGridAxis({
      min: -0.22,
      max: 0.22,
      pixelSpan: 1100,
      tickUnit: 'decimal',
      targetMajorPx: 72,
    });
    expect(deepAxis.majorStep).toBeCloseTo(0.02, 10);
    expect(deepAxis.subdivisions).toBe(5);
    expect(deepAxis.minorStep).toBeCloseTo(0.004, 10);
    expect(deepAxis.majorTicks.some((t) => t.label === '0.02')).toBe(true);
    expect(deepAxis.majorTicks.some((t) => t.label === '-0.18')).toBe(true);
    expect(deepAxis.minorValues.length).toBeGreaterThan(60);
    expect(deepAxis.minorOpacityFactor).toBeGreaterThan(0.5);

    // 3. Viewport-adaptive explicit curve sampling across micro-zoom & far-pan windows
    const microStrips = sampleExplicitCurveForViewport(
      (x) => Math.sin(40 * x),
      -0.22,
      0.22,
      0.28,
      400,
    );
    expect(microStrips.length).toBe(1);
    // Adaptive midpoint refinement adds extra points on steep oscillations
    expect(microStrips[0]!.points.length / 3).toBeGreaterThan(400);

    const farPanStrips = sampleExplicitCurveForViewport(
      (x) => Math.cos(x),
      100,
      120,
      12,
      300,
    );
    expect(farPanStrips.length).toBe(1);
    expect(farPanStrips[0]!.points[0]).toBeCloseTo(100, 6);

    // 4. Viewport-adaptive implicit Marching Squares resampling on zoomed circle arc
    const arcSegs = sampleImplicitSegmentsForViewport(
      (x, y) => x * x + y * y - 1,
      0.95,
      1.05,
      -0.05,
      0.05,
      64,
    );
    expect(arcSegs.length / 6).toBeGreaterThan(30);

    // 5. Deep infinite GeoGebra zoom down to 1E-6 / 2E-7 / 1E-10 with E-notation labels
    const nanoAxis = computeAdaptiveGridAxis({
      min: -1.6e-6,
      max: 1.8e-6,
      pixelSpan: 1100,
      tickUnit: 'decimal',
      targetMajorPx: 72,
    });
    expect(nanoAxis.majorStep).toBeCloseTo(2e-7, 13);
    expect(nanoAxis.subdivisions).toBe(5);
    expect(nanoAxis.minorStep).toBeCloseTo(4e-8, 13);
    expect(nanoAxis.majorTicks.some((t) => t.label === '2E-7')).toBe(true);
    expect(nanoAxis.majorTicks.some((t) => t.label === '1E-6')).toBe(true);
    expect(nanoAxis.majorTicks.some((t) => t.label === '-1.6E-6')).toBe(true);

    const ultraNanoStep = pickGeoGebraMajorStep(3.2e-10, 1100, 72);
    expect(ultraNanoStep).toBeCloseTo(2e-11, 17);

    const nanoCurve = sampleExplicitCurveForViewport(
      (x) => Math.sin(x),
      -1.6e-6,
      1.8e-6,
      2.4e-6,
      300,
    );
    expect(nanoCurve.length).toBe(1);
    expect(nanoCurve[0]!.points.length / 3).toBeGreaterThanOrEqual(300);

    // 6. Spatial plane formats signed equation cleanly and enables origin-piercing normal by default
    const planeObj = createSceneObjectByKind('point-plane', 0, {
      pointPlaneData: {
        mode: 'plane',
        coords: [0, 0, 0],
        normal: [0.1, -1.4, 1.1],
        rhs: 12,
      },
    });
    const planeScene = evaluateMathScene(
      [planeObj],
      [],
      createDefaultCoordinateView('cartesian-3d'),
    );
    expect(planeScene.items[0]!.latex).toBe('0.1x - 1.4y + 1.1z = 12');
    expect(planeScene.items[0]!.pointPlaneResolved?.showNormal).toBe(true);
    expect(planeScene.items[0]!.readout).toContain('距原点');

    // 7. 3x3 matrix defined via Desmos Matrix Calculator automatically switches scene to 3D and computes full 3D extent
    const mat3x3Obj = createSceneObjectByKind('matrix-transform', 0, {
      raw: 'A = [[1.56, -1.15, 4], [0.93, 2.04, 6], [7, 9, 5]]',
    });
    const mat3Scene = evaluateMathScene(
      [mat3x3Obj],
      [],
      createDefaultCoordinateView('cartesian-2d'),
    );
    expect(mat3Scene.is3d).toBe(true);
    expect(mat3Scene.items[0]!.matrixResult?.dimension).toBe(3);
    expect(mat3Scene.recommendedExtent).toBeGreaterThan(15);
  });

  it('persists Math Studio function favorites, supports CRUD, deep-clones objects, and avoids matrix symbol collisions on drag-drop instantiation', () => {
    resetMathFavoritesForTest();

    // 1. Starter favorites seed cleanly on first load
    const seeded = loadMathFavorites();
    expect(seeded.length).toBeGreaterThanOrEqual(5);
    expect(seeded.some((f) => f.kind === 'explicit-2d')).toBe(true);
    expect(seeded.some((f) => f.kind === 'matrix-transform')).toBe(true);

    // 2. Bookmark a parameterized curve and verify signature matching + deep-clone isolation
    const srcObj = createSceneObjectByKind('explicit-2d', 0, {
      id: 'mo-src-sinc',
      label: 'Sinc 采样核',
      raw: 'a * sin(k * x) / x',
      color: '#0ea5e9',
    });
    const saved = addMathFavorite({
      object: srcObj,
      latex: 'y = a\\frac{\\sin(kx)}{x}',
      title: 'Sinc 采样核',
      note: '信号处理理想低通冲激响应',
      params: [
        { name: 'a', value: 1.5, min: -4, max: 4, step: 0.1 },
        { name: 'k', value: 3, min: 0.5, max: 10, step: 0.1 },
      ],
    });
    expect(findMatchingMathFavorite(srcObj)?.id).toBe(saved.id);

    // Mutating original object must not mutate persisted favorite snapshot
    srcObj.raw = 'x';
    expect(loadMathFavorites()[0]!.object.raw).toBe('a * sin(k * x) / x');

    // 3. Rename & update note
    const renamed = updateMathFavorite(saved.id, {
      title: 'Sinc 低通核函数',
      note: '带宽参数 k 可调',
    });
    expect(renamed?.title).toBe('Sinc 低通核函数');
    expect(renamed?.note).toBe('带宽参数 k 可调');

    // 4. Quick-add raw expression automatically infers kind and pretty LaTeX
    const rawAdded = addMathFavoriteFromRaw({
      raw: 'z = sin(x) * cos(y)',
      title: '三维蛋托曲面',
    });
    expect(rawAdded.kind).toBe('surface-3d');
    expect(doesFavoriteRequire3d(rawAdded)).toBe(true);
    expect(rawAdded.latex).toContain('\\sin');

    // 5. Drag-drop instantiation generates fresh unique IDs and resolves named matrix A -> B collision
    const existingMatA = createSceneObjectByKind('matrix-transform', 0, {
      id: 'mo-existing-A',
      raw: 'A = [[1, 0], [0, 1]]',
    });
    const matFav = loadMathFavorites().find(
      (f) => f.kind === 'matrix-transform',
    )!;
    expect(doesFavoriteRequire3d(matFav)).toBe(true);

    const droppedMat = instantiateFavoriteObject(matFav, [existingMatA]);
    expect(droppedMat.id).not.toBe(matFav.object.id);
    expect(droppedMat.visible).toBe(true);
    expect(droppedMat.raw.startsWith('B = [[')).toBe(true);

    // Instantiating curve favorite evaluates cleanly in MathSceneEvaluator
    const droppedCurve = instantiateFavoriteObject(renamed!, [existingMatA]);
    const evalDropped = evaluateMathScene(
      [droppedCurve],
      renamed!.params ?? [],
      createDefaultCoordinateView('cartesian-2d'),
    );
    expect(evalDropped.items[0]!.ok).toBe(true);
    expect(evalDropped.items[0]!.strips?.length).toBeGreaterThan(0);

    // 6. Removing favorite updates storage
    expect(removeMathFavorite(saved.id)).toBe(true);
    expect(loadMathFavorites().some((f) => f.id === saved.id)).toBe(false);
  });
});
