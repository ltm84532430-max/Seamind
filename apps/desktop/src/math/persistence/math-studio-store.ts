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
  SEAMIND_MATH_STUDIO_CHANGED_EVENT,
  SEAMIND_MATH_STUDIO_OPEN_EVENT,
  type FormulaParameterItem,
  type MathDomainKind,
  type MathExperimentDoc,
  type MathFavoriteItem,
  type MathFolder,
  type MathStudioMiddleTab,
  type MathStudioVault,
} from '../domain/math-studio-types';
import { generatePythonCodeForExperiment } from '../solvers/python-codegen';
import {
  evaluateMatrixCells,
  matrixToLatex,
  parseNamedMatrixDef,
  pickNextAvailableMatrixName,
  serializeNamedMatrixDef,
} from '../solvers/matrix-algebra';
import {
  createDefaultMathProcessConfig,
  type MathProcessConfig,
} from '../step-through/math-process-types';
import {
  createDefaultCoordinateView,
  createSceneObjectByKind,
  getMathScenePresets,
  inferObjectKindFromRaw,
  MATH_OBJECT_KIND_BY_ID,
  migrateLegacyExpressionToSceneObject,
  type MathObjectKind,
  type MathSceneObject,
} from '../scene-graph/math-scene-types';

export const MATH_STUDIO_STORAGE_KEY = 'seamind:math-studio-vault:v1';
export const MATH_FAVORITES_STORAGE_KEY = 'seamind:math-favorites:v1';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function makeExperiment(
  partial: Partial<MathExperimentDoc> & {
    id: string;
    folderId: string;
    title: string;
    domain: MathDomainKind;
  },
): MathExperimentDoc {
  const now = Date.now();
  const base: MathExperimentDoc = {
    id: partial.id,
    folderId: partial.folderId,
    title: partial.title,
    domain: partial.domain,
    engineMode: partial.engineMode ?? 'realtime',
    middleTab:
      partial.middleTab ?? (partial.engineMode === 'python' ? 'python' : 'lab'),
    notes: partial.notes ?? '',
    calculus: { ...createDefaultCalculusConfig(), ...partial.calculus },
    linearAlgebra: {
      ...createDefaultLinearAlgebraConfig(),
      ...partial.linearAlgebra,
    },
    gradient3d: { ...createDefaultGradient3dConfig(), ...partial.gradient3d },
    probability: {
      ...createDefaultProbabilityConfig(),
      ...partial.probability,
    },
    graphTheory: {
      ...createDefaultGraphTheoryConfig(),
      ...partial.graphTheory,
    },
    vectorField3d: {
      ...createDefaultVectorField3dConfig(),
      ...partial.vectorField3d,
    },
    formulaExpressions:
      partial.formulaExpressions ?? createDefaultFormulaExpressions(),
    formulaParams: partial.formulaParams ?? createDefaultFormulaParams(),
    surfaceSections: partial.surfaceSections,
    fieldProblem: partial.fieldProblem,
    sceneObjects:
      partial.sceneObjects && partial.sceneObjects.length > 0
        ? partial.sceneObjects
        : (partial.formulaExpressions ?? createDefaultFormulaExpressions()).map(
            (expr, idx) => migrateLegacyExpressionToSceneObject(expr, idx),
          ),
    coordinateView:
      partial.coordinateView ?? createDefaultCoordinateView('cartesian-2d'),
    storyDeck: partial.storyDeck,
    processConfig: partial.processConfig
      ? {
          ...createDefaultMathProcessConfig(),
          ...partial.processConfig,
          matrixMultiply: {
            ...createDefaultMathProcessConfig().matrixMultiply,
            ...partial.processConfig.matrixMultiply,
          },
          svdDecompose: {
            ...createDefaultMathProcessConfig().svdDecompose!,
            ...partial.processConfig.svdDecompose,
          },
          integralProcess: {
            ...createDefaultMathProcessConfig().integralProcess,
            ...partial.processConfig.integralProcess,
          },
          taylorExpansion: {
            ...createDefaultMathProcessConfig().taylorExpansion,
            ...partial.processConfig.taylorExpansion,
          },
          gaussianElimination: {
            ...createDefaultMathProcessConfig().gaussianElimination,
            ...partial.processConfig.gaussianElimination,
          },
        }
      : createDefaultMathProcessConfig(),
    pythonCode: partial.pythonCode ?? '',
    pythonCustomized: partial.pythonCustomized ?? false,
    createdAt: partial.createdAt ?? now,
    updatedAt: partial.updatedAt ?? now,
  };
  if (!base.pythonCode) {
    base.pythonCode = generatePythonCodeForExperiment(base);
  }
  return base;
}

export function createSeedMathStudioVault(): MathStudioVault {
  const now = Date.now();
  const folders: MathFolder[] = [
    {
      id: 'mf-calculus',
      name: '微积分与积分',
      domainHint: 'calculus',
      createdAt: now,
    },
    {
      id: 'mf-linalg',
      name: '线性代数与矩阵',
      domainHint: 'linear-algebra',
      createdAt: now,
    },
    {
      id: 'mf-gradient',
      name: '曲面与梯度下降',
      domainHint: 'gradient-3d',
      createdAt: now,
    },
    {
      id: 'mf-prob',
      name: '概率论与随机过程',
      domainHint: 'probability',
      createdAt: now,
    },
    {
      id: 'mf-graph',
      name: '图论与离散结构',
      domainHint: 'graph-theory',
      createdAt: now,
    },
    {
      id: 'mf-vector',
      name: '三维向量场',
      domainHint: 'vector-field-3d',
      createdAt: now,
    },
  ];

  const experiments: MathExperimentDoc[] = [
    makeExperiment({
      id: 'me-proc-matrix-mul',
      folderId: 'mf-linalg',
      title: '矩阵乘法 A·B 分步几何推演',
      domain: 'linear-algebra',
      middleTab: 'process',
      notes:
        '按步骤演进矩阵乘法 C = A · B：先看单位基底 I，再施加右乘矩阵 B，再在 B 的残影上叠加左乘矩阵 A，逐格展开行×列点积并对比 B·A 的不可交换性。',
      processConfig: createDefaultMathProcessConfig(),
    }),
    makeExperiment({
      id: 'me-proc-svd',
      folderId: 'mf-linalg',
      title: 'SVD 奇异值分解 UΣVᵀ 分步推演',
      domain: 'linear-algebra',
      middleTab: 'process',
      notes:
        '将任意 2×2 变换拆解为「正交旋转 Vᵀ → 主轴拉伸 Σ → 正交旋转 U」三阶段动画，保留上步残影并直观理解奇异值与条件数。',
      processConfig: {
        ...createDefaultMathProcessConfig(),
        kind: 'svd-decompose',
      },
    }),
    makeExperiment({
      id: 'me-proc-integral',
      folderId: 'mf-calculus',
      title: '定积分微元四阶段分步推演',
      domain: 'calculus',
      middleTab: 'process',
      notes:
        '逐阶段拆解定积分的元认知过程：锁定区间 → 切分步宽 Δx → 逐块累积矩形面积并绘制 F(x) → 细分逼近极限。',
      processConfig: {
        ...createDefaultMathProcessConfig(),
        kind: 'integral-process',
      },
    }),
    makeExperiment({
      id: 'me-proc-gauss',
      folderId: 'mf-linalg',
      title: '高斯消元初等行变换推演',
      domain: 'linear-algebra',
      middleTab: 'process',
      notes:
        '逐步执行选主元、归一、向前消元与回代，同时在右侧几何视图中验证方程直线始终绕唯一不变交点旋转。',
      processConfig: {
        ...createDefaultMathProcessConfig(),
        kind: 'gaussian-elimination',
      },
    }),
    makeExperiment({
      id: 'me-riemann-integral',
      folderId: 'mf-calculus',
      title: '定积分与黎曼和逼近',
      domain: 'calculus',
      notes: '拖动细分数 n 观察左/中/右黎曼矩形和收敛到辛普森数值积分的过程。',
      calculus: {
        ...createDefaultCalculusConfig(),
        mode: 'integral',
        expression: 'sin(x) + 0.12 * x^2 + 1.1',
        xMin: -3,
        xMax: 6,
        integralA: 0,
        integralB: 4.2,
        riemannSteps: 14,
        riemannMethod: 'midpoint',
      },
    }),
    makeExperiment({
      id: 'me-tangent-deriv',
      folderId: 'mf-calculus',
      title: '导数切线与曲率变化',
      domain: 'calculus',
      notes: '拖动切点 x₀ 观察切线斜率 f′(x₀) 与导函数曲线的同步联动。',
      calculus: {
        ...createDefaultCalculusConfig(),
        mode: 'tangent',
        expression: '0.25 * x^3 - x + 0.6 * sin(2 * x)',
        xMin: -3.5,
        xMax: 3.5,
        tangentX: 1.1,
      },
    }),
    makeExperiment({
      id: 'me-fourier-series',
      folderId: 'mf-calculus',
      title: '傅里叶级数与吉布斯现象',
      domain: 'calculus',
      notes: '增加谐波阶数 N，观察正弦叠加逼近方波/锯齿波及其间断点过冲。',
      calculus: {
        ...createDefaultCalculusConfig(),
        mode: 'fourier',
        xMin: -Math.PI * 1.5,
        xMax: Math.PI * 1.5,
        fourierWave: 'square',
        fourierTerms: 7,
      },
    }),
    makeExperiment({
      id: 'me-taylor-formula',
      folderId: 'mf-calculus',
      title: '泰勒展开与导数叠加（公式工坊）',
      domain: 'calculus',
      middleTab: 'formula',
      notes:
        '拖动自动参数滑块 a、k，实时观察函数曲线、一阶符号导数与多阶泰勒逼近的贴合度。',
      formulaExpressions: [
        {
          id: 'ty-1',
          raw: 'a * sin(k * x)',
          color: FORMULA_EXPRESSION_PALETTE[0],
          visible: true,
        },
        {
          id: 'ty-2',
          raw: 'd/dx (a * sin(k * x))',
          color: FORMULA_EXPRESSION_PALETTE[1],
          visible: true,
        },
        {
          id: 'ty-3',
          raw: 'a * (k * x - (k * x)^3 / 6 + (k * x)^5 / 120)',
          color: FORMULA_EXPRESSION_PALETTE[2],
          visible: true,
        },
      ],
      formulaParams: [
        { name: 'a', value: 1.2, min: -3, max: 3, step: 0.1 },
        { name: 'k', value: 1.0, min: 0.2, max: 3, step: 0.1 },
      ],
    }),
    makeExperiment({
      id: 'me-heart-polar-formula',
      folderId: 'mf-calculus',
      title: '心形隐函数与极坐标玫瑰（公式工坊）',
      domain: 'calculus',
      middleTab: 'formula',
      notes:
        'Marching Squares 实时隐函数等值线叠加极坐标曲线，支持自由参数实时变形。',
      formulaExpressions: [
        {
          id: 'hp-1',
          raw: '(x^2 + y^2 - a)^3 - x^2 * y^3 = 0',
          color: FORMULA_EXPRESSION_PALETTE[4],
          visible: true,
        },
        {
          id: 'hp-2',
          raw: 'r(theta) = 1.6 * cos(k * theta)',
          color: FORMULA_EXPRESSION_PALETTE[0],
          visible: true,
        },
      ],
      formulaParams: [
        { name: 'a', value: 1.0, min: 0.4, max: 2.2, step: 0.05 },
        { name: 'k', value: 3, min: 1, max: 7, step: 1 },
      ],
    }),
    makeExperiment({
      id: 'me-linalg-svd',
      folderId: 'mf-linalg',
      title: 'SVD 奇异值分解：单位圆 → 椭圆',
      domain: 'linear-algebra',
      notes:
        '观察任意 2×2 矩阵如何将单位圆映射为半轴为 σ₁、σ₂ 的椭圆，理解奇异值与条件数几何本质。',
      linearAlgebra: {
        ...createDefaultLinearAlgebraConfig(),
        dimension: 2,
        matrix: [
          [1.9, 0.9, 0],
          [0.3, 0.85, 0],
          [0, 0, 1],
        ],
        showSvdEllipse: true,
        showEigenvectors: true,
        t: 1,
      },
    }),
    makeExperiment({
      id: 'me-prob-clt',
      folderId: 'mf-prob',
      title: '中心极限定理 (CLT) 实时收敛实验',
      domain: 'probability',
      notes:
        '从高度偏态的指数/双峰/骰子母分布反复抽样，观察样本均值随样本容量 n 增大迅速收敛为正态分布。',
      probability: {
        ...createDefaultProbabilityConfig(),
        mode: 'clt',
        cltParent: 'exponential',
        cltSampleSize: 10,
        cltDraws: 1500,
      },
    }),
    makeExperiment({
      id: 'me-linalg-2d',
      folderId: 'mf-linalg',
      title: '2×2 矩阵变换与特征向量',
      domain: 'linear-algebra',
      notes:
        '修改矩阵元素或拖动插值滑块 t，观察空间网格变形、特征直线与行列式面积倍率。',
      linearAlgebra: {
        ...createDefaultLinearAlgebraConfig(),
        dimension: 2,
        matrix: [
          [1.8, 0.6, 0],
          [0.5, 1.1, 0],
          [0, 0, 1],
        ],
        t: 1,
      },
    }),
    makeExperiment({
      id: 'me-linalg-3d',
      folderId: 'mf-linalg',
      title: '3×3 三维空间线性变换',
      domain: 'linear-algebra',
      notes: '展示单位立方体在三维矩阵作用下的剪切与体积缩放（|det A|）。',
      linearAlgebra: {
        ...createDefaultLinearAlgebraConfig(),
        dimension: 3,
        matrix: [
          [1.4, 0.35, 0],
          [0.2, 1.1, 0.4],
          [0, -0.25, 1.25],
        ],
        t: 1,
        vectors: [
          { id: 'v1', label: 'u₁', coords: [1, 0.8, 0.6], color: '#f59e0b' },
          { id: 'v2', label: 'u₂', coords: [-0.8, 1.1, 0.9], color: '#ec4899' },
        ],
      },
    }),
    makeExperiment({
      id: 'me-grad-compare',
      folderId: 'mf-gradient',
      title: '3D 损失曲面：SGD vs Momentum vs Adam',
      domain: 'gradient-3d',
      notes:
        '在同一非凸损失曲面上同步对比三种机器学习优化器的收敛轨迹与当前切平面。',
      gradient3d: createDefaultGradient3dConfig(),
    }),
    makeExperiment({
      id: 'me-grad-saddle',
      folderId: 'mf-gradient',
      title: '双曲鞍面与梯度逃逸',
      domain: 'gradient-3d',
      notes:
        '在鞍面 z = 0.35(x² - y²) + 0.08(x⁴ + y⁴) 观察优化器沿主曲率方向逃离鞍点。',
      gradient3d: {
        ...createDefaultGradient3dConfig(),
        expression: '0.32 * (x^2 - y^2) + 0.06 * (x^4 + y^4)',
        startX: -1.8,
        startY: 0.35,
        learningRate: 0.1,
        steps: 50,
        currentStep: 50,
      },
    }),
    makeExperiment({
      id: 'me-prob-normal',
      folderId: 'mf-prob',
      title: '正态分布区间概率与蒙特卡洛',
      domain: 'probability',
      notes:
        '动态调整均值 μ、标准差 σ 与阴影区间 [a, b]，对比理论密度与蒙特卡洛抽样直方图。',
      probability: createDefaultProbabilityConfig(),
    }),
    makeExperiment({
      id: 'me-prob-beta',
      folderId: 'mf-prob',
      title: 'Beta 贝叶斯后验分布演化',
      domain: 'probability',
      notes:
        '调整 α（成功次数）与 β（失败次数）观察 [0, 1] 上先验到后验的收敛形态。',
      probability: {
        ...createDefaultProbabilityConfig(),
        distribution: 'beta',
        alpha: 5,
        beta: 2.2,
        rangeA: 0.5,
        rangeB: 0.9,
        monteCarloSamples: 1500,
      },
    }),
    makeExperiment({
      id: 'me-graph-dijkstra',
      folderId: 'mf-graph',
      title: 'Dijkstra 单源最短路径步进',
      domain: 'graph-theory',
      notes:
        '逐步播放 Dijkstra 松弛过程，支持拖拽调整节点位置并直接编辑边权列表。',
      graphTheory: createDefaultGraphTheoryConfig(),
    }),
    makeExperiment({
      id: 'me-graph-prim',
      folderId: 'mf-graph',
      title: 'Prim 最小生成树 (MST)',
      domain: 'graph-theory',
      notes: '动态观察贪心切分定理如何逐条选入最小割边构成最小生成树。',
      graphTheory: {
        ...createDefaultGraphTheoryConfig(),
        algorithm: 'prim',
        currentStep: 0,
      },
    }),
    makeExperiment({
      id: 'me-vec3d-vortex',
      folderId: 'mf-vector',
      title: '三维螺旋涡旋向量场',
      domain: 'vector-field-3d',
      notes:
        'F(x, y, z) = (-y, x, 0.35 sin(x)cos(y) - 0.15z) 的空间箭头与 RK4 流线可视化。',
      vectorField3d: createDefaultVectorField3dConfig(),
    }),
    (() => {
      const polarPreset = getMathScenePresets()[0]!;
      return makeExperiment({
        id: 'me-mathbox-polar-bend',
        folderId: 'mf-calculus',
        title: '极坐标连续弯曲展开',
        domain: 'calculus',
        middleTab: 'formula',
        notes:
          '拖动弯曲度 Bend 0→1，实时体验笛卡尔正弦波如何连续卷曲成极坐标玫瑰曲线。',
        sceneObjects: polarPreset.objects,
        coordinateView: polarPreset.view,
        formulaParams: polarPreset.params,
      });
    })(),
    (() => {
      const lorenzPreset = getMathScenePresets()[1]!;
      return makeExperiment({
        id: 'me-mathbox-lorenz-ode',
        folderId: 'mf-vector',
        title: '洛伦兹混沌吸引子 (ODE)',
        domain: 'vector-field-3d',
        middleTab: 'formula',
        notes:
          '双微扰初值 RK4 轨线与渐隐历史尾迹，直观呈现混沌系统的蝴蝶效应。',
        sceneObjects: lorenzPreset.objects,
        coordinateView: lorenzPreset.view,
        formulaParams: lorenzPreset.params,
      });
    })(),
  ];

  return {
    version: 1,
    folders,
    experiments,
    activeExperimentId: experiments[0]!.id,
  };
}

let memoryFallbackVault: MathStudioVault | null = null;
// Compare the persisted bytes on each read so other windows still invalidate
// the snapshot. Local edits preserve the identities of untouched scene objects.
let storedVaultText: string | null = null;

export function resetMathStudioVaultForTest(): void {
  memoryFallbackVault = null;
  storedVaultText = null;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(MATH_STUDIO_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

const MATH_VAULT_SYNC_CHANNEL = 'seamind:math-vault-sync:v1';
let isSyncingFromPeer = false;

function notifyVaultChanged(fromPeer = false): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SEAMIND_MATH_STUDIO_CHANGED_EVENT));
    if (!fromPeer && typeof BroadcastChannel !== 'undefined') {
      try {
        const ch = new BroadcastChannel(MATH_VAULT_SYNC_CHANNEL);
        ch.postMessage({ updatedAt: Date.now() });
        ch.close();
      } catch {
        // ignore broadcast errors
      }
    }
  }
}

export function loadMathStudioVault(): MathStudioVault {
  try {
    const raw =
      typeof localStorage !== 'undefined'
        ? localStorage.getItem(MATH_STUDIO_STORAGE_KEY)
        : null;
    if (raw) {
      if (raw === storedVaultText && memoryFallbackVault)
        return memoryFallbackVault;
      const parsed = JSON.parse(raw) as Partial<MathStudioVault>;
      if (
        parsed &&
        Array.isArray(parsed.folders) &&
        Array.isArray(parsed.experiments) &&
        parsed.experiments.length > 0
      ) {
        const normalizedExperiments = parsed.experiments.map((rawExp) =>
          makeExperiment(rawExp),
        );
        const activeId =
          typeof parsed.activeExperimentId === 'string' &&
          normalizedExperiments.some((e) => e.id === parsed.activeExperimentId)
            ? parsed.activeExperimentId
            : normalizedExperiments[0]!.id;
        const vault: MathStudioVault = {
          version: 1,
          folders: parsed.folders,
          experiments: normalizedExperiments,
          activeExperimentId: activeId,
        };
        memoryFallbackVault = vault;
        storedVaultText = raw;
        return vault;
      }
    }
  } catch {
    // fallback below
  }
  if (memoryFallbackVault) return memoryFallbackVault;
  const seeded = createSeedMathStudioVault();
  saveMathStudioVault(seeded);
  return seeded;
}

export function saveMathStudioVault(vault: MathStudioVault): void {
  memoryFallbackVault = vault;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = JSON.stringify(vault);
      localStorage.setItem(MATH_STUDIO_STORAGE_KEY, raw);
      storedVaultText = raw;
    }
  } catch {
    // ignore storage quota errors
  }
  notifyVaultChanged(isSyncingFromPeer);
}

export function createMathFolder(
  name: string,
  domainHint?: MathDomainKind,
): MathFolder {
  const vault = loadMathStudioVault();
  const folder: MathFolder = {
    id: makeId('mf'),
    name: name.trim() || '新建数学分区',
    domainHint,
    createdAt: Date.now(),
  };
  saveMathStudioVault({
    ...vault,
    folders: [...vault.folders, folder],
  });
  return folder;
}

export function renameMathFolder(folderId: string, name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  const vault = loadMathStudioVault();
  let found = false;
  const folders = vault.folders.map((f) => {
    if (f.id === folderId) {
      found = true;
      return { ...f, name: trimmed };
    }
    return f;
  });
  if (!found) return false;
  saveMathStudioVault({ ...vault, folders });
  return true;
}

export function deleteMathFolder(folderId: string): boolean {
  const vault = loadMathStudioVault();
  if (vault.folders.length <= 1) return false;
  const remainingFolders = vault.folders.filter((f) => f.id !== folderId);
  if (remainingFolders.length === vault.folders.length) return false;
  const fallbackFolderId = remainingFolders[0]!.id;
  const experiments = vault.experiments.map((e) =>
    e.folderId === folderId ? { ...e, folderId: fallbackFolderId } : e,
  );
  saveMathStudioVault({
    ...vault,
    folders: remainingFolders,
    experiments,
  });
  return true;
}

export interface CreateMathExperimentInput {
  title: string;
  domain: MathDomainKind;
  folderId?: string;
  engineMode?: 'realtime' | 'python';
  middleTab?: MathStudioMiddleTab;
  notes?: string;
  calculus?: Partial<MathExperimentDoc['calculus']>;
  linearAlgebra?: Partial<MathExperimentDoc['linearAlgebra']>;
  gradient3d?: Partial<MathExperimentDoc['gradient3d']>;
  probability?: Partial<MathExperimentDoc['probability']>;
  graphTheory?: Partial<MathExperimentDoc['graphTheory']>;
  vectorField3d?: Partial<MathExperimentDoc['vectorField3d']>;
  formulaExpressions?: MathExperimentDoc['formulaExpressions'];
  formulaParams?: MathExperimentDoc['formulaParams'];
  sceneObjects?: MathExperimentDoc['sceneObjects'];
  coordinateView?: MathExperimentDoc['coordinateView'];
  storyDeck?: MathExperimentDoc['storyDeck'];
  processConfig?: Partial<MathProcessConfig>;
  pythonCode?: string;
}

export function createMathExperiment(
  input: CreateMathExperimentInput,
): MathExperimentDoc {
  const vault = loadMathStudioVault();
  let folderId = input.folderId;
  if (!folderId || !vault.folders.some((f) => f.id === folderId)) {
    const matched = vault.folders.find((f) => f.domainHint === input.domain);
    folderId = matched?.id ?? vault.folders[0]?.id ?? 'mf-calculus';
  }
  const doc = makeExperiment({
    id: makeId('me'),
    folderId,
    title:
      input.title.trim() || `${MATH_DOMAIN_BY_KIND[input.domain].label}实验`,
    domain: input.domain,
    engineMode: input.engineMode ?? 'realtime',
    middleTab:
      input.middleTab ?? (input.engineMode === 'python' ? 'python' : 'lab'),
    notes: input.notes ?? '',
    formulaExpressions: input.formulaExpressions,
    formulaParams: input.formulaParams,
    sceneObjects: input.sceneObjects,
    coordinateView: input.coordinateView,
    storyDeck: input.storyDeck,
    processConfig: input.processConfig
      ? {
          ...createDefaultMathProcessConfig(),
          ...input.processConfig,
          matrixMultiply: {
            ...createDefaultMathProcessConfig().matrixMultiply,
            ...input.processConfig.matrixMultiply,
          },
          matrixChain:
            input.processConfig.matrixChain ??
            createDefaultMathProcessConfig().matrixChain,
          svdDecompose: {
            ...createDefaultMathProcessConfig().svdDecompose!,
            ...input.processConfig.svdDecompose,
          },
          integralProcess: {
            ...createDefaultMathProcessConfig().integralProcess,
            ...input.processConfig.integralProcess,
          },
          taylorExpansion: {
            ...createDefaultMathProcessConfig().taylorExpansion,
            ...input.processConfig.taylorExpansion,
          },
          gaussianElimination: {
            ...createDefaultMathProcessConfig().gaussianElimination,
            ...input.processConfig.gaussianElimination,
          },
        }
      : undefined,
    calculus: input.calculus
      ? { ...createDefaultCalculusConfig(), ...input.calculus }
      : undefined,
    linearAlgebra: input.linearAlgebra
      ? { ...createDefaultLinearAlgebraConfig(), ...input.linearAlgebra }
      : undefined,
    gradient3d: input.gradient3d
      ? { ...createDefaultGradient3dConfig(), ...input.gradient3d }
      : undefined,
    probability: input.probability
      ? { ...createDefaultProbabilityConfig(), ...input.probability }
      : undefined,
    graphTheory: input.graphTheory
      ? { ...createDefaultGraphTheoryConfig(), ...input.graphTheory }
      : undefined,
    vectorField3d: input.vectorField3d
      ? { ...createDefaultVectorField3dConfig(), ...input.vectorField3d }
      : undefined,
    pythonCode: input.pythonCode,
    pythonCustomized: Boolean(input.pythonCode),
  });
  saveMathStudioVault({
    ...vault,
    experiments: [doc, ...vault.experiments],
    activeExperimentId: doc.id,
  });
  return doc;
}

export function updateMathExperiment(
  experimentId: string,
  updater: (prev: MathExperimentDoc) => MathExperimentDoc,
): MathExperimentDoc | null {
  const vault = loadMathStudioVault();
  let updatedDoc: MathExperimentDoc | null = null;
  const experiments = vault.experiments.map((doc) => {
    if (doc.id !== experimentId) return doc;
    const next = updater(doc);
    const syncedCode = next.pythonCustomized
      ? next.pythonCode
      : generatePythonCodeForExperiment(next);
    updatedDoc = {
      ...next,
      pythonCode: syncedCode,
      updatedAt: Date.now(),
    };
    return updatedDoc;
  });
  if (!updatedDoc) return null;
  saveMathStudioVault({ ...vault, experiments });
  return updatedDoc;
}

export function deleteMathExperiment(experimentId: string): boolean {
  const vault = loadMathStudioVault();
  if (vault.experiments.length <= 1) return false;
  const remaining = vault.experiments.filter((e) => e.id !== experimentId);
  if (remaining.length === vault.experiments.length) return false;
  const activeExperimentId =
    vault.activeExperimentId === experimentId
      ? remaining[0]!.id
      : vault.activeExperimentId;
  saveMathStudioVault({
    ...vault,
    experiments: remaining,
    activeExperimentId,
  });
  return true;
}

export function moveMathExperiment(
  experimentId: string,
  targetFolderId: string,
): boolean {
  const vault = loadMathStudioVault();
  if (!vault.folders.some((f) => f.id === targetFolderId)) return false;
  let changed = false;
  const experiments = vault.experiments.map((e) => {
    if (e.id === experimentId && e.folderId !== targetFolderId) {
      changed = true;
      return { ...e, folderId: targetFolderId, updatedAt: Date.now() };
    }
    return e;
  });
  if (!changed) return false;
  saveMathStudioVault({ ...vault, experiments });
  return true;
}

export function duplicateMathExperiment(
  experimentId: string,
): MathExperimentDoc | null {
  const vault = loadMathStudioVault();
  const src = vault.experiments.find((e) => e.id === experimentId);
  if (!src) return null;
  const copy = makeExperiment({
    ...src,
    id: makeId('me'),
    title: `${src.title}（副本）`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  saveMathStudioVault({
    ...vault,
    experiments: [copy, ...vault.experiments],
    activeExperimentId: copy.id,
  });
  return copy;
}

export function setActiveMathExperiment(experimentId: string): void {
  const vault = loadMathStudioVault();
  if (!vault.experiments.some((e) => e.id === experimentId)) return;
  if (vault.activeExperimentId === experimentId) return;
  saveMathStudioVault({ ...vault, activeExperimentId: experimentId });
}

export function dispatchOpenMathStudio(experimentId?: string): void {
  if (experimentId) setActiveMathExperiment(experimentId);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(SEAMIND_MATH_STUDIO_OPEN_EVENT, {
        detail: { experimentId },
      }),
    );
  }
}

export function subscribeMathStudio(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === MATH_STUDIO_STORAGE_KEY ||
      event.key === MATH_FAVORITES_STORAGE_KEY
    ) {
      isSyncingFromPeer = true;
      try {
        listener();
      } finally {
        isSyncingFromPeer = false;
      }
    }
  };
  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(MATH_VAULT_SYNC_CHANNEL);
      channel.onmessage = () => {
        isSyncingFromPeer = true;
        try {
          listener();
        } finally {
          isSyncingFromPeer = false;
        }
      };
    } catch {
      channel = null;
    }
  }
  window.addEventListener(SEAMIND_MATH_STUDIO_CHANGED_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(SEAMIND_MATH_STUDIO_CHANGED_EVENT, listener);
    window.removeEventListener('storage', onStorage);
    channel?.close();
  };
}

/* ==========================================================================
   Math Function & Object Favorites Library (Persistent + Cross-Window Sync)
   ========================================================================== */

export function cloneMathSceneObject(obj: MathSceneObject): MathSceneObject {
  return {
    ...obj,
    style: { ...obj.style },
    domain: { ...obj.domain },
    matrixData: obj.matrixData
      ? {
          ...obj.matrixData,
          matrix: [
            [...obj.matrixData.matrix[0]] as [number, number, number],
            [...obj.matrixData.matrix[1]] as [number, number, number],
            [...obj.matrixData.matrix[2]] as [number, number, number],
          ],
        }
      : undefined,
    vectorData: obj.vectorData
      ? {
          ...obj.vectorData,
          origin: [...obj.vectorData.origin] as [number, number, number],
          tip: [...obj.vectorData.tip] as [number, number, number],
        }
      : undefined,
    pointPlaneData: obj.pointPlaneData
      ? {
          ...obj.pointPlaneData,
          coords: [...obj.pointPlaneData.coords] as [number, number, number],
          normal: [...obj.pointPlaneData.normal] as [number, number, number],
        }
      : undefined,
    odeData: obj.odeData
      ? {
          ...obj.odeData,
          initial: [...obj.odeData.initial] as [number, number, number],
        }
      : undefined,
  };
}

export function getMathFavoriteSignature(
  obj: Pick<MathSceneObject, 'kind' | 'raw' | 'odeData' | 'pointPlaneData'>,
): string {
  const normRaw = obj.raw.trim().replace(/\s+/g, ' ');
  if (obj.kind === 'ode-system' && obj.odeData) {
    return `${obj.kind}::${obj.odeData.dxExpr.trim()}|${obj.odeData.dyExpr.trim()}|${obj.odeData.dzExpr.trim()}`;
  }
  if (obj.kind === 'point-plane' && !normRaw && obj.pointPlaneData) {
    const pp = obj.pointPlaneData;
    return `${obj.kind}::${pp.mode}:${pp.normal.join(',')}:${pp.rhs}:${pp.coords.join(',')}`;
  }
  return `${obj.kind}::${normRaw}`;
}

export function createSeedMathFavorites(): MathFavoriteItem[] {
  const now = Date.now();
  return [
    {
      id: 'mfav-gaussian',
      title: '高斯钟形曲线',
      note: '概率密度与核函数常用原型',
      kind: 'explicit-2d',
      latex: 'y = e^{-a x^2}',
      object: createSceneObjectByKind('explicit-2d', 0, {
        id: 'fav-obj-gaussian',
        label: '高斯钟形曲线',
        raw: 'exp(-a * x^2)',
        color: FORMULA_EXPRESSION_PALETTE[0],
      }),
      params: [{ name: 'a', value: 0.5, min: 0.1, max: 4, step: 0.05 }],
      createdAt: now - 6000,
      updatedAt: now - 6000,
    },
    {
      id: 'mfav-damped-wave',
      title: '阻尼简谐振荡',
      note: '控制理论与二阶系统衰减波形',
      kind: 'explicit-2d',
      latex: 'y = e^{-0.25x}\\sin(k x)',
      object: createSceneObjectByKind('explicit-2d', 1, {
        id: 'fav-obj-damped',
        label: '阻尼简谐振荡',
        raw: 'exp(-0.25 * x) * sin(k * x)',
        color: FORMULA_EXPRESSION_PALETTE[2],
      }),
      params: [{ name: 'k', value: 2.4, min: 0.5, max: 8, step: 0.1 }],
      createdAt: now - 5000,
      updatedAt: now - 5000,
    },
    {
      id: 'mfav-heart-implicit',
      title: '心形隐函数',
      note: '等值线 F(x,y)=0 经典代数曲线',
      kind: 'implicit-2d',
      latex: '(x^2 + y^2 - a)^3 - x^2 y^3 = 0',
      object: createSceneObjectByKind('implicit-2d', 4, {
        id: 'fav-obj-heart',
        label: '心形隐函数',
        raw: '(x^2 + y^2 - a)^3 - x^2 * y^3 = 0',
        color: FORMULA_EXPRESSION_PALETTE[4],
      }),
      params: [{ name: 'a', value: 1.0, min: 0.4, max: 2.4, step: 0.05 }],
      createdAt: now - 4000,
      updatedAt: now - 4000,
    },
    {
      id: 'mfav-saddle-3d',
      title: '双曲抛物面（马鞍面）',
      note: '多元微积分鞍点几何模型',
      kind: 'surface-3d',
      latex: 'z = 0.25 a (x^2 - y^2)',
      object: createSceneObjectByKind('surface-3d', 3, {
        id: 'fav-obj-saddle',
        label: '双曲马鞍面',
        raw: 'z = 0.25 * a * (x^2 - y^2)',
        color: FORMULA_EXPRESSION_PALETTE[3],
      }),
      params: [{ name: 'a', value: 1.0, min: -2.5, max: 2.5, step: 0.1 }],
      createdAt: now - 3000,
      updatedAt: now - 3000,
    },
    {
      id: 'mfav-matrix-3d',
      title: '3×3 三维剪切矩阵',
      note: '拖入即可观察三维平行六面体变换与特征方向',
      kind: 'matrix-transform',
      latex:
        'A = \\begin{bmatrix} 1.4 & 0.4 & 0 \\\\ 0.2 & 1.1 & 0.35 \\\\ 0 & -0.25 & 1.25 \\end{bmatrix}',
      object: createSceneObjectByKind('matrix-transform', 1, {
        id: 'fav-obj-mat3',
        label: '矩阵 A (3×3)',
        raw: 'A = [[1.4, 0.4, 0], [0.2, 1.1, 0.35], [0, -0.25, 1.25]]',
        color: FORMULA_EXPRESSION_PALETTE[1],
        matrixData: {
          dimension: 3,
          matrix: [
            [1.4, 0.4, 0],
            [0.2, 1.1, 0.35],
            [0, -0.25, 1.25],
          ],
          t: 1,
          showGrid: true,
          showUnitRegion: true,
          showSvd: true,
          showEigen: true,
        },
      }),
      createdAt: now - 2000,
      updatedAt: now - 2000,
    },
    {
      id: 'mfav-space-plane',
      title: '三维斜平面与法向量',
      note: '附带原点贯穿法向量与垂足标注',
      kind: 'point-plane',
      latex: '0.6x - 1.2y + 1.5z = 1.8',
      object: createSceneObjectByKind('point-plane', 0, {
        id: 'fav-obj-plane',
        label: '三维斜平面',
        raw: '0.6x - 1.2y + 1.5z = 1.8',
        color: FORMULA_EXPRESSION_PALETTE[0],
        pointPlaneData: {
          mode: 'plane',
          coords: [0, 0, 0],
          normal: [0.6, -1.2, 1.5],
          rhs: 1.8,
          showNormal: true,
        },
      }),
      createdAt: now - 1000,
      updatedAt: now - 1000,
    },
  ];
}

let memoryFallbackFavorites: MathFavoriteItem[] | null = null;
let storedFavoritesText: string | null = null;

export function resetMathFavoritesForTest(): void {
  memoryFallbackFavorites = null;
  storedFavoritesText = null;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(MATH_FAVORITES_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function loadMathFavorites(): MathFavoriteItem[] {
  try {
    const raw =
      typeof localStorage !== 'undefined'
        ? localStorage.getItem(MATH_FAVORITES_STORAGE_KEY)
        : null;
    if (raw !== null) {
      if (raw === storedFavoritesText && memoryFallbackFavorites)
        return memoryFallbackFavorites;
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const valid = parsed.filter(
          (item): item is MathFavoriteItem =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as MathFavoriteItem).id === 'string' &&
            typeof (item as MathFavoriteItem).kind === 'string' &&
            Boolean((item as MathFavoriteItem).object),
        );
        memoryFallbackFavorites = valid;
        storedFavoritesText = raw;
        return valid;
      }
    }
  } catch {
    // fallback below
  }
  if (memoryFallbackFavorites !== null) return memoryFallbackFavorites;
  const seeded = createSeedMathFavorites();
  saveMathFavorites(seeded);
  return seeded;
}

export function saveMathFavorites(items: MathFavoriteItem[]): void {
  memoryFallbackFavorites = items;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = JSON.stringify(items);
      localStorage.setItem(MATH_FAVORITES_STORAGE_KEY, raw);
      storedFavoritesText = raw;
    }
  } catch {
    // ignore storage quota errors
  }
  notifyVaultChanged(isSyncingFromPeer);
}

export interface AddMathFavoriteInput {
  object: MathSceneObject;
  latex?: string;
  title?: string;
  note?: string;
  params?: FormulaParameterItem[];
}

export function findMatchingMathFavorite(
  obj: Pick<MathSceneObject, 'kind' | 'raw' | 'odeData' | 'pointPlaneData'>,
  favorites?: MathFavoriteItem[],
): MathFavoriteItem | undefined {
  const list = favorites ?? loadMathFavorites();
  const targetSig = getMathFavoriteSignature(obj);
  return list.find((fav) => getMathFavoriteSignature(fav.object) === targetSig);
}

export function addMathFavorite(input: AddMathFavoriteInput): MathFavoriteItem {
  const list = loadMathFavorites();
  const clonedObj = cloneMathSceneObject(input.object);
  const now = Date.now();
  const kindMeta = MATH_OBJECT_KIND_BY_ID[clonedObj.kind];
  const fallbackTitle =
    clonedObj.label.trim() ||
    clonedObj.raw.trim().slice(0, 26) ||
    kindMeta.label;
  const item: MathFavoriteItem = {
    id: makeId('mfav'),
    title: (input.title ?? '').trim() || fallbackTitle,
    note: input.note?.trim() || undefined,
    kind: clonedObj.kind,
    latex:
      (input.latex ?? '').trim() || clonedObj.raw.trim() || kindMeta.defaultRaw,
    object: clonedObj,
    params:
      input.params && input.params.length > 0
        ? input.params.map((p) => ({ ...p }))
        : undefined,
    createdAt: now,
    updatedAt: now,
  };
  saveMathFavorites([item, ...list]);
  return item;
}

function formatRawPreviewLatex(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const namedMat = parseNamedMatrixDef(trimmed);
  if (namedMat) {
    try {
      const nums = evaluateMatrixCells(namedMat.cells);
      return `${namedMat.name} = ${matrixToLatex(nums)}`;
    } catch {
      return trimmed;
    }
  }
  return trimmed
    .replace(
      /\b(sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log|exp)\b/g,
      '\\$1',
    )
    .replace(/\bpi\b/g, '\\pi')
    .replace(/\btheta\b/g, '\\theta')
    .replace(/\*/g, ' \\cdot ');
}

export function addMathFavoriteFromRaw(input: {
  raw: string;
  title?: string;
  note?: string;
  kind?: MathObjectKind;
}): MathFavoriteItem {
  const cleanRaw = input.raw.trim();
  const kind = input.kind ?? inferObjectKindFromRaw(cleanRaw);
  const obj = createSceneObjectByKind(kind, loadMathFavorites().length, {
    raw: cleanRaw,
    label: input.title?.trim() || MATH_OBJECT_KIND_BY_ID[kind].shortTag,
  });
  return addMathFavorite({
    object: obj,
    title: input.title?.trim() || cleanRaw.slice(0, 28),
    note: input.note,
    latex: formatRawPreviewLatex(cleanRaw) || cleanRaw,
  });
}

export function updateMathFavorite(
  favoriteId: string,
  patch: Partial<Pick<MathFavoriteItem, 'title' | 'note'>>,
): MathFavoriteItem | null {
  const list = loadMathFavorites();
  let updated: MathFavoriteItem | null = null;
  const next = list.map((fav) => {
    if (fav.id !== favoriteId) return fav;
    const nextTitle =
      patch.title !== undefined ? patch.title.trim() || fav.title : fav.title;
    const nextNote =
      patch.note !== undefined ? patch.note.trim() || undefined : fav.note;
    updated = {
      ...fav,
      title: nextTitle,
      note: nextNote,
      object: {
        ...fav.object,
        label: nextTitle,
      },
      updatedAt: Date.now(),
    };
    return updated;
  });
  if (!updated) return null;
  saveMathFavorites(next);
  return updated;
}

export function removeMathFavorite(favoriteId: string): boolean {
  const list = loadMathFavorites();
  const next = list.filter((fav) => fav.id !== favoriteId);
  if (next.length === list.length) return false;
  saveMathFavorites(next);
  return true;
}

export function doesFavoriteRequire3d(fav: MathFavoriteItem): boolean {
  const obj = fav.object;
  if (
    obj.kind === 'surface-3d' ||
    obj.kind === 'vector-field' ||
    obj.kind === 'ode-system' ||
    obj.kind === 'parametric-curve'
  ) {
    return true;
  }
  if (obj.kind === 'point-plane') {
    if (!obj.pointPlaneData) return true;
    return (
      obj.pointPlaneData.mode === 'plane' ||
      Math.abs(obj.pointPlaneData.coords[2]) > 1e-6
    );
  }
  if (obj.kind === 'vector' && obj.vectorData) {
    return obj.vectorData.is3d || Math.abs(obj.vectorData.tip[2]) > 1e-6;
  }
  if (obj.kind === 'matrix-transform') {
    if (obj.matrixData?.dimension === 3) return true;
    const parsed = parseNamedMatrixDef(obj.raw);
    if (
      parsed &&
      parsed.cells.length === 3 &&
      (parsed.cells[0]?.length ?? 0) === 3
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Instantiates a fresh MathSceneObject from a saved favorite, deep-cloning all
 * nested geometry/matrix data and avoiding named-matrix collisions (A..H) when
 * another matrix with the same symbol is already active in the scene.
 */
export function instantiateFavoriteObject(
  fav: MathFavoriteItem,
  existingObjects: readonly MathSceneObject[],
): MathSceneObject {
  const cloned = cloneMathSceneObject(fav.object);
  cloned.id = makeId('mo-fav');
  cloned.visible = true;
  if (fav.title.trim()) {
    cloned.label = fav.title.trim();
  }

  const parsedDef = parseNamedMatrixDef(cloned.raw);
  if (parsedDef) {
    const usedNames = new Set<string>();
    for (const o of existingObjects) {
      const existingDef = parseNamedMatrixDef(o.raw);
      if (existingDef) usedNames.add(existingDef.name);
    }
    if (usedNames.has(parsedDef.name)) {
      const nextName = pickNextAvailableMatrixName(usedNames);
      cloned.raw = serializeNamedMatrixDef(nextName, parsedDef.cells);
      cloned.label = `矩阵 ${nextName}`;
    }
  }

  return cloned;
}
