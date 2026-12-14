import {
  createDefaultCalculusConfig,
  createDefaultFormulaExpressions,
  createDefaultFormulaParams,
  createDefaultGradient3dConfig,
  createDefaultGraphTheoryConfig,
  createDefaultLinearAlgebraConfig,
  createDefaultProbabilityConfig,
  createDefaultVectorField3dConfig,
  FORMULA_EXPRESSION_PALETTE,
  MATH_DOMAIN_BY_KIND,
  type CalculusConfig,
  type FormulaExpressionItem,
  type FormulaParameterItem,
  type Gradient3dConfig,
  type GraphTheoryConfig,
  type LinearAlgebraConfig,
  type MathDomainKind,
  type MathEngineMode,
  type MathExperimentDoc,
  type MathStudioMiddleTab,
  type ProbabilityConfig,
  type VectorField3dConfig,
} from '../../math/domain/math-studio-types';
import {
  createMathExperiment,
  createMathFolder,
  deleteMathExperiment,
  deleteMathFolder,
  dispatchOpenMathStudio,
  duplicateMathExperiment,
  loadMathStudioVault,
  moveMathExperiment,
  renameMathFolder,
  updateMathExperiment,
} from '../../math/persistence/math-studio-store';
import {
  evaluateFormulaStack,
  extractFreeParameters,
  interpretHighOrderFormula,
} from '../../math/solvers/formula-interpreter';
import {
  compileMathExpression,
  solveCalculus,
  solveCltSimulation,
  solveGradient3d,
  solveGraphTheory,
  solveLinearAlgebra,
  solveProbability,
  solveVectorField3d,
} from '../../math/solvers/math-solvers';
import { generatePythonCodeForExperiment } from '../../math/solvers/python-codegen';
import { symbolicDifferentiate } from '../../math/solvers/symbolic-math';
import {
  createDefaultMathProcessConfig,
  type MathProcessConfig,
  type MathProcessKind,
  type Matrix3x3,
} from '../../math/step-through/math-process-types';
import {
  createDefaultCoordinateView,
  createSceneObjectByKind,
  inferObjectKindFromRaw,
  migrateLegacyExpressionToSceneObject,
  type MathCoordSpace,
  type MathObjectKind,
  type MathSceneObject,
} from '../../math/scene-graph/math-scene-types';
import {
  composeStoryDeckFromScene,
  createBuiltinStoryDeck,
  type BuiltinStoryTemplateId,
} from '../../math/step-through/story-deck-runtime';
import type {
  MathStoryDeck,
  MathStorySlide,
  MathStoryTrack,
  MatrixChainFactor,
} from '../../math/step-through/story-deck-types';
import { createDefaultMatrixChainConfig } from '../../math/step-through/tracers/matrix-chain-tracer';
import { runMathProcess } from '../../math/step-through/run-math-process';
import {
  detMat,
  multiplyMat3,
} from '../../math/step-through/tracers/matrix-multiply-tracer';
import type { AgentToolResult, ToolHandler } from '../tool-api';
import type { AgentToolDescriptor } from '../types';
import { assertOnlyKeys, requireString, schema } from './parse';

const VALID_DOMAINS: readonly MathDomainKind[] = [
  'calculus',
  'linear-algebra',
  'gradient-3d',
  'probability',
  'graph-theory',
  'vector-field-3d',
];

const VALID_TABS: readonly MathStudioMiddleTab[] = [
  'process',
  'lab',
  'formula',
  'python',
];

const VALID_PROCESS_KINDS: readonly MathProcessKind[] = [
  'story-deck',
  'matrix-chain',
  'matrix-multiply',
  'svd-decompose',
  'integral-process',
  'taylor-expansion',
  'gaussian-elimination',
];

function isProcessKind(value: string): value is MathProcessKind {
  return (VALID_PROCESS_KINDS as readonly string[]).includes(value);
}

function isMathDomain(value: string): value is MathDomainKind {
  return (VALID_DOMAINS as readonly string[]).includes(value);
}

function isMiddleTab(value: string): value is MathStudioMiddleTab {
  return (VALID_TABS as readonly string[]).includes(value);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

function sanitizeMatrix3x3(
  raw: unknown,
): LinearAlgebraConfig['matrix'] | undefined {
  if (!Array.isArray(raw) || raw.length < 2) return undefined;
  const rows: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let r = 0; r < Math.min(3, raw.length); r += 1) {
    const row = raw[r];
    if (!Array.isArray(row)) continue;
    for (let c = 0; c < Math.min(3, row.length); c += 1) {
      const n = Number(row[c]);
      if (Number.isFinite(n)) rows[r]![c] = n;
    }
  }
  return rows;
}

function normalizeLinearAlgebraPatch(
  raw: Record<string, unknown> | undefined,
): Partial<LinearAlgebraConfig> | undefined {
  if (!raw) return undefined;
  const out: Partial<LinearAlgebraConfig> = {};
  if (raw.dimension === 2 || raw.dimension === 3) out.dimension = raw.dimension;
  const mat = sanitizeMatrix3x3(raw.matrix);
  if (mat) out.matrix = mat;
  if (typeof raw.t === 'number' && Number.isFinite(raw.t)) {
    out.t = Math.max(0, Math.min(1, raw.t));
  }
  if (typeof raw.showGrid === 'boolean') out.showGrid = raw.showGrid;
  if (typeof raw.showUnitRegion === 'boolean') {
    out.showUnitRegion = raw.showUnitRegion;
  }
  if (typeof raw.showEigenvectors === 'boolean') {
    out.showEigenvectors = raw.showEigenvectors;
  }
  if (typeof raw.showSvdEllipse === 'boolean') {
    out.showSvdEllipse = raw.showSvdEllipse;
  }
  return out;
}

function normalizeFormulaExpressions(
  raw: unknown,
): FormulaExpressionItem[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const items: FormulaExpressionItem[] = [];
  raw.slice(0, 12).forEach((entry, idx) => {
    const color =
      FORMULA_EXPRESSION_PALETTE[idx % FORMULA_EXPRESSION_PALETTE.length]!;
    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (trimmed) {
        items.push({ id: `fx-${idx + 1}`, raw: trimmed, color, visible: true });
      }
      return;
    }
    const obj = asRecord(entry);
    if (obj && typeof obj.raw === 'string' && obj.raw.trim()) {
      items.push({
        id:
          typeof obj.id === 'string' && obj.id.trim()
            ? obj.id.trim()
            : `fx-${idx + 1}`,
        raw: obj.raw.trim(),
        color:
          typeof obj.color === 'string' && obj.color.trim()
            ? obj.color.trim()
            : color,
        visible: obj.visible !== false,
      });
    }
  });
  return items.length > 0 ? items : undefined;
}

function normalizeFormulaParams(
  raw: unknown,
  expressions?: readonly FormulaExpressionItem[],
): FormulaParameterItem[] | undefined {
  const fromRaw = new Map<string, FormulaParameterItem>();
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const obj = asRecord(entry);
      if (!obj || typeof obj.name !== 'string' || !obj.name.trim()) continue;
      const name = obj.name.trim();
      const val = Number(obj.value);
      const min = Number(obj.min);
      const max = Number(obj.max);
      const step = Number(obj.step);
      fromRaw.set(name, {
        name,
        value: Number.isFinite(val) ? val : 1,
        min: Number.isFinite(min) ? min : -4,
        max: Number.isFinite(max) ? max : 4,
        step: Number.isFinite(step) && step > 0 ? step : 0.05,
      });
    }
  } else if (asRecord(raw)) {
    for (const [name, v] of Object.entries(asRecord(raw)!)) {
      const num = Number(v);
      if (Number.isFinite(num)) {
        fromRaw.set(name, {
          name,
          value: num,
          min: Math.min(-4, num - 4),
          max: Math.max(4, num + 4),
          step: 0.05,
        });
      }
    }
  }
  if (expressions) {
    for (const free of extractFreeParameters(expressions.map((e) => e.raw))) {
      if (!fromRaw.has(free)) {
        fromRaw.set(free, {
          name: free,
          value: 1,
          min: -4,
          max: 4,
          step: 0.05,
        });
      }
    }
  }
  return fromRaw.size > 0 ? Array.from(fromRaw.values()) : undefined;
}

function summarizeSolvedExperiment(
  doc: MathExperimentDoc,
): Record<string, unknown> {
  const tab = doc.middleTab ?? (doc.engineMode === 'python' ? 'python' : 'lab');
  if (tab === 'formula') {
    const exprs = doc.formulaExpressions ?? createDefaultFormulaExpressions();
    const params = doc.formulaParams ?? createDefaultFormulaParams();
    const paramMap = Object.fromEntries(params.map((p) => [p.name, p.value]));
    const evalRes = evaluateFormulaStack(exprs, paramMap);
    return {
      mode: 'formula',
      parameters: paramMap,
      expressions: evalRes.items.map(({ item, interpretation }) => ({
        raw: item.raw,
        visible: item.visible,
        ok: interpretation.ok,
        latex: interpretation.latex,
        symbolicLatex: interpretation.symbolicLatex ?? null,
        output: interpretation.outputLabel,
        visualizable: interpretation.visualizable,
      })),
    };
  }
  switch (doc.domain) {
    case 'calculus': {
      const res = solveCalculus(doc.calculus);
      return {
        domain: 'calculus',
        mode: doc.calculus.mode,
        ok: res.ok,
        latex: res.latex,
        riemannSum: res.riemannSum,
        simpsonIntegral: res.simpsonIntegral,
        tangentPoint: res.tangentPoint,
        fourierL2Error: res.fourierL2Error,
      };
    }
    case 'linear-algebra': {
      const res = solveLinearAlgebra(doc.linearAlgebra);
      return {
        domain: 'linear-algebra',
        dimension: res.dimension,
        determinant: res.determinant,
        trace: res.trace,
        eigen: res.eigen,
        svd2d: res.svd2d
          ? {
              sigma1: res.svd2d.sigma1,
              sigma2: res.svd2d.sigma2,
              conditionNumber: res.svd2d.conditionNumber,
            }
          : null,
      };
    }
    case 'gradient-3d': {
      const res = solveGradient3d(doc.gradient3d);
      const summary: Record<string, unknown> = {};
      for (const opt of doc.gradient3d.optimizers) {
        const path = res.trajectories[opt];
        const end = path[path.length - 1];
        if (end) {
          summary[opt] = {
            startLoss: path[0]?.z,
            endLoss: end.z,
            endPoint: [end.x, end.y],
            endGradNorm: end.gradNorm,
          };
        }
      }
      return {
        domain: 'gradient-3d',
        ok: res.ok,
        zRange: [res.zMin, res.zMax],
        optimizers: summary,
      };
    }
    case 'probability': {
      if (doc.probability.mode === 'clt') {
        const clt = solveCltSimulation(doc.probability);
        return {
          domain: 'probability',
          mode: 'clt',
          parentLabel: clt.parentLabel,
          sampleSize: clt.sampleSize,
          draws: clt.draws,
          seMean: clt.seMean,
          empiricalMean: clt.empiricalMean,
          empiricalStd: clt.empiricalStd,
          empiricalSkewness: clt.empiricalSkewness,
        };
      }
      const prob = solveProbability(doc.probability);
      return {
        domain: 'probability',
        distribution: doc.probability.distribution,
        intervalProb: prob.intervalProb,
        theoreticalMean: prob.theoreticalMean,
        theoreticalStd: prob.theoreticalStd,
        sampleMean: prob.sampleMean,
        sampleStd: prob.sampleStd,
      };
    }
    case 'graph-theory': {
      const g = solveGraphTheory(doc.graphTheory);
      const last = g.frames[g.frames.length - 1];
      return {
        domain: 'graph-theory',
        algorithm: doc.graphTheory.algorithm,
        nodeCount: g.nodes.length,
        edgeCount: g.edges.length,
        totalSteps: g.frames.length,
        finalDistances: last?.distances ?? {},
        totalTreeWeight: last?.totalTreeWeight ?? 0,
      };
    }
    case 'vector-field-3d': {
      const vf = solveVectorField3d(doc.vectorField3d);
      return {
        domain: 'vector-field-3d',
        ok: vf.ok,
        arrowCount: vf.arrows.length,
        maxMagnitude: vf.maxMagnitude,
        streamlineCount: vf.streamlines.length,
      };
    }
  }
}

export const MATH_STUDIO_TOOL_NAMES = [
  'math_studio_list',
  'math_studio_get_experiment',
  'math_studio_create_experiment',
  'math_studio_update_experiment',
  'math_studio_manage_vault',
  'math_symbolic_diff',
  'math_solve_domain',
  'math_interpret_formula',
  'math_compose_formula_scene',
  'math_generate_python_script',
  'math_create_step_process',
  'math_run_workflow',
] as const;

export const mathStudioToolCatalog: AgentToolDescriptor[] = [
  {
    version: 1,
    name: 'math_studio_list',
    description:
      '列出 Seamind「Math 工坊」独立分区中的所有文件夹与数学可视化实验（包含当前激活实验、所属学科与当前并行页面）。',
    permission: 'read',
    inputSchema: schema({
      domain: {
        type: 'string',
        enum: [...VALID_DOMAINS],
        description: '可选：按数学领域过滤',
      },
    }),
  },
  {
    version: 1,
    name: 'math_studio_get_experiment',
    description:
      '读取 Math 工坊指定（或当前激活）实验的完整配置、公式栈、自由参数、笔记、Python 代码以及实时数值/符号求解结果摘要。',
    permission: 'read',
    inputSchema: schema({
      experimentId: {
        type: 'string',
        maxLength: 120,
        description: '可选：不传则默认读取当前激活实验',
      },
    }),
  },
  {
    version: 1,
    name: 'math_studio_create_experiment',
    description:
      '在 Math 工坊创建新的交互式数学可视化实验（支持微积分、线代与 SVD 椭圆、3D 曲面与梯度下降、概率分布与中心极限定理 CLT、图论算法、3D 向量场、或「公式工坊」多公式叠加画板）并自动打开展示。注意：若用户要求矩阵乘法 A·B 可视化、定积分分步微元累积、泰勒逐阶逼近或高斯消元初等行变换，必须优先使用 math_create_step_process 生成分步推演流程，不要把矩阵乘法提前乘成一个静态矩阵！',
    permission: 'read',
    inputSchema: schema(
      {
        title: { type: 'string', minLength: 1, maxLength: 160 },
        domain: { type: 'string', enum: [...VALID_DOMAINS] },
        middleTab: { type: 'string', enum: [...VALID_TABS] },
        engineMode: { type: 'string', enum: ['realtime', 'python'] },
        notes: { type: 'string', maxLength: 1000 },
        folderId: { type: 'string', maxLength: 120 },
        calculus: { type: 'object' },
        linearAlgebra: { type: 'object' },
        gradient3d: { type: 'object' },
        probability: { type: 'object' },
        graphTheory: { type: 'object' },
        vectorField3d: { type: 'object' },
        formulaExpressions: {
          type: 'array',
          description:
            '可选：公式工坊表达式列表（字符串数组或 {raw,color,visible} 数组）',
        },
        formulaParams: {
          type: 'object',
          description:
            '可选：自由参数初始值字典（如 {a: 1.5, k: 2}）或参数数组',
        },
        pythonCode: { type: 'string', maxLength: 16_000 },
        openWorkspace: { type: 'boolean' },
      },
      ['title', 'domain'],
    ),
  },
  {
    version: 1,
    name: 'math_studio_update_experiment',
    description:
      '实时修改 Math 工坊指定（或当前激活）实验的公式、矩阵、SVD/CLT 参数、梯度下降设置、图边权、多公式栈、自由参数或 Python 代码，并立即刷新右侧可视化舞台。',
    permission: 'read',
    inputSchema: schema({
      experimentId: { type: 'string', maxLength: 120 },
      title: { type: 'string', maxLength: 160 },
      domain: { type: 'string', enum: [...VALID_DOMAINS] },
      middleTab: { type: 'string', enum: [...VALID_TABS] },
      engineMode: { type: 'string', enum: ['realtime', 'python'] },
      notes: { type: 'string', maxLength: 1000 },
      calculus: { type: 'object' },
      linearAlgebra: { type: 'object' },
      gradient3d: { type: 'object' },
      probability: { type: 'object' },
      graphTheory: { type: 'object' },
      vectorField3d: { type: 'object' },
      formulaExpressions: { type: 'array' },
      formulaParams: { type: 'object' },
      pythonCode: { type: 'string', maxLength: 16_000 },
      openWorkspace: { type: 'boolean' },
    }),
  },
  {
    version: 1,
    name: 'math_studio_manage_vault',
    description:
      '管理 Math 工坊独立分区：支持新建文件夹(create_folder)、重命名文件夹(rename_folder)、删除文件夹(delete_folder)、移动实验(move_experiment)、复制实验(duplicate_experiment)、删除实验(delete_experiment)。',
    permission: 'read',
    inputSchema: schema(
      {
        action: {
          type: 'string',
          enum: [
            'create_folder',
            'rename_folder',
            'delete_folder',
            'move_experiment',
            'duplicate_experiment',
            'delete_experiment',
          ],
        },
        folderId: { type: 'string', maxLength: 120 },
        name: { type: 'string', maxLength: 120 },
        domainHint: { type: 'string', enum: [...VALID_DOMAINS] },
        experimentId: { type: 'string', maxLength: 120 },
        targetFolderId: { type: 'string', maxLength: 120 },
      },
      ['action'],
    ),
  },
  {
    version: 1,
    name: 'math_symbolic_diff',
    description:
      '底层 AST 符号微分与代数化简引擎：对任意数学表达式（支持多项式、三角、指数、对数、根号及链式/乘积/商法则）执行 1 阶或 2 阶符号求导，返回规范 LaTeX、DSL 及可选单点数值验证。',
    permission: 'read',
    inputSchema: schema(
      {
        expression: { type: 'string', minLength: 1, maxLength: 500 },
        variable: { type: 'string', maxLength: 16 },
        order: { type: 'integer', minimum: 1, maximum: 2 },
        evaluateAt: {
          type: 'number',
          description: '可选：在该点计算原函数与导数的精确数值验证',
        },
      },
      ['expression'],
    ),
  },
  {
    version: 1,
    name: 'math_solve_domain',
    description:
      '直接调用 Math 工坊底层 6+1 确定性数学求解器执行高精度计算（无需修改 UI 状态）：支持 calculus（黎曼和/辛普森积分/切线/傅里叶）、linear-algebra（行列式/迹/特征值/特征向量/2×2 SVD 奇异值与条件数）、gradient-3d（SGD/Momentum/Adam 轨迹收敛）、probability（5大分布 PDF/CDF/区间概率/蒙特卡洛）、clt（中心极限定理抽样收敛）、graph-theory（BFS/DFS/Dijkstra/Prim 最短路与 MST）、vector-field-3d（模长与 RK4 流线）。',
    permission: 'read',
    inputSchema: schema(
      {
        solver: {
          type: 'string',
          enum: [
            'calculus',
            'linear-algebra',
            'gradient-3d',
            'probability',
            'clt',
            'graph-theory',
            'vector-field-3d',
          ],
        },
        config: {
          type: 'object',
          description: '对应求解器的参数补丁，未传项自动使用合理默认值',
        },
      },
      ['solver'],
    ),
  },
  {
    version: 1,
    name: 'math_interpret_formula',
    description:
      '底层高阶公式与几何引擎：解析单条或多条 LaTeX / 高阶公式（支持定积分、符号导数、极限、级数、2×2/3×3 矩阵、极坐标 r(θ)、隐函数 F(x,y)=0 Marching Squares、3D 曲面、3D 参数曲线 r(t)、3D 向量场、概率分布简写），自动提取自由参数并返回 KaTeX、数值/符号结论与几何可可视化判定。',
    permission: 'read',
    inputSchema: schema(
      {
        expressions: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: 10,
          description: '待解析的一条或多条公式字符串',
        },
        params: {
          type: 'object',
          description: '可选：自由参数取值映射（如 {a: 1.2, k: 3}）',
        },
      },
      ['expressions'],
    ),
  },
  {
    version: 1,
    name: 'math_compose_formula_scene',
    description:
      '组合能力：一键编排「公式工坊」多公式叠加场景——给定多条公式（如原函数 + 符号导数 + 泰勒展开，或心形隐函数 + 极坐标玫瑰，或含自由参数的动态矩阵/3D参数曲线）与参数初值，自动提取自由参数滑块、求解验证全部公式，写入并打开「公式工坊」画布实时渲染。',
    permission: 'read',
    inputSchema: schema(
      {
        title: { type: 'string', maxLength: 160 },
        experimentId: {
          type: 'string',
          maxLength: 120,
          description: '可选：传入则更新该实验，不传则新建公式工坊实验',
        },
        expressions: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          description: '公式字符串数组或 {raw, color, visible} 对象数组',
        },
        params: {
          type: 'object',
          description: '可选：自由参数初始值字典（如 {a: 1.5, k: 2}）',
        },
        notes: { type: 'string', maxLength: 1000 },
        openWorkspace: { type: 'boolean' },
      },
      ['expressions'],
    ),
  },
  {
    version: 1,
    name: 'math_generate_python_script',
    description:
      '组合能力：基于指定（或当前激活）数学实验的参数与公式栈，自动生成完整可运行的 NumPy / SciPy / SymPy / Matplotlib / Plotly 科学计算 Python 脚本，可选写入实验并切换至「Python 生态」页签。',
    permission: 'read',
    inputSchema: schema({
      experimentId: { type: 'string', maxLength: 120 },
      writeToExperiment: {
        type: 'boolean',
        description: '是否同步写入实验并切至 Python 生态页签（默认 true）',
      },
      openWorkspace: { type: 'boolean' },
    }),
  },
  {
    version: 1,
    name: 'math_create_step_process',
    description:
      '元认知分步数学推演引擎（类似代码 Step-Through）：当用户要求可视化矩阵乘法 A·B（先单位空间 I → 再施加右乘矩阵 B → 保留 B 残影叠加左乘 A → 逐格行×列点积展开 → 终步对比 B·A 不可交换性）、SVD 奇异值分解 UΣVᵀ 三阶段分解、定积分四阶段微元累积、泰勒级数逐阶逼近或高斯消元初等行变换时，调用此工具自动计算精确数值（含 det(A)、det(B)、det(A·B)、奇异值 σ₁/σ₂ 与乘积矩阵，杜绝心算误差）并在 Math 工坊「推演步进」页签启动带连续形变滑块与预测模式的交互式流程。',
    permission: 'read',
    inputSchema: schema(
      {
        title: { type: 'string', maxLength: 160 },
        kind: {
          type: 'string',
          enum: [...VALID_PROCESS_KINDS],
          description:
            '推演类型：story-deck（任意数学概念自定义多步故事板：支持函数/曲面/极坐标弯曲/ODE混沌/向量与自由参数轨）| matrix-chain（任意长度 K 因子矩阵连乘链 M_K⋯M_2M_1，如 P·D·P⁻¹、A·B·C）| matrix-multiply（2 矩阵乘法 A·B）| svd-decompose（SVD 分解 UΣVᵀ）| integral-process（定积分四阶段微元累积）| taylor-expansion（泰勒逐阶逼近）| gaussian-elimination（高斯消元行变换）',
        },
        storyDeck: {
          type: 'object',
          description:
            '通用故事板参数：{ template?: "polar-bend-story"|"fourier-square-story"|"lorenz-butterfly-story", coordSpace?: "cartesian-2d"|"cartesian-3d"|"polar"|"spherical"|"stereographic", objects?: Array<{ id?: string, kind?: string, label?: string, raw: string, color?: string }>, params?: Record<string, number>, slides?: Array<{ title: string, phaseLabel?: string, narration: string, formulaLatex?: string, visibleObjectIds?: string[], tracks?: Array<{ target: string, from: number, to: number, label?: string }> }> }',
        },
        matrixChain: {
          type: 'object',
          description:
            '任意长度矩阵连乘链参数：{ dimension?: 2|3, factors: Array<{ label: string, matrix: number[][] }>, showReverseCompare?: boolean }（factors[0] 最先作用于空间）',
        },
        matrixMultiply: {
          type: 'object',
          description:
            '矩阵乘法参数：{ dimension: 2|3, matrixA: number[][], matrixB: number[][], showCommutativeCompare?: boolean }',
        },
        svdDecompose: {
          type: 'object',
          description: 'SVD 奇异值分解参数：{ matrix: number[][] }（2×2 矩阵）',
        },
        integralProcess: {
          type: 'object',
          description:
            '定积分分步参数：{ expression: string, a: number, b: number, subintervals?: number, method?: "left"|"midpoint"|"right" }',
        },
        taylorExpansion: {
          type: 'object',
          description:
            '泰勒展开参数：{ expression: string, center?: number, maxOrder?: number, xMin?: number, xMax?: number }',
        },
        gaussianElimination: {
          type: 'object',
          description:
            '高斯消元参数：{ dimension: 2|3, augmented: number[][] }（每行为 [a1, a2, (a3,) rhs]）',
        },
        notes: { type: 'string', maxLength: 1000 },
        openWorkspace: { type: 'boolean' },
      },
      ['kind'],
    ),
  },
  {
    version: 1,
    name: 'math_run_workflow',
    description:
      '高阶组合流水线工具：在一次调用中按顺序编排多个底层数学步骤（symbolic_diff 符号求导 -> solve_domain 数值/矩阵/SVD/CLT/图论求解 -> create_step_process 元认知分步推演 -> compose_formula_scene 多公式叠加渲染 -> create_or_update_experiment 写入实验 -> generate_python 生成同步脚本），一步完成“推导 + 求解 + 可视化 + 代码落盘”。',
    permission: 'read',
    inputSchema: schema(
      {
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          description:
            '按顺序执行的步骤数组，每步为 { op: "symbolic_diff" | "solve_domain" | "interpret_formula" | "create_step_process" | "compose_formula_scene" | "create_experiment" | "update_experiment" | "generate_python", args: {...} }',
        },
        openWorkspace: {
          type: 'boolean',
          description: '流水线结束后是否自动切换到 Math 工坊展示（默认 true）',
        },
      },
      ['steps'],
    ),
  },
];

export const mathStudioHandlers: Record<
  (typeof MATH_STUDIO_TOOL_NAMES)[number],
  ToolHandler
> = {
  async math_studio_list(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['domain']);
    const vault = loadMathStudioVault();
    const domainFilter =
      typeof input.domain === 'string' && isMathDomain(input.domain)
        ? input.domain
        : null;
    const experiments = vault.experiments
      .filter((e) => !domainFilter || e.domain === domainFilter)
      .map((e) => ({
        id: e.id,
        folderId: e.folderId,
        title: e.title,
        domain: e.domain,
        domainLabel: MATH_DOMAIN_BY_KIND[e.domain].label,
        middleTab: e.middleTab ?? 'lab',
        isActive: e.id === vault.activeExperimentId,
      }));
    return {
      version: 1,
      permission: 'read',
      name: 'math_studio_list',
      label: '列出 Math 工坊实验',
      summary: `已读取 ${experiments.length} 项数学实验（${vault.folders.length} 个独立分区）`,
      result: {
        activeExperimentId: vault.activeExperimentId,
        folders: vault.folders,
        experiments,
      },
    };
  },

  async math_studio_get_experiment(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['experimentId']);
    const vault = loadMathStudioVault();
    const targetId =
      typeof input.experimentId === 'string' && input.experimentId.trim()
        ? input.experimentId.trim()
        : vault.activeExperimentId;
    const doc = vault.experiments.find((e) => e.id === targetId);
    if (!doc) throw new Error(`未找到 Math 工坊实验：${targetId}`);
    return {
      version: 1,
      permission: 'read',
      name: 'math_studio_get_experiment',
      label: `读取 Math 实验 · ${doc.title}`,
      summary: `已读取「${doc.title}」（${MATH_DOMAIN_BY_KIND[doc.domain].label}）完整参数与求解结果`,
      result: {
        experiment: {
          id: doc.id,
          folderId: doc.folderId,
          title: doc.title,
          domain: doc.domain,
          middleTab: doc.middleTab ?? 'lab',
          notes: doc.notes,
          calculus: doc.calculus,
          linearAlgebra: doc.linearAlgebra,
          gradient3d: doc.gradient3d,
          probability: doc.probability,
          graphTheory: doc.graphTheory,
          vectorField3d: doc.vectorField3d,
          formulaExpressions: doc.formulaExpressions,
          formulaParams: doc.formulaParams,
          pythonCode: doc.pythonCode,
        },
        solved: summarizeSolvedExperiment(doc),
      },
    };
  },

  async math_studio_create_experiment(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'title',
      'domain',
      'middleTab',
      'engineMode',
      'notes',
      'folderId',
      'calculus',
      'linearAlgebra',
      'gradient3d',
      'probability',
      'graphTheory',
      'vectorField3d',
      'formulaExpressions',
      'formulaParams',
      'pythonCode',
      'openWorkspace',
    ]);
    const title = requireString(input, 'title', 160);
    const domainRaw = requireString(input, 'domain', 40);
    if (!isMathDomain(domainRaw)) {
      throw new Error(`不支持的数学领域：${domainRaw}`);
    }
    const formulaExpressions = normalizeFormulaExpressions(
      input.formulaExpressions,
    );
    const formulaParams = normalizeFormulaParams(
      input.formulaParams,
      formulaExpressions,
    );
    const middleTab: MathStudioMiddleTab =
      typeof input.middleTab === 'string' && isMiddleTab(input.middleTab)
        ? input.middleTab
        : formulaExpressions
          ? 'formula'
          : input.engineMode === 'python'
            ? 'python'
            : 'lab';
    const engineMode: MathEngineMode =
      middleTab === 'python' || input.engineMode === 'python'
        ? 'python'
        : 'realtime';

    const doc = createMathExperiment({
      title,
      domain: domainRaw,
      middleTab,
      engineMode,
      notes: typeof input.notes === 'string' ? input.notes.slice(0, 1000) : '',
      folderId:
        typeof input.folderId === 'string' && input.folderId.trim()
          ? input.folderId.trim()
          : undefined,
      calculus: asRecord(input.calculus) as Partial<CalculusConfig> | undefined,
      linearAlgebra: normalizeLinearAlgebraPatch(asRecord(input.linearAlgebra)),
      gradient3d: asRecord(input.gradient3d) as
        Partial<Gradient3dConfig> | undefined,
      probability: asRecord(input.probability) as
        Partial<ProbabilityConfig> | undefined,
      graphTheory: asRecord(input.graphTheory) as
        Partial<GraphTheoryConfig> | undefined,
      vectorField3d: asRecord(input.vectorField3d) as
        Partial<VectorField3dConfig> | undefined,
      formulaExpressions,
      formulaParams,
      pythonCode:
        typeof input.pythonCode === 'string' && input.pythonCode.trim()
          ? input.pythonCode.slice(0, 16_000)
          : undefined,
    });

    if (input.openWorkspace !== false) {
      dispatchOpenMathStudio(doc.id);
    }

    return {
      version: 1,
      permission: 'read',
      name: 'math_studio_create_experiment',
      label: `创建 Math 实验 · ${doc.title}`,
      summary: `已在 Math 工坊创建「${doc.title}」（${MATH_DOMAIN_BY_KIND[doc.domain].label}）`,
      result: {
        experimentId: doc.id,
        title: doc.title,
        domain: doc.domain,
        middleTab: doc.middleTab,
        solved: summarizeSolvedExperiment(doc),
        opened: input.openWorkspace !== false,
      },
    };
  },

  async math_studio_update_experiment(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'experimentId',
      'title',
      'domain',
      'middleTab',
      'engineMode',
      'notes',
      'calculus',
      'linearAlgebra',
      'gradient3d',
      'probability',
      'graphTheory',
      'vectorField3d',
      'formulaExpressions',
      'formulaParams',
      'pythonCode',
      'openWorkspace',
    ]);
    const vault = loadMathStudioVault();
    const targetId =
      typeof input.experimentId === 'string' && input.experimentId.trim()
        ? input.experimentId.trim()
        : vault.activeExperimentId;

    const linAlgPatch = normalizeLinearAlgebraPatch(
      asRecord(input.linearAlgebra),
    );
    const exprs = normalizeFormulaExpressions(input.formulaExpressions);

    const updated = updateMathExperiment(targetId, (prev) => {
      const nextExprs = exprs ?? prev.formulaExpressions;
      const nextParams =
        input.formulaParams !== undefined || exprs
          ? (normalizeFormulaParams(input.formulaParams, nextExprs) ??
            prev.formulaParams)
          : prev.formulaParams;
      const nextTab =
        typeof input.middleTab === 'string' && isMiddleTab(input.middleTab)
          ? input.middleTab
          : prev.middleTab;
      const nextMode: MathEngineMode =
        nextTab === 'python' || input.engineMode === 'python'
          ? 'python'
          : input.engineMode === 'realtime' ||
              nextTab === 'lab' ||
              nextTab === 'formula'
            ? 'realtime'
            : prev.engineMode;
      return {
        ...prev,
        title:
          typeof input.title === 'string' && input.title.trim()
            ? input.title.trim().slice(0, 160)
            : prev.title,
        domain:
          typeof input.domain === 'string' && isMathDomain(input.domain)
            ? input.domain
            : prev.domain,
        middleTab: nextTab,
        engineMode: nextMode,
        notes:
          typeof input.notes === 'string'
            ? input.notes.slice(0, 1000)
            : prev.notes,
        calculus: asRecord(input.calculus)
          ? {
              ...prev.calculus,
              ...(asRecord(input.calculus) as Partial<CalculusConfig>),
            }
          : prev.calculus,
        linearAlgebra: linAlgPatch
          ? { ...prev.linearAlgebra, ...linAlgPatch }
          : prev.linearAlgebra,
        gradient3d: asRecord(input.gradient3d)
          ? {
              ...prev.gradient3d,
              ...(asRecord(input.gradient3d) as Partial<Gradient3dConfig>),
            }
          : prev.gradient3d,
        probability: asRecord(input.probability)
          ? {
              ...prev.probability,
              ...(asRecord(input.probability) as Partial<ProbabilityConfig>),
            }
          : prev.probability,
        graphTheory: asRecord(input.graphTheory)
          ? {
              ...prev.graphTheory,
              ...(asRecord(input.graphTheory) as Partial<GraphTheoryConfig>),
            }
          : prev.graphTheory,
        vectorField3d: asRecord(input.vectorField3d)
          ? {
              ...prev.vectorField3d,
              ...(asRecord(
                input.vectorField3d,
              ) as Partial<VectorField3dConfig>),
            }
          : prev.vectorField3d,
        formulaExpressions: nextExprs,
        formulaParams: nextParams,
        sceneObjects: exprs
          ? exprs.map((item, idx) =>
              migrateLegacyExpressionToSceneObject(item, idx),
            )
          : prev.sceneObjects,
        pythonCode:
          typeof input.pythonCode === 'string' && input.pythonCode.trim()
            ? input.pythonCode.slice(0, 16_000)
            : prev.pythonCode,
        pythonCustomized:
          typeof input.pythonCode === 'string' && input.pythonCode.trim()
            ? true
            : prev.pythonCustomized,
      };
    });

    if (!updated) throw new Error(`未找到 Math 工坊实验：${targetId}`);
    if (input.openWorkspace !== false) {
      dispatchOpenMathStudio(updated.id);
    }

    return {
      version: 1,
      permission: 'read',
      name: 'math_studio_update_experiment',
      label: `更新 Math 实验 · ${updated.title}`,
      summary: `已更新「${updated.title}」并刷新实时可视化`,
      result: {
        experimentId: updated.id,
        title: updated.title,
        domain: updated.domain,
        middleTab: updated.middleTab,
        solved: summarizeSolvedExperiment(updated),
      },
    };
  },

  async math_studio_manage_vault(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'action',
      'folderId',
      'name',
      'domainHint',
      'experimentId',
      'targetFolderId',
    ]);
    const action = requireString(input, 'action', 40);
    if (action === 'create_folder') {
      const name = requireString(input, 'name', 120);
      const hint =
        typeof input.domainHint === 'string' && isMathDomain(input.domainHint)
          ? input.domainHint
          : undefined;
      const folder = createMathFolder(name, hint);
      return {
        version: 1,
        permission: 'read',
        name: 'math_studio_manage_vault',
        label: `新建 Math 分区 · ${folder.name}`,
        summary: `已创建分区「${folder.name}」`,
        result: { action, folder },
      };
    }
    if (action === 'rename_folder') {
      const folderId = requireString(input, 'folderId', 120);
      const name = requireString(input, 'name', 120);
      const ok = renameMathFolder(folderId, name);
      if (!ok) throw new Error(`重命名分区失败：${folderId}`);
      return {
        version: 1,
        permission: 'read',
        name: 'math_studio_manage_vault',
        label: `重命名分区 · ${name}`,
        summary: `已将分区重命名为「${name}」`,
        result: { action, folderId, name, ok },
      };
    }
    if (action === 'delete_folder') {
      const folderId = requireString(input, 'folderId', 120);
      const ok = deleteMathFolder(folderId);
      if (!ok) throw new Error('无法删除该分区（至少保留 1 个分区）');
      return {
        version: 1,
        permission: 'read',
        name: 'math_studio_manage_vault',
        label: '删除 Math 分区',
        summary: `已删除分区 ${folderId}`,
        result: { action, folderId, ok },
      };
    }
    if (action === 'move_experiment') {
      const experimentId = requireString(input, 'experimentId', 120);
      const targetFolderId = requireString(input, 'targetFolderId', 120);
      const ok = moveMathExperiment(experimentId, targetFolderId);
      return {
        version: 1,
        permission: 'read',
        name: 'math_studio_manage_vault',
        label: '移动 Math 实验',
        summary: ok ? '已将实验移至目标分区' : '实验已在目标分区或标识无效',
        result: { action, experimentId, targetFolderId, ok },
      };
    }
    if (action === 'duplicate_experiment') {
      const experimentId = requireString(input, 'experimentId', 120);
      const copy = duplicateMathExperiment(experimentId);
      if (!copy) throw new Error(`未找到实验：${experimentId}`);
      return {
        version: 1,
        permission: 'read',
        name: 'math_studio_manage_vault',
        label: `复制实验 · ${copy.title}`,
        summary: `已复制为「${copy.title}」`,
        result: { action, experimentId: copy.id, title: copy.title },
      };
    }
    if (action === 'delete_experiment') {
      const experimentId = requireString(input, 'experimentId', 120);
      const ok = deleteMathExperiment(experimentId);
      if (!ok) throw new Error('无法删除该实验（至少保留 1 项实验）');
      return {
        version: 1,
        permission: 'read',
        name: 'math_studio_manage_vault',
        label: '删除 Math 实验',
        summary: `已删除实验 ${experimentId}`,
        result: { action, experimentId, ok },
      };
    }
    throw new Error(`不支持的分区分发动作：${action}`);
  },

  async math_symbolic_diff(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['expression', 'variable', 'order', 'evaluateAt']);
    const expression = requireString(input, 'expression', 500);
    const variable =
      typeof input.variable === 'string' && input.variable.trim()
        ? input.variable.trim()
        : 'x';
    const order: 1 | 2 = input.order === 2 ? 2 : 1;
    const res = symbolicDifferentiate(expression, variable, order);
    if (!res.ok) {
      throw new Error(`符号求导失败，请检查表达式语法：${expression}`);
    }
    let numericCheck: {
      at: number;
      fValue: number;
      derivValue: number;
    } | null = null;
    if (
      typeof input.evaluateAt === 'number' &&
      Number.isFinite(input.evaluateAt)
    ) {
      const fFn = compileMathExpression(expression, [variable]);
      const dFn = compileMathExpression(res.dsl, [variable]);
      numericCheck = {
        at: input.evaluateAt,
        fValue: fFn({ [variable]: input.evaluateAt }),
        derivValue: dFn({ [variable]: input.evaluateAt }),
      };
    }
    return {
      version: 1,
      permission: 'read',
      name: 'math_symbolic_diff',
      label: `${order === 2 ? '二阶' : '一阶'}符号求导`,
      summary: `d${order === 2 ? '²' : ''}/d${variable}${order === 2 ? '²' : ''}(${expression}) = ${res.dsl}`,
      result: {
        expression,
        variable,
        order,
        latex: res.latex,
        dsl: res.dsl,
        numericCheck,
      },
    };
  },

  async math_solve_domain(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['solver', 'config']);
    const solver = requireString(input, 'solver', 40);
    const cfg = asRecord(input.config) ?? {};

    if (solver === 'calculus') {
      const merged = {
        ...createDefaultCalculusConfig(),
        ...(cfg as Partial<CalculusConfig>),
      };
      const res = solveCalculus(merged);
      return {
        version: 1,
        permission: 'read',
        name: 'math_solve_domain',
        label: '微积分确定性求解',
        summary: `Simpson=${res.simpsonIntegral.toFixed(5)} · Riemann=${res.riemannSum.toFixed(5)}`,
        result: {
          ok: res.ok,
          error: res.error,
          latex: res.latex,
          simpsonIntegral: res.simpsonIntegral,
          riemannSum: res.riemannSum,
          tangentPoint: res.tangentPoint,
          fourierL2Error: res.fourierL2Error,
        },
      };
    }
    if (solver === 'linear-algebra') {
      const merged: LinearAlgebraConfig = {
        ...createDefaultLinearAlgebraConfig(),
        ...normalizeLinearAlgebraPatch(cfg),
      };
      const res = solveLinearAlgebra(merged);
      return {
        version: 1,
        permission: 'read',
        name: 'math_solve_domain',
        label: '线性代数与 SVD 求解',
        summary: `det=${res.determinant.toFixed(3)}, tr=${res.trace.toFixed(3)}${res.svd2d ? `, σ=(${res.svd2d.sigma1.toFixed(2)}, ${res.svd2d.sigma2.toFixed(2)})` : ''}`,
        result: {
          dimension: res.dimension,
          determinant: res.determinant,
          trace: res.trace,
          eigen: res.eigen,
          svd2d: res.svd2d
            ? {
                sigma1: res.svd2d.sigma1,
                sigma2: res.svd2d.sigma2,
                conditionNumber: res.svd2d.conditionNumber,
                u1: res.svd2d.u1,
                u2: res.svd2d.u2,
                v1: res.svd2d.v1,
                v2: res.svd2d.v2,
              }
            : null,
          latex: res.latex,
        },
      };
    }
    if (solver === 'gradient-3d') {
      const merged = {
        ...createDefaultGradient3dConfig(),
        ...(cfg as Partial<Gradient3dConfig>),
      };
      const res = solveGradient3d(merged);
      const trajSummary = Object.fromEntries(
        (['sgd', 'momentum', 'adam'] as const).map((opt) => {
          const p = res.trajectories[opt];
          const last = p[p.length - 1];
          return [
            opt,
            {
              startLoss: p[0]?.z ?? null,
              endLoss: last?.z ?? null,
              endPoint: last ? [last.x, last.y] : null,
              endGradNorm: last?.gradNorm ?? null,
            },
          ];
        }),
      );
      return {
        version: 1,
        permission: 'read',
        name: 'math_solve_domain',
        label: '3D 梯度下降优化求解',
        summary: `已完成 SGD/Momentum/Adam ${merged.steps} 步轨迹计算`,
        result: {
          ok: res.ok,
          error: res.error,
          zRange: [res.zMin, res.zMax],
          optimizers: trajSummary,
          latex: res.latex,
        },
      };
    }
    if (solver === 'probability') {
      const merged = {
        ...createDefaultProbabilityConfig(),
        ...(cfg as Partial<ProbabilityConfig>),
      };
      const res = solveProbability(merged);
      return {
        version: 1,
        permission: 'read',
        name: 'math_solve_domain',
        label: '概率分布与蒙特卡洛求解',
        summary: `P(a≤X≤b)=${(res.intervalProb * 100).toFixed(2)}% · μ=${res.theoreticalMean.toFixed(3)}`,
        result: {
          distribution: merged.distribution,
          intervalProb: res.intervalProb,
          theoreticalMean: res.theoreticalMean,
          theoreticalStd: res.theoreticalStd,
          sampleMean: res.sampleMean,
          sampleStd: res.sampleStd,
          latex: res.latex,
        },
      };
    }
    if (solver === 'clt') {
      const merged = {
        ...createDefaultProbabilityConfig(),
        mode: 'clt' as const,
        ...(cfg as Partial<ProbabilityConfig>),
      };
      const res = solveCltSimulation(merged);
      return {
        version: 1,
        permission: 'read',
        name: 'math_solve_domain',
        label: '中心极限定理 (CLT) 仿真',
        summary: `${res.parentLabel} (n=${res.sampleSize})：SE=${res.seMean.toFixed(3)}, 偏度=${res.empiricalSkewness.toFixed(3)}`,
        result: {
          parentLabel: res.parentLabel,
          sampleSize: res.sampleSize,
          draws: res.draws,
          parentMean: res.parentMean,
          parentStd: res.parentStd,
          seMean: res.seMean,
          empiricalMean: res.empiricalMean,
          empiricalStd: res.empiricalStd,
          empiricalSkewness: res.empiricalSkewness,
          latex: res.latex,
        },
      };
    }
    if (solver === 'graph-theory') {
      const merged = {
        ...createDefaultGraphTheoryConfig(),
        ...(cfg as Partial<GraphTheoryConfig>),
      };
      const res = solveGraphTheory(merged);
      const last = res.frames[res.frames.length - 1];
      return {
        version: 1,
        permission: 'read',
        name: 'math_solve_domain',
        label: `图论 ${merged.algorithm.toUpperCase()} 求解`,
        summary: `${res.nodes.length} 节点 / ${res.edges.length} 边，共 ${res.frames.length} 步`,
        result: {
          algorithm: merged.algorithm,
          startNode: res.startNode,
          totalSteps: res.frames.length,
          finalDistances: last?.distances ?? {},
          predecessors: last?.predecessors ?? {},
          treeEdges: last?.treeEdges ?? [],
          totalTreeWeight: last?.totalTreeWeight ?? 0,
        },
      };
    }
    if (solver === 'vector-field-3d') {
      const merged = {
        ...createDefaultVectorField3dConfig(),
        ...(cfg as Partial<VectorField3dConfig>),
      };
      const res = solveVectorField3d(merged);
      return {
        version: 1,
        permission: 'read',
        name: 'math_solve_domain',
        label: '3D 向量场与流线求解',
        summary: `采样 ${res.arrows.length} 向量，最大模长 ${res.maxMagnitude.toFixed(3)}`,
        result: {
          ok: res.ok,
          error: res.error,
          arrowCount: res.arrows.length,
          maxMagnitude: res.maxMagnitude,
          streamlineCount: res.streamlines.length,
          latex: res.latex,
        },
      };
    }
    throw new Error(`未知求解器类型：${solver}`);
  },

  async math_interpret_formula(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['expressions', 'params']);
    if (!Array.isArray(input.expressions) || input.expressions.length === 0) {
      throw new Error('expressions 必须为非空公式数组');
    }
    const rawList = input.expressions
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .slice(0, 10);
    const paramMap: Record<string, number> = {};
    const freeNames = extractFreeParameters(rawList);
    for (const name of freeNames) paramMap[name] = 1;
    const rawParams = asRecord(input.params);
    if (rawParams) {
      for (const [k, v] of Object.entries(rawParams)) {
        const n = Number(v);
        if (Number.isFinite(n)) paramMap[k] = n;
      }
    }
    const results = rawList.map((expr) => {
      const res = interpretHighOrderFormula(expr, paramMap);
      return {
        raw: res.raw,
        ok: res.ok,
        latex: res.latex,
        symbolicLatex: res.symbolicLatex ?? null,
        output: res.outputLabel,
        visualizable: res.visualizable,
        visualKind: res.visual?.kind ?? null,
        error: res.error ?? null,
      };
    });
    return {
      version: 1,
      permission: 'read',
      name: 'math_interpret_formula',
      label: `解析 ${results.length} 条高阶公式`,
      summary: `成功解析 ${results.filter((r) => r.ok).length}/${results.length} 条公式`,
      result: {
        freeParameters: freeNames,
        params: paramMap,
        items: results,
      },
    };
  },

  async math_compose_formula_scene(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'title',
      'experimentId',
      'expressions',
      'params',
      'notes',
      'openWorkspace',
    ]);
    const items = normalizeFormulaExpressions(input.expressions);
    if (!items || items.length === 0) {
      throw new Error('请至少提供一条有效公式表达式');
    }
    const params = normalizeFormulaParams(input.params, items) ?? [];
    const paramMap = Object.fromEntries(params.map((p) => [p.name, p.value]));
    const evalRes = evaluateFormulaStack(items, paramMap);

    const sceneObjects = items.map((item, idx) =>
      migrateLegacyExpressionToSceneObject(item, idx),
    );

    let doc: MathExperimentDoc | null = null;
    if (typeof input.experimentId === 'string' && input.experimentId.trim()) {
      doc = updateMathExperiment(input.experimentId.trim(), (prev) => ({
        ...prev,
        title:
          typeof input.title === 'string' && input.title.trim()
            ? input.title.trim().slice(0, 160)
            : prev.title,
        middleTab: 'formula',
        engineMode: 'realtime',
        formulaExpressions: items,
        formulaParams: params,
        sceneObjects,
        notes:
          typeof input.notes === 'string'
            ? input.notes.slice(0, 1000)
            : prev.notes,
      }));
    } else {
      doc = createMathExperiment({
        title:
          typeof input.title === 'string' && input.title.trim()
            ? input.title.trim().slice(0, 160)
            : '公式叠加可视化实验',
        domain: 'calculus',
        middleTab: 'formula',
        engineMode: 'realtime',
        formulaExpressions: items,
        formulaParams: params,
        sceneObjects,
        notes:
          typeof input.notes === 'string' ? input.notes.slice(0, 1000) : '',
      });
    }
    if (!doc) throw new Error('未能创建或更新公式工坊场景');
    if (input.openWorkspace !== false) {
      dispatchOpenMathStudio(doc.id);
    }

    return {
      version: 1,
      permission: 'read',
      name: 'math_compose_formula_scene',
      label: `编排公式工坊 · ${doc.title}`,
      summary: `已叠加 ${items.length} 条公式与 ${params.length} 个自由参数并实时可视化`,
      result: {
        experimentId: doc.id,
        title: doc.title,
        freeParams: params,
        primaryVisualKind: evalRes.primaryVisual?.kind ?? null,
        items: evalRes.items.map(({ item, interpretation }) => ({
          raw: item.raw,
          ok: interpretation.ok,
          symbolicLatex: interpretation.symbolicLatex ?? null,
          output: interpretation.outputLabel,
        })),
      },
    };
  },

  async math_generate_python_script(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'experimentId',
      'writeToExperiment',
      'openWorkspace',
    ]);
    const vault = loadMathStudioVault();
    const targetId =
      typeof input.experimentId === 'string' && input.experimentId.trim()
        ? input.experimentId.trim()
        : vault.activeExperimentId;
    const doc = vault.experiments.find((e) => e.id === targetId);
    if (!doc) throw new Error(`未找到实验：${targetId}`);

    const script = generatePythonCodeForExperiment(doc);
    if (input.writeToExperiment !== false) {
      updateMathExperiment(doc.id, (prev) => ({
        ...prev,
        middleTab: 'python',
        engineMode: 'python',
        pythonCode: script,
        pythonCustomized: false,
      }));
      if (input.openWorkspace !== false) {
        dispatchOpenMathStudio(doc.id);
      }
    }

    return {
      version: 1,
      permission: 'read',
      name: 'math_generate_python_script',
      label: `生成 Python 脚本 · ${doc.title}`,
      summary: `已生成 ${script.split('\n').length} 行科学计算脚本`,
      result: {
        experimentId: doc.id,
        title: doc.title,
        code: script,
      },
    };
  },

  async math_create_step_process(input): Promise<AgentToolResult> {
    assertOnlyKeys(input, [
      'title',
      'kind',
      'storyDeck',
      'matrixChain',
      'matrixMultiply',
      'svdDecompose',
      'integralProcess',
      'taylorExpansion',
      'gaussianElimination',
      'notes',
      'openWorkspace',
    ]);
    const kindRaw = requireString(input, 'kind', 40);
    if (!isProcessKind(kindRaw)) {
      throw new Error(`不支持的分步推演类型：${kindRaw}`);
    }

    const base = createDefaultMathProcessConfig();
    const processConfig: MathProcessConfig = {
      ...base,
      kind: kindRaw,
      currentStep: 0,
    };

    // 1. Dynamic Universal StoryDeck synthesis (MathBox Present/Slide/Track)
    if (kindRaw === 'story-deck') {
      const sdRaw = asRecord(input.storyDeck);
      const tpl =
        sdRaw &&
        (sdRaw.template === 'polar-bend-story' ||
          sdRaw.template === 'fourier-square-story' ||
          sdRaw.template === 'lorenz-butterfly-story')
          ? (sdRaw.template as BuiltinStoryTemplateId)
          : null;

      let deck: MathStoryDeck;
      if (tpl) {
        deck = createBuiltinStoryDeck(tpl);
      } else {
        const spaceRaw =
          sdRaw && typeof sdRaw.coordSpace === 'string'
            ? (sdRaw.coordSpace as MathCoordSpace)
            : 'cartesian-2d';
        const validSpaces: MathCoordSpace[] = [
          'cartesian-2d',
          'cartesian-3d',
          'polar',
          'spherical',
          'stereographic',
        ];
        const coordSpace: MathCoordSpace = validSpaces.includes(spaceRaw)
          ? spaceRaw
          : 'cartesian-2d';
        const view = createDefaultCoordinateView(coordSpace);

        const rawObjs = Array.isArray(sdRaw?.objects) ? sdRaw.objects : [];
        const objects: MathSceneObject[] =
          rawObjs.length > 0
            ? rawObjs.slice(0, 10).map((entry, idx) => {
                const rec = asRecord(entry) ?? {};
                const rawStr =
                  typeof rec.raw === 'string' && rec.raw.trim()
                    ? rec.raw.trim()
                    : 'sin(x)';
                const kindCandidate =
                  typeof rec.kind === 'string'
                    ? (rec.kind as MathObjectKind)
                    : inferObjectKindFromRaw(rawStr);
                return createSceneObjectByKind(kindCandidate, idx, {
                  id:
                    typeof rec.id === 'string' && rec.id.trim()
                      ? rec.id.trim()
                      : `agent-obj-${idx + 1}`,
                  label:
                    typeof rec.label === 'string' && rec.label.trim()
                      ? rec.label.trim()
                      : `对象 ${idx + 1}`,
                  raw: rawStr,
                  color:
                    typeof rec.color === 'string' && rec.color.trim()
                      ? rec.color.trim()
                      : FORMULA_EXPRESSION_PALETTE[
                          idx % FORMULA_EXPRESSION_PALETTE.length
                        ],
                });
              })
            : [
                createSceneObjectByKind('explicit-2d', 0, {
                  id: 'agent-obj-1',
                }),
              ];

        const rawParams = asRecord(sdRaw?.params) ?? {};
        const params: FormulaParameterItem[] = Object.entries(rawParams)
          .filter(([, v]) => typeof v === 'number' && Number.isFinite(v))
          .map(([name, v]) => {
            const num = Number(v);
            return {
              name,
              value: num,
              min: Math.min(-4, num - 4),
              max: Math.max(4, num + 4),
              step: 0.05,
            };
          });

        const rawSlides = Array.isArray(sdRaw?.slides) ? sdRaw.slides : [];
        if (rawSlides.length > 0) {
          const allIds = objects.map((o) => o.id);
          const slides: MathStorySlide[] = rawSlides
            .slice(0, 14)
            .map((s, idx) => {
              const sr = asRecord(s) ?? {};
              const visIds = Array.isArray(sr.visibleObjectIds)
                ? sr.visibleObjectIds.filter(
                    (x): x is string => typeof x === 'string',
                  )
                : allIds;
              const tracks: MathStoryTrack[] = Array.isArray(sr.tracks)
                ? sr.tracks
                    .map((t) => {
                      const tr = asRecord(t);
                      if (
                        !tr ||
                        typeof tr.target !== 'string' ||
                        typeof tr.from !== 'number' ||
                        typeof tr.to !== 'number'
                      ) {
                        return null;
                      }
                      return {
                        target: tr.target,
                        label:
                          typeof tr.label === 'string' ? tr.label : tr.target,
                        from: tr.from,
                        to: tr.to,
                        ease: 'cubicInOut' as const,
                      };
                    })
                    .filter((x): x is NonNullable<typeof x> => x !== null)
                : [];
              return {
                id: `agent-sl-${idx + 1}`,
                phaseLabel:
                  typeof sr.phaseLabel === 'string' && sr.phaseLabel.trim()
                    ? sr.phaseLabel.trim()
                    : `步骤 ${idx + 1}`,
                title:
                  typeof sr.title === 'string' && sr.title.trim()
                    ? sr.title.trim()
                    : `Step ${idx + 1}`,
                narration:
                  typeof sr.narration === 'string' && sr.narration.trim()
                    ? sr.narration.trim()
                    : '观察几何与参数变化过程。',
                formulaLatex:
                  typeof sr.formulaLatex === 'string' ? sr.formulaLatex : '',
                visibleObjectIds: visIds.length > 0 ? visIds : allIds,
                tracks,
              };
            });
          deck = {
            id: `agent-deck-${Date.now().toString(36)}`,
            title:
              typeof input.title === 'string' && input.title.trim()
                ? input.title.trim().slice(0, 160)
                : 'AI 动态数学推演故事板',
            source: 'agent',
            objects,
            view,
            params,
            slides,
            currentSlideIndex: 0,
          };
        } else {
          deck = composeStoryDeckFromScene(
            typeof input.title === 'string' && input.title.trim()
              ? input.title.trim()
              : '动态数学推演',
            objects,
            view,
            params,
          );
          deck.source = 'agent';
        }
      }

      const title =
        typeof input.title === 'string' && input.title.trim()
          ? input.title.trim().slice(0, 160)
          : deck.title;
      deck.title = title;

      const doc = createMathExperiment({
        title,
        domain: 'calculus',
        middleTab: 'process',
        engineMode: 'realtime',
        sceneObjects: deck.objects,
        coordinateView: deck.view,
        formulaParams: deck.params,
        storyDeck: deck,
        processConfig,
        notes:
          typeof input.notes === 'string' && input.notes.trim()
            ? input.notes.slice(0, 1000)
            : `通用故事板推演：${deck.objects.length} 个数学对象 · ${deck.slides.length} 个自定义步骤。`,
      });
      if (input.openWorkspace !== false) dispatchOpenMathStudio(doc.id);

      return {
        version: 1,
        permission: 'read',
        name: 'math_create_step_process',
        label: `推演故事板 · ${doc.title}`,
        summary: `已合成「${doc.title}」可交互多步故事板（${deck.objects.length} 个对象，${deck.slides.length} 步）`,
        result: {
          experimentId: doc.id,
          title: doc.title,
          kind: 'story-deck',
          objectCount: deck.objects.length,
          slideCount: deck.slides.length,
          slideTitles: deck.slides.map((s) => s.title),
        },
      };
    }

    // 2. Arbitrary K-Factor Matrix Chain
    const mcRaw = asRecord(input.matrixChain);
    if (kindRaw === 'matrix-chain' && mcRaw) {
      const rawFactors = Array.isArray(mcRaw.factors) ? mcRaw.factors : [];
      const dim: 2 | 3 = mcRaw.dimension === 3 ? 3 : 2;
      const sanitizedFactors: MatrixChainFactor[] = rawFactors
        .slice(0, 6)
        .map((f, idx) => {
          const fr = asRecord(f) ?? {};
          const mat = sanitizeMatrix3x3(fr.matrix) ?? [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ];
          return {
            id: `agent-mc-${idx + 1}`,
            label:
              typeof fr.label === 'string' && fr.label.trim()
                ? fr.label.trim()
                : `M${idx + 1}`,
            color:
              FORMULA_EXPRESSION_PALETTE[
                idx % FORMULA_EXPRESSION_PALETTE.length
              ]!,
            matrix: mat as Matrix3x3,
          };
        });
      processConfig.matrixChain =
        sanitizedFactors.length >= 2
          ? {
              dimension: dim,
              factors: sanitizedFactors,
              showReverseCompare: mcRaw.showReverseCompare !== false,
            }
          : createDefaultMatrixChainConfig();
    }

    const mmRaw = asRecord(input.matrixMultiply);
    if (mmRaw) {
      const matA = sanitizeMatrix3x3(mmRaw.matrixA);
      const matB = sanitizeMatrix3x3(mmRaw.matrixB);
      const inferredDim: 2 | 3 =
        mmRaw.dimension === 3 ||
        (Array.isArray(mmRaw.matrixA) && mmRaw.matrixA.length >= 3) ||
        (Array.isArray(mmRaw.matrixB) && mmRaw.matrixB.length >= 3)
          ? 3
          : 2;
      processConfig.matrixMultiply = {
        dimension: mmRaw.dimension === 2 ? 2 : inferredDim,
        matrixA: (matA ?? base.matrixMultiply.matrixA) as Matrix3x3,
        matrixB: (matB ?? base.matrixMultiply.matrixB) as Matrix3x3,
        showCommutativeCompare: mmRaw.showCommutativeCompare !== false,
      };
    }

    const svdRaw = asRecord(input.svdDecompose);
    if (svdRaw) {
      const mat = sanitizeMatrix3x3(svdRaw.matrix);
      processConfig.svdDecompose = {
        matrix: (mat ?? base.svdDecompose!.matrix) as Matrix3x3,
      };
    }

    const intRaw = asRecord(input.integralProcess);
    if (intRaw) {
      processConfig.integralProcess = {
        expression:
          typeof intRaw.expression === 'string' && intRaw.expression.trim()
            ? intRaw.expression.trim()
            : base.integralProcess.expression,
        a:
          typeof intRaw.a === 'number' && Number.isFinite(intRaw.a)
            ? intRaw.a
            : base.integralProcess.a,
        b:
          typeof intRaw.b === 'number' && Number.isFinite(intRaw.b)
            ? intRaw.b
            : base.integralProcess.b,
        subintervals:
          typeof intRaw.subintervals === 'number' &&
          Number.isFinite(intRaw.subintervals)
            ? Math.max(2, Math.min(12, Math.round(intRaw.subintervals)))
            : base.integralProcess.subintervals,
        method:
          intRaw.method === 'left' ||
          intRaw.method === 'right' ||
          intRaw.method === 'midpoint'
            ? intRaw.method
            : base.integralProcess.method,
      };
    }

    const tayRaw = asRecord(input.taylorExpansion);
    if (tayRaw) {
      processConfig.taylorExpansion = {
        expression:
          typeof tayRaw.expression === 'string' && tayRaw.expression.trim()
            ? tayRaw.expression.trim()
            : base.taylorExpansion.expression,
        center:
          typeof tayRaw.center === 'number' && Number.isFinite(tayRaw.center)
            ? tayRaw.center
            : base.taylorExpansion.center,
        maxOrder:
          typeof tayRaw.maxOrder === 'number' &&
          Number.isFinite(tayRaw.maxOrder)
            ? Math.max(2, Math.min(8, Math.round(tayRaw.maxOrder)))
            : base.taylorExpansion.maxOrder,
        xMin:
          typeof tayRaw.xMin === 'number' && Number.isFinite(tayRaw.xMin)
            ? tayRaw.xMin
            : base.taylorExpansion.xMin,
        xMax:
          typeof tayRaw.xMax === 'number' && Number.isFinite(tayRaw.xMax)
            ? tayRaw.xMax
            : base.taylorExpansion.xMax,
      };
    }

    const gRaw = asRecord(input.gaussianElimination);
    if (gRaw) {
      const dim: 2 | 3 =
        gRaw.dimension === 3 ||
        (Array.isArray(gRaw.augmented) && gRaw.augmented.length >= 3)
          ? 3
          : 2;
      const aug: [
        [number, number, number, number],
        [number, number, number, number],
        [number, number, number, number],
      ] = [
        [...base.gaussianElimination.augmented[0]] as [
          number,
          number,
          number,
          number,
        ],
        [...base.gaussianElimination.augmented[1]] as [
          number,
          number,
          number,
          number,
        ],
        [...base.gaussianElimination.augmented[2]] as [
          number,
          number,
          number,
          number,
        ],
      ];
      if (Array.isArray(gRaw.augmented)) {
        for (let r = 0; r < Math.min(dim, gRaw.augmented.length); r += 1) {
          const row = gRaw.augmented[r];
          if (!Array.isArray(row)) continue;
          if (dim === 2 && row.length >= 3) {
            aug[r]![0] = Number(row[0]) || 0;
            aug[r]![1] = Number(row[1]) || 0;
            aug[r]![2] = 0;
            aug[r]![3] = Number(row[row.length - 1]) || 0;
          } else if (row.length >= 4) {
            aug[r]![0] = Number(row[0]) || 0;
            aug[r]![1] = Number(row[1]) || 0;
            aug[r]![2] = Number(row[2]) || 0;
            aug[r]![3] = Number(row[3]) || 0;
          }
        }
      }
      processConfig.gaussianElimination = { dimension: dim, augmented: aug };
    }

    const trace = runMathProcess(processConfig);
    const domain: MathDomainKind =
      kindRaw === 'matrix-multiply' ||
      kindRaw === 'matrix-chain' ||
      kindRaw === 'svd-decompose' ||
      kindRaw === 'gaussian-elimination'
        ? 'linear-algebra'
        : 'calculus';
    const defaultTitle = trace.title;
    const title =
      typeof input.title === 'string' && input.title.trim()
        ? input.title.trim().slice(0, 160)
        : defaultTitle;

    const doc = createMathExperiment({
      title,
      domain,
      middleTab: 'process',
      engineMode: 'realtime',
      processConfig,
      notes:
        typeof input.notes === 'string' && input.notes.trim()
          ? input.notes.slice(0, 1000)
          : `元认知分步推演：共 ${trace.steps.length} 步，支持连续形变、阶段跳转与预测模式。`,
    });

    if (input.openWorkspace !== false) {
      dispatchOpenMathStudio(doc.id);
    }

    // Build exact deterministic verification data so Agent never hallucinates arithmetic
    let exactSummary: Record<string, unknown> = {};
    if (kindRaw === 'matrix-multiply') {
      const { dimension: dim, matrixA, matrixB } = processConfig.matrixMultiply;
      const ab = multiplyMat3(matrixA, matrixB);
      const ba = multiplyMat3(matrixB, matrixA);
      const sliceMat = (m: Matrix3x3) =>
        m.slice(0, dim).map((row) => row.slice(0, dim));
      const detA = detMat(matrixA, dim);
      const detB = detMat(matrixB, dim);
      const detAB = detMat(ab, dim);
      exactSummary = {
        dimension: dim,
        matrixA: sliceMat(matrixA),
        matrixB: sliceMat(matrixB),
        productAB: sliceMat(ab),
        productBA: sliceMat(ba),
        detA,
        detB,
        detAB,
        commutes: JSON.stringify(sliceMat(ab)) === JSON.stringify(sliceMat(ba)),
      };
    } else if (kindRaw === 'matrix-chain' && processConfig.matrixChain) {
      const mc = processConfig.matrixChain;
      const dim = mc.dimension;
      let acc: Matrix3x3 = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ];
      const factorDets: number[] = [];
      for (const f of mc.factors) {
        acc = multiplyMat3(f.matrix, acc);
        factorDets.push(detMat(f.matrix, dim));
      }
      exactSummary = {
        dimension: dim,
        factorCount: mc.factors.length,
        factorDets,
        finalMatrix: acc.slice(0, dim).map((row) => row.slice(0, dim)),
        finalDet: detMat(acc, dim),
      };
    } else if (kindRaw === 'svd-decompose') {
      const last = trace.steps[trace.steps.length - 1];
      if (last?.algebra.kind === 'svd-decompose') {
        const s2 = (m: Matrix3x3) => [
          [m[0][0], m[0][1]],
          [m[1][0], m[1][1]],
        ];
        exactSummary = {
          matrixA: s2(last.algebra.matrixA),
          U: s2(last.algebra.matrixU),
          sigma: [last.algebra.sigma1, last.algebra.sigma2],
          Vt: s2(last.algebra.matrixVt),
          conditionNumber: last.algebra.conditionNumber,
          detA: last.algebra.detA,
        };
      }
    } else {
      const last = trace.steps[trace.steps.length - 1];
      exactSummary = {
        finalTitle: last?.title ?? '',
        finalAlgebra: last?.algebra ?? null,
      };
    }

    return {
      version: 1,
      permission: 'read',
      name: 'math_create_step_process',
      label: `分步推演 · ${doc.title}`,
      summary: `已构建「${doc.title}」分步推演流程（共 ${trace.steps.length} 步、${trace.phases.length} 阶段）并打开推演步进页签`,
      result: {
        experimentId: doc.id,
        title: doc.title,
        kind: kindRaw,
        totalSteps: trace.steps.length,
        phases: trace.phases.map((p) => p.label),
        exact: exactSummary,
        opened: input.openWorkspace !== false,
      },
    };
  },

  async math_run_workflow(input, capabilities): Promise<AgentToolResult> {
    assertOnlyKeys(input, ['steps', 'openWorkspace']);
    if (!Array.isArray(input.steps) || input.steps.length === 0) {
      throw new Error('steps 必须为非空步骤数组');
    }
    const stepOutputs: Array<{
      index: number;
      op: string;
      summary: string;
      result: unknown;
    }> = [];
    let lastExperimentId: string | undefined;

    for (let idx = 0; idx < Math.min(8, input.steps.length); idx += 1) {
      const step = asRecord(input.steps[idx]);
      if (!step || typeof step.op !== 'string') {
        throw new Error(`第 ${idx + 1} 步缺少 op 字段`);
      }
      const args = { ...(asRecord(step.args) ?? {}) };
      if (
        lastExperimentId &&
        !args.experimentId &&
        (step.op === 'update_experiment' ||
          step.op === 'generate_python' ||
          step.op === 'compose_formula_scene')
      ) {
        args.experimentId = lastExperimentId;
      }
      args.openWorkspace = false;

      let res: AgentToolResult;
      switch (step.op) {
        case 'symbolic_diff':
          delete args.openWorkspace;
          res = await mathStudioHandlers.math_symbolic_diff(args, capabilities);
          break;
        case 'solve_domain':
          delete args.openWorkspace;
          res = await mathStudioHandlers.math_solve_domain(args, capabilities);
          break;
        case 'interpret_formula':
          delete args.openWorkspace;
          res = await mathStudioHandlers.math_interpret_formula(
            args,
            capabilities,
          );
          break;
        case 'compose_formula_scene':
          res = await mathStudioHandlers.math_compose_formula_scene(
            args,
            capabilities,
          );
          break;
        case 'create_step_process':
          res = await mathStudioHandlers.math_create_step_process(
            args,
            capabilities,
          );
          break;
        case 'create_experiment':
          res = await mathStudioHandlers.math_studio_create_experiment(
            args,
            capabilities,
          );
          break;
        case 'update_experiment':
          res = await mathStudioHandlers.math_studio_update_experiment(
            args,
            capabilities,
          );
          break;
        case 'generate_python':
          res = await mathStudioHandlers.math_generate_python_script(
            args,
            capabilities,
          );
          break;
        default:
          throw new Error(`不支持的流水线步骤操作：${step.op}`);
      }

      const rObj = asRecord(res.result);
      if (rObj && typeof rObj.experimentId === 'string') {
        lastExperimentId = rObj.experimentId;
      }
      stepOutputs.push({
        index: idx + 1,
        op: step.op,
        summary: res.summary,
        result: res.result,
      });
    }

    if (input.openWorkspace !== false) {
      dispatchOpenMathStudio(lastExperimentId);
    }

    return {
      version: 1,
      permission: 'read',
      name: 'math_run_workflow',
      label: `Math 组合流水线 (${stepOutputs.length} 步)`,
      summary: `已依次完成 ${stepOutputs.length} 步数学推导与可视化编排`,
      result: {
        experimentId: lastExperimentId ?? null,
        steps: stepOutputs,
      },
    };
  },
};
